// 音源协议 v1 的调用方实现：协议本身写在 docs/source-protocol.md。
//
// 一个提供者是一行一个 JSON 的进程。这里不常驻：每次调用起一个进程、发一条请求、
// 收一条响应、关掉。慢，但简单，而且提供者崩了不会拖累下一次调用。

import { spawn } from 'node:child_process'

const DEFAULT_TIMEOUT_MS = 120000
const DESCRIBE_TIMEOUT_MS = 30000
const STDERR_KEEP = 2000

export class SourceProviderError extends Error {
  constructor(message, { kind = 'provider', stderr = '' } = {}) {
    super(message)
    this.name = 'SourceProviderError'
    this.kind = kind
    this.stderr = stderr
  }
}

/** 把 stderr 收成一个短字符串，够解释问题就行。 */
function tailStderr(chunks) {
  const text = chunks.join('').trim()
  if (!text) return ''
  return text.length > STDERR_KEEP ? `…${text.slice(-STDERR_KEEP)}` : text
}

/**
 * 起一个提供者、发一条请求、等对应的响应。
 * @param {object} spec  {command, args, cwd, env}
 * @param {object} request  要发出去的请求对象（必须带 op 与 id）
 * @param {number} timeoutMs
 * @returns {Promise<object>} 响应对象
 */
function askProvider(spec, request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const { command, args = [], cwd, env } = spec
    if (!command) {
      reject(new SourceProviderError('A provider needs a "command" to run', { kind: 'input' }))
      return
    }
    let child
    try {
      child = spawn(command, args, {
        cwd,
        env: env ? { ...process.env, ...env } : process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (err) {
      reject(new SourceProviderError(`Cannot start provider "${command}": ${err.message}`, { kind: 'start' }))
      return
    }

    const stderrChunks = []
    let settled = false
    let buffer = ''

    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { child.kill() } catch { /* 已经退了 */ }
      fn(value)
    }

    const timer = setTimeout(() => {
      finish(reject, new SourceProviderError(
        `Provider "${command}" did not answer ${request.op} within ${Math.round(timeoutMs / 1000)}s`,
        { kind: 'timeout', stderr: tailStderr(stderrChunks) },
      ))
    }, timeoutMs)

    child.stderr.on('data', (chunk) => {
      stderrChunks.push(String(chunk))
    })

    child.on('error', (err) => {
      finish(reject, new SourceProviderError(`Provider "${command}" failed to start: ${err.message}`, {
        kind: 'start',
        stderr: tailStderr(stderrChunks),
      }))
    })

    child.on('exit', (code) => {
      // 退出时还有半行，也解析一次：有的提供者写完结果立刻退出。
      if (!settled && buffer.trim()) {
        const line = buffer.trim()
        buffer = ''
        const parsed = tryParse(line)
        if (parsed && parsed.type === 'result' && parsed.id === request.id) {
          finish(resolve, parsed)
          return
        }
      }
      finish(reject, new SourceProviderError(
        `Provider "${command}" exited (code ${code}) before answering ${request.op}`,
        { kind: 'exit', stderr: tailStderr(stderrChunks) },
      ))
    })

    child.stdout.on('data', (chunk) => {
      buffer += String(chunk)
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
        if (!line) continue
        const parsed = tryParse(line)
        if (!parsed) {
          // 提供者把日志写到 stdout 了：不算协议行，记下来当失败时的证据。
          stderrChunks.push(`[stdout] ${line}\n`)
          continue
        }
        if (parsed.type === 'result' && parsed.id === request.id) {
          finish(resolve, parsed)
          return
        }
      }
    })

    const payload = `${JSON.stringify(request)}\n`
    child.stdin.on('error', () => { /* 进程提前退出，exit 那条路会报 */ })
    child.stdin.write(payload)
  })
}

function tryParse(text) {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

/** 问一个提供者它有什么音源。 */
export async function describeProvider(spec) {
  const response = await askProvider(spec, { op: 'describe', id: 1 }, spec.timeoutMs ?? DESCRIBE_TIMEOUT_MS)
  if (!response.ok) {
    throw new SourceProviderError(
      `Provider "${response.provider?.name ?? spec.command}" cannot describe itself: ${response.error ?? 'no reason given'}`,
      { kind: response.kind ?? 'provider' },
    )
  }
  const sources = Array.isArray(response.sources) ? response.sources : []
  return {
    provider: response.provider ?? { name: spec.command },
    sources: sources
      .filter((s) => s && typeof s.id === 'string' && s.id)
      .map((s) => ({
        id: s.id,
        name: typeof s.name === 'string' && s.name ? s.name : s.id,
        kinds: Array.isArray(s.kinds) && s.kinds.length ? s.kinds.filter((k) => typeof k === 'string') : ['instrument'],
        presets: Array.isArray(s.presets)
          ? s.presets.filter((p) => p && typeof p.id === 'string').map((p) => ({ id: p.id, name: typeof p.name === 'string' ? p.name : p.id }))
          : [],
        notes: typeof s.notes === 'string' ? s.notes : '',
      })),
  }
}

/**
 * 让提供者渲染一段音频。
 * @param {object} spec {command, args, cwd, env, timeoutMs}
 * @param {object} job  {source, preset, notes, durationSec, out, sampleRate}
 * @returns {Promise<{audio:string, seconds:number|null, peak:number|null, rms:number|null}>}
 */
export async function renderSource(spec, job) {
  const { source, preset, notes = [], durationSec, out, sampleRate } = job
  if (!out) throw new SourceProviderError('renderSource needs an "out" path', { kind: 'input' })
  if (!(durationSec > 0)) throw new SourceProviderError('renderSource needs a positive "durationSec"', { kind: 'input' })

  const request = {
    op: 'render',
    id: 2,
    source,
    durationSec,
    out,
    notes: notes.map((n) => ({
      start: Number(n.start ?? n.startSec ?? 0),
      dur: Number(n.dur ?? n.durationSec ?? 0),
      pitch: n.pitch === null || n.pitch === undefined ? null : Number(n.pitch),
      lyric: typeof n.lyric === 'string' ? n.lyric : '',
      ...(n.vel !== undefined ? { vel: Number(n.vel) } : {}),
    })),
    ...(preset ? { preset } : {}),
    ...(sampleRate ? { sampleRate } : {}),
  }

  const response = await askProvider(spec, request, spec.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  if (!response.ok) {
    throw new SourceProviderError(
      `Provider "${source}" could not render: ${response.error ?? 'no reason given'}`,
      { kind: response.kind ?? 'provider' },
    )
  }
  return {
    audio: typeof response.audio === 'string' && response.audio ? response.audio : out,
    seconds: Number.isFinite(response.seconds) ? response.seconds : null,
    peak: Number.isFinite(response.peak) ? response.peak : null,
    rms: Number.isFinite(response.rms) ? response.rms : null,
  }
}
