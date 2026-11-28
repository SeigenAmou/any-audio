/**
 * Note rectangles over the timeline.
 *
 * Ported from the DSH music studio roll (refs/dsh-music-studio-jyp/src/client/roll.ts)
 * and reduced: a clip shows one material window at a time, so there is no score
 * section band, no percussion lane and no metre — the axis is seconds, the way
 * the clip bay already thinks about time.
 *
 * All drawing is in CSS pixels; the caller owns the device pixel ratio.
 */

export function rollTheme(root) {
  const cs = root ? getComputedStyle(root) : null
  const fallback = cs ? cs.color : '#333333'
  const v = (name) => (cs ? cs.getPropertyValue(name).trim() || fallback : fallback)
  return {
    fg: v('--dsw-alias-label-primary'),
    mute: v('--dsw-alias-label-tertiary'),
    line: v('--dsw-alias-border-l2'),
    font: cs && cs.fontFamily ? cs.fontFamily : 'sans-serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  }
}

/** Pitch range of the notes visible in [inSec, endSec), padded by a semitone. */
function pitchRange(tracks, inSec, endSec) {
  let lo = 127
  let hi = 0
  for (const track of tracks) {
    for (const [start, dur, midi] of track.notes) {
      if (start + dur <= inSec || start >= endSec) continue
      lo = Math.min(lo, midi)
      hi = Math.max(hi, midi)
    }
  }
  if (lo > hi) return null
  return { lo: Math.max(0, lo - 1), hi: Math.min(127, hi + 1) }
}

/**
 * Draw a score window as note rectangles.
 *
 * `inSec`/`outSec` are the material window the clip shows; notes are clipped to
 * it so a trimmed clip does not paint outside its own box.
 */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** `60` → `C4`: the label a person reads on the keyboard. */
function pitchName(midi) {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

export function drawRollStrip(ctx, { score, width, height, inSec = 0, outSec, color, theme, playheadSec = null, labels = false, bpm = null, beatsPerBar = 4 }) {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  ctx.clearRect(0, 0, w, h)
  const paint = typeof color === 'string' && color.trim() ? color : theme.fg
  const tracks = Array.isArray(score?.tracks) ? score.tracks : []
  const end = Number.isFinite(outSec) ? outSec : (Number.isFinite(score?.durationSec) ? score.durationSec : 0)
  const span = Math.max(0.001, end - inSec)
  const range = pitchRange(tracks, inSec, end)
  if (range === null) return null
  const rows = range.hi - range.lo + 1
  const rowH = h / rows
  // Labels need a gutter; a clip is a few pixels tall and does not get one.
  const gutter = labels ? 24 : 0
  const plotW = Math.max(1, w - gutter)
  const xOf = (sec) => gutter + ((sec - inSec) / span) * plotW

  // Black-key shading, the same convention as the studio roll: it makes the
  // octave lines readable without drawing a label for every row.
  ctx.save()
  for (let midi = range.lo; midi <= range.hi; midi++) {
    const pc = ((midi % 12) + 12) % 12
    if (![1, 3, 6, 8, 10].includes(pc)) continue
    ctx.fillStyle = typeof theme.line === 'string' && theme.line.trim() ? theme.line : theme.fg
    ctx.globalAlpha = 0.18
    ctx.fillRect(gutter, h - (midi - range.lo + 1) * rowH, plotW, rowH)
  }
  ctx.restore()

  // Bar lines: without a tempo there are no bars, so this only draws when the
  // score carries one.
  const beatSec = Number.isFinite(bpm) && bpm > 0 ? 60 / bpm : null
  const barSec = beatSec ? beatSec * (Number.isFinite(beatsPerBar) && beatsPerBar > 0 ? beatsPerBar : 4) : null
  if (barSec) {
    ctx.save()
    ctx.strokeStyle = typeof theme.line === 'string' && theme.line.trim() ? theme.line : theme.fg
    ctx.globalAlpha = 0.5
    ctx.lineWidth = 1
    for (let sec = Math.ceil(inSec / barSec) * barSec; sec <= end; sec += barSec) {
      const x = Math.round(xOf(sec)) + 0.5
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()
      // The picture is a slice of the score, so the number is the score's own
      // bar, not a count inside this window.
      if (labels) {
        ctx.save()
        ctx.fillStyle = typeof theme.mute === 'string' && theme.mute.trim() ? theme.mute : paint
        ctx.globalAlpha = 0.75
        ctx.font = `10px ${theme.mono || 'monospace'}`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        ctx.fillText(String(Math.round(sec / barSec) + 1), x + 3, 2)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  ctx.save()
  ctx.fillStyle = paint
  for (const track of tracks) {
    for (const [start, dur, midi, vel] of track.notes) {
      if (midi < range.lo || midi > range.hi) continue
      const x0 = Math.max(gutter, xOf(Math.max(start, inSec)))
      const x1 = Math.min(w, xOf(Math.min(start + dur, end)))
      if (x1 <= x0) continue
      const y = h - (midi - range.lo + 1) * rowH
      ctx.globalAlpha = 0.45 + (Math.min(127, Math.max(0, vel)) / 127) * 0.5
      ctx.fillRect(x0, y + 0.5, Math.max(1, x1 - x0 - 0.5), Math.max(1, rowH - 1))
    }
  }
  ctx.restore()

  // The playhead inside a clip: the transport already draws one line across
  // the whole timeline, but a clip's own notes scroll past it, so the eye
  // needs the same mark at the material's own scale.
  if (Number.isFinite(playheadSec) && playheadSec >= inSec && playheadSec <= end) {
    ctx.save()
    ctx.fillStyle = theme.fg
    ctx.globalAlpha = 0.55
    ctx.fillRect(Math.max(0, Math.min(w - 1, xOf(playheadSec))), 0, 1, h)
    ctx.restore()
  }
  // Pitch names down the left edge: C only, so an octave is one label instead
  // of twelve cramped rows.
  if (labels) {
    ctx.save()
    ctx.fillStyle = typeof theme.mute === 'string' && theme.mute.trim() ? theme.mute : paint
    ctx.font = `10px ${theme.mono || 'monospace'}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    for (let midi = range.lo; midi <= range.hi; midi++) {
      if (((midi % 12) + 12) % 12 !== 0) continue
      const y = h - (midi - range.lo + 0.5) * rowH
      ctx.fillText(pitchName(midi), gutter - 4, y)
    }
    ctx.restore()
  }
  return { inSec, span, width: w, height: h, xOf, gutter }
}
