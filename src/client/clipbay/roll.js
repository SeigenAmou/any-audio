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
export function drawRollStrip(ctx, { score, width, height, inSec = 0, outSec, color, theme, playheadSec = null }) {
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
  const xOf = (sec) => ((sec - inSec) / span) * w

  // Black-key shading, the same convention as the studio roll: it makes the
  // octave lines readable without drawing a label for every row.
  ctx.save()
  for (let midi = range.lo; midi <= range.hi; midi++) {
    const pc = ((midi % 12) + 12) % 12
    if (![1, 3, 6, 8, 10].includes(pc)) continue
    ctx.fillStyle = typeof theme.line === 'string' && theme.line.trim() ? theme.line : theme.fg
    ctx.globalAlpha = 0.18
    ctx.fillRect(0, h - (midi - range.lo + 1) * rowH, w, rowH)
  }
  ctx.restore()

  ctx.save()
  ctx.fillStyle = paint
  for (const track of tracks) {
    for (const [start, dur, midi, vel] of track.notes) {
      if (midi < range.lo || midi > range.hi) continue
      const x0 = Math.max(0, xOf(Math.max(start, inSec)))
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
  return { inSec, span, width: w, height: h, xOf }
}
