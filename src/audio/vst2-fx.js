// VST2 效果器：把一段音频送进 64 位 VST2 插件处理，按干湿比混回来。
//
// 和 VST3 那条路（vst-fx.js）对称，但侧车换成 engine/vst2_worker.py——dawdreamer
// 是 Windows 上真正的 VST2 宿主。dawdreamer 是图渲染器而不是流驱动：输入 wav 当
// 图的源节点、插件挂在它后面，`engine.render` 才把采样按顺序喂给插件。所以这里
// 传的必须是效果器；乐器放在这条路上会一声不出（它要的是音符，不是采样）。
//
// `applyFxChain` 是同步的（render.js 在一条同步流程里调用它），因此用 spawnSync：
// 一首歌通常只起一两次进程，约一秒的代价可以忽略。

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { vst2WorkerPath, vstPython } from './vst-host.js'
import { encodeWav, padOrTrim, parseWav } from './wav.js'

const DEFAULT_TIMEOUT_MS = 120000

/**
 * Run one VST2 effect over a channel array.
 *
 * `fx` is `{ type: 'vst2', plugin, mix?, timeoutMs? }`; `plugin` is the path of
 * a 64-bit .dll. The result keeps the input's length and channel count, so a
 * chain's timing never shifts because of one effect.
 */
export function applyVst2Effect(channels, sampleRate, fx, options = {}) {
  if (!fx || typeof fx.plugin !== 'string' || !fx.plugin.trim()) {
    throw new Error('a vst2 effect needs a "plugin" path to a .dll file')
  }
  const frames = channels[0]?.length ?? 0
  if (!frames) return channels
  const dir = mkdtempSync(join(tmpdir(), 'anyaudio-vst2fx-'))
  const inputPath = join(dir, 'in.wav')
  const outputPath = join(dir, 'out.wav')
  try {
    writeFileSync(inputPath, encodeWav({ sampleRate, channels }))
    const python = options.python ?? vstPython()
    const worker = options.worker ?? vst2WorkerPath()
    const request = JSON.stringify({
      op: 'process',
      plugin: fx.plugin,
      in: inputPath,
      out: outputPath,
      durationSec: frames / sampleRate,
    })
    const run = spawnSync(python, ['-X', 'utf8', worker], {
      input: `${request}\n`,
      encoding: 'utf8',
      timeout: fx.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      windowsHide: true,
    })
    if (run.error) throw new Error(`the VST2 effect process could not start: ${run.error.message}`)
    const answer = readAnswer(run.stdout)
    if (!answer) {
      const tail = (run.stderr ?? '').trim().split('\n').filter(Boolean).slice(-1)[0] ?? 'no output'
      throw new Error(`the VST2 effect did not answer: ${tail}`)
    }
    if (!answer.ok) throw new Error(`the VST2 effect failed (${answer.kind}): ${answer.error}`)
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
      // vst2_worker.py answers {"ok":true,...} or {"ok":false,"kind":...};
      // unlike the VST3 worker it carries no "type" field.
      if (message && typeof message.ok === 'boolean') return message
    } catch {
      // Not a protocol line; ignore it.
    }
  }
  return null
}
