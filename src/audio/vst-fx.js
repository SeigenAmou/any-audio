// VST3 效果器：把一段音频送进插件处理，按干湿比混回来。
//
// 走的是 engine/vst3_worker.py 的 process op——和乐器渲染同一个侧车，
// 只是那条路径不预热、不喂 MIDI：效果器直接用 pedalboard 的 process。
// `applyFxChain` 是同步的（render.js 在一条同步流程里调用它），所以这里用
// spawnSync：一次渲染只起一两次进程，约一秒的代价在整首歌面前可以忽略。

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveVst3Python } from './vst3-process.js'
import { encodeWav, padOrTrim, parseWav } from './wav.js'

const here = dirname(fileURLToPath(import.meta.url))
const DEFAULT_WORKER = resolve(here, '..', '..', 'engine', 'vst3_worker.py')
const DEFAULT_TIMEOUT_MS = 120000

/**
 * Run one effect plugin over a channel array.
 *
 * `fx` is `{ type: 'vst', plugin, mix?, timeoutMs? }`; `plugin` is the path of
 * a .vst3 file or bundle. The result keeps the input's length and channel
 * count — extra frames are trimmed, missing ones padded with silence, so a
 * chain's timing never shifts because of one effect.
 */
export function applyVstEffect(channels, sampleRate, fx, options = {}) {
  if (!fx || typeof fx.plugin !== 'string' || !fx.plugin.trim()) {
    throw new Error('a vst effect needs a "plugin" path to a .vst3 file')
  }
  const frames = channels[0]?.length ?? 0
  if (!frames) return channels
  const dir = mkdtempSync(join(tmpdir(), 'anyaudio-vstfx-'))
  const inputPath = join(dir, 'in.wav')
  const outputPath = join(dir, 'out.wav')
  try {
    writeFileSync(inputPath, encodeWav({ sampleRate, channels }))
    const python = options.python ?? resolveVst3Python(options)
    const worker = options.worker ?? DEFAULT_WORKER
    const request = JSON.stringify({
      op: 'process',
      id: 1,
      plugin: fx.plugin,
      in: inputPath,
      out: outputPath,
    })
    const run = spawnSync(python, ['-X', 'utf8', worker], {
      input: `${request}\n`,
      encoding: 'utf8',
      timeout: fx.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    })
    if (run.error) throw new Error(`the VST effect process could not start: ${run.error.message}`)
    const answer = readAnswer(run.stdout)
    if (!answer) {
      const tail = (run.stderr ?? '').trim().split('\n').filter(Boolean).slice(-1)[0] ?? 'no output'
      throw new Error(`the VST effect did not answer: ${tail}`)
    }
    if (!answer.ok) throw new Error(`the VST effect failed (${answer.kind}): ${answer.error}`)
    const processed = padOrTrim(parseWav(readFileSync(outputPath)).channels, frames)
    const mix = Number(fx.mix ?? 1)
    if (!Number.isFinite(mix) || mix >= 0.999) return processed
    const wet = Math.min(1, Math.max(0, mix))
    return channels.map((dry, index) => {
      const other = processed[index] ?? processed[0] ?? dry
      return dry.map((value, frame) => value * (1 - wet) + (other[frame] ?? value) * wet)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function readAnswer(stdout) {
  for (const line of String(stdout ?? '').split('\n')) {
    const text = line.trim()
    if (!text.startsWith('{')) continue
    try {
      const message = JSON.parse(text)
      if (message && message.type === 'result') return message
    } catch {
      // Not a protocol line; ignore it.
    }
  }
  return null
}
