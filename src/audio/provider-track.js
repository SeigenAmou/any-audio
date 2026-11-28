import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conformChannels, fromDb, padOrTrim, parseWav, peakOf, resample, rmsOf, toDb } from './wav.js'
import { renderSource, SourceProviderError } from './source-protocol.js'

/**
 * A part rendered by another process: a singing synthesiser, a continuation
 * model, a user's own sampler. The contract is docs/source-protocol.md — this
 * module only runs one provider and folds its wav into the mix the same way a
 * recorded or plugin part is folded, so one master gain still covers everything.
 */
export function providerTracksOf(compiled) {
  return compiled.tracks.filter((track) => track.provider && track.provider.command)
}

/** Equal-power pan, the same law the mixer uses elsewhere. */
function panGains(pan) {
  const value = Math.max(-1, Math.min(1, Number(pan) || 0))
  const angle = ((value + 1) / 2) * (Math.PI / 2)
  return [Math.cos(angle), Math.sin(angle)]
}

/**
 * Run one provider and hand back two channels at the render's rate and length.
 * The provider writes its own file into a scratch directory; nothing is kept.
 */
export async function loadProviderPart(track, { sampleRate, durationSec }) {
  const label = track.name ?? 'provider'
  const spec = track.provider
  const dir = await mkdtemp(join(tmpdir(), 'anyaudio-provider-'))
  const out = join(dir, 'part.wav')
  try {
    const result = await renderSource(
      {
        command: spec.command,
        args: spec.args ?? [],
        ...(spec.cwd ? { cwd: spec.cwd } : {}),
        ...(spec.env ? { env: spec.env } : {}),
        ...(Number.isFinite(Number(spec.timeoutMs)) ? { timeoutMs: Number(spec.timeoutMs) } : {}),
      },
      {
        source: spec.source ?? spec.preset ?? '',
        ...(spec.preset ? { preset: spec.preset } : {}),
        notes: track.notes.map((note) => ({
          start: note.start,
          dur: note.duration,
          pitch: note.midi,
          lyric: typeof note.lyric === 'string' ? note.lyric : '',
          vel: note.velocity,
        })),
        durationSec: Math.max(0.1, durationSec),
        out,
        sampleRate,
      },
    )
    const file = result.audio || out
    let buffer
    try {
      buffer = await readFile(file)
    } catch (error) {
      throw new Error(`track "${label}": the provider said it wrote ${file}, but it cannot be read: ${error.message}`)
    }
    const wav = parseWav(buffer)
    if (!wav.channels.some((channel) => channel.some((value) => value !== 0))) {
      throw new Error(`track "${label}": the provider returned silence (every sample is zero)`)
    }
    let channels = wav.channels
    if (wav.sampleRate !== sampleRate) channels = resample(channels, wav.sampleRate, sampleRate)
    channels = conformChannels(channels, 2)
    const frames = Math.max(1, Math.ceil(durationSec * sampleRate))
    channels = padOrTrim(channels, frames)
    const gain = fromDb(track.gainDb ?? 0) * (track.mixGain ?? 1)
    const [left, right] = panGains(track.pan ?? 0)
    const mixed = [new Float32Array(frames), new Float32Array(frames)]
    for (let i = 0; i < frames; i += 1) {
      mixed[0][i] = channels[0][i] * gain * left
      mixed[1][i] = (channels[1] ?? channels[0])[i] * gain * right
    }
    return {
      channels: mixed,
      sampleRate,
      frames,
      sourceSampleRate: wav.sampleRate,
      warnings: wav.sampleRate !== sampleRate
        ? [`track "${label}": the provider returned ${wav.sampleRate} Hz and it was resampled to ${sampleRate} Hz`]
        : [],
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Sum every provider part. Each one is its own process, so a provider that
 * fails costs its own track and nothing else — the error is reported and the
 * rest of the score still renders.
 */
export async function renderProviderTracks(compiled, { sampleRate, durationSec }) {
  const tracks = providerTracksOf(compiled)
  const frames = Math.max(1, Math.ceil(durationSec * sampleRate))
  const mixed = [new Float32Array(frames), new Float32Array(frames)]
  const parts = []
  const errors = []
  for (const track of tracks) {
    try {
      const part = await loadProviderPart(track, { sampleRate, durationSec })
      for (let i = 0; i < frames; i += 1) {
        mixed[0][i] += part.channels[0][i] ?? 0
        mixed[1][i] += part.channels[1][i] ?? 0
      }
      const peak = peakOf(part.channels)
      const rms = rmsOf(part.channels)
      parts.push({
        name: track.name,
        kind: 'provider',
        provider: track.provider.command,
        ...(track.provider.source ? { source: track.provider.source } : {}),
        frames: part.frames,
        peakDb: peak <= 0 ? -120 : toDb(peak),
        rmsDb: rms <= 0 ? -120 : toDb(rms),
        warnings: part.warnings,
      })
    } catch (error) {
      errors.push({
        track: track.name,
        provider: track.provider.command,
        kind: error instanceof SourceProviderError ? error.kind : 'render',
        message: error.message,
      })
    }
  }
  return { mixed, parts, errors }
}
