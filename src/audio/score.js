/**
 * Score parsing: turns a compact JSON score (seconds-based, video-timeline
 * friendly) into sample-accurate MIDI events for the SoundFont renderer.
 */
import { applyExpression } from './expression.js'
import { barToSeconds, buildTempoMap } from './tempo.js'

import { builtInCatalog } from './vst3-catalog.js'

const NOTE_BASE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
const ACCIDENTAL = { '#': 1, s: 1, '♯': 1, b: -1, '♭': -1 }

/** General MIDI programs that map well onto the instrument families used for
 *  animation scoring. Chinese instruments point at their closest GM timbre;
 *  a custom SoundFont may expose better patches under a different program. */
export const INSTRUMENTS = {
  piano: 0, 'grand-piano': 0, 'bright-piano': 1, epiano: 4, 'electric-piano': 4,
  harpsichord: 6, celesta: 8, glockenspiel: 9, musicbox: 10, 'music-box': 10,
  vibraphone: 11, marimba: 12, xylophone: 13, 'tubular-bells': 14, dulcimer: 15,
  organ: 16, accordion: 21, harmonica: 22, 'nylon-guitar': 24, guitar: 25,
  'steel-guitar': 25, 'jazz-guitar': 26, 'clean-guitar': 27, 'muted-guitar': 28,
  overdrive: 29, distortion: 30, 'bass': 33, 'finger-bass': 33, 'pick-bass': 34,
  'fretless-bass': 35, 'slap-bass': 36,
  violin: 40, viola: 41, cello: 42, contrabass: 43, 'tremolo-strings': 44,
  pizzicato: 45, harp: 46, timpani: 47, strings: 48, 'slow-strings': 49,
  'synth-strings': 50, choir: 52, 'voice-ooh': 53, 'synth-voice': 54,
  trumpet: 56, trombone: 57, tuba: 58, 'muted-trumpet': 59, horn: 60,
  'brass-section': 61, 'synth-brass': 62, sax: 65, 'soprano-sax': 64,
  'tenor-sax': 66, oboe: 68, englishhorn: 69, bassoon: 70, clarinet: 71,
  piccolo: 72, flute: 73, recorder: 74, 'pan-flute': 75, 'bottle-blow': 76,
  shakuhachi: 77, whistle: 78, ocarina: 79,
  'square-lead': 80, 'saw-lead': 81, 'calliope-lead': 82, 'charang': 84,
  'voice-lead': 85, 'fifth-lead': 86, 'bass-lead': 87,
  'new-age-pad': 88, 'warm-pad': 89, 'polysynth-pad': 90, 'choir-pad': 91,
  'bowed-pad': 92, 'metal-pad': 93, 'halo-pad': 94, 'sweep-pad': 95,
  'rain-fx': 96, soundtrack: 97, crystal: 98, atmosphere: 99, brightness: 100,
  'goblins': 101, echoes: 102, 'sci-fi': 103, sitar: 104, banjo: 105,
  shamisen: 106, koto: 107, kalimba: 108, bagpipes: 109, fiddle: 110,
  shenai: 111, 'tinkle-bell': 112, agogo: 113, 'steel-drums': 114,
  woodblock: 115, taiko: 116, 'melodic-tom': 117, 'synth-drum': 118,
  'reverse-cymbal': 119, 'guitar-fret': 120, 'breath-noise': 121,
  seashore: 122, birds: 123, telephone: 124, helicopter: 125,
  applause: 126, gunshot: 127,
  // Chinese instruments: closest GM timbre, documented here so the model does
  // not have to guess program numbers.
  guzheng: 107, guqin: 107, pipa: 105, yangqin: 15, erhu: 110,
  dizi: 73, xiao: 77, sheng: 22, suona: 111, bianzhong: 112, 'chinese-drums': 116,
  drums: 0, kit: 0,
}

export const DRUM_MAP = {
  kick: 36, 'kick-soft': 35, snare: 38, 'snare-rim': 37, 'clap': 39,
  'hat-closed': 42, 'hat-pedal': 44, 'hat-open': 46, crash: 49, ride: 51,
  'tom-low': 41, 'tom-mid': 45, 'tom-high': 48, 'tom-floor': 43,
  cowbell: 56, tambourine: 54, shaker: 70, 'taiko': 41, 'low-drum': 36,
  gong: 52, 'chinese-cymbal': 52, 'ride-bell': 53, 'triangle': 81,
}

const AUTOMATION = {
  volume: 7, pan: 10, expression: 11, modulation: 1, breath: 2,
  sustain: 64, 'reverb-send': 91, 'chorus-send': 93, brightness: 74,
  cutoff: 74, resonance: 71, vibrato: 1,
}

const DEFAULT_VELOCITY = 88

/**
 * Tool-level strum gestures. A strum is a chord whose notes start in quick
 * succession, the way a hand crosses the strings — a physical gesture, not a
 * plugin articulation, so any instrument can play it. `strum-down` runs from the
 * lowest pitch to the highest, `strum-up` the other way.
 */
export const STRUM_ARTS = new Set(['strum-down', 'strum-up'])
const STRUM_SPREAD_SEC = 0.018
const BLOCK = 128
const EVENT_PRIORITY = { bank: 0, banklsb: 0, program: 1, cc: 2, pitch: 2, off: 3, on: 4 }

export class ScoreError extends Error {
  constructor(issues) {
    super(Array.isArray(issues) ? issues.join('\n') : String(issues))
    this.name = 'ScoreError'
    this.issues = Array.isArray(issues) ? issues : [String(issues)]
  }
}

export function parsePitch(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`invalid pitch: ${value}`)
    const rounded = Math.round(value)
    if (rounded < 0 || rounded > 127) throw new Error(`pitch out of MIDI range: ${value}`)
    return rounded
  }
  if (typeof value === 'string') {
    const match = /^([a-gA-G])([#bs♯♭]?)(-?\d+)$/.exec(value.trim())
    if (!match) throw new Error(`invalid pitch name "${value}" (use MIDI numbers or names like D3, F#4, Bb2)`)
    const semitone = NOTE_BASE[match[1].toLowerCase()] + (ACCIDENTAL[match[2]] ?? 0)
    const midi = (Number(match[3]) + 1) * 12 + semitone
    if (midi < 0 || midi > 127) throw new Error(`pitch out of MIDI range: ${value}`)
    return midi
  }
  throw new Error(`invalid pitch: ${String(value)}`)
}

/**
 * Instrument names close to `key`, so a typo can be fixed without a detour.
 *
 * "see the skill" is a round trip: the Agent leaves, reads a long list, comes
 * back, and may still not find the name it wanted (`shaker` is not in the table;
 * the nearest thing is `agogo`). Naming a few candidates in the error ends the
 * round trip. This deliberately does not correct anything: guessing wrong is
 * worse than being told what exists.
 */
export function suggestInstruments(key, limit = 4) {
  const wanted = String(key ?? '').toLowerCase()
  if (!wanted) return []
  const distance = (a, b) => {
    const rows = a.length + 1
    const cols = b.length + 1
    let previous = Array.from({ length: cols }, (_, index) => index)
    for (let i = 1; i < rows; i++) {
      const current = [i]
      for (let j = 1; j < cols; j++) {
        current[j] = Math.min(
          previous[j] + 1,
          current[j - 1] + 1,
          previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        )
      }
      previous = current
    }
    return previous[cols - 1]
  }
  const longestShared = (a, b) => {
    let best = 0
    const row = new Array(b.length + 1).fill(0)
    for (let i = 1; i <= a.length; i++) {
      let diagonal = 0
      for (let j = 1; j <= b.length; j++) {
        const previous = row[j]
        row[j] = a[i - 1] === b[j - 1] ? diagonal + 1 : 0
        if (row[j] > best) best = row[j]
        diagonal = previous
      }
    }
    return best
  }
  const scored = Object.keys(INSTRUMENTS).map((name) => ({
    name,
    edits: distance(wanted, name),
    shared: longestShared(wanted, name),
  }))
  // Two characters shared in a row is a real neighbour (`shaker` → `shakuhachi`),
  // one is a coincidence (`zzzz` and `jazz-guitar`), and three edits covers a
  // typo. Nothing passes for a name with no neighbours, and the message says so.
  const close = scored.filter((entry) => entry.shared >= 3 || entry.edits <= 2)
  close.sort((a, b) => (b.shared - a.shared) || (a.edits - b.edits) || a.name.localeCompare(b.name))
  return close.slice(0, limit).map((entry) => entry.name)
}

export function resolveInstrument(spec) {
  if (spec === undefined || spec === null || spec === '') return { program: 0, bank: 0, label: 'piano' }
  if (typeof spec === 'number') {
    if (!Number.isInteger(spec) || spec < 0 || spec > 127) throw new Error(`invalid program number: ${spec}`)
    return { program: spec, bank: 0, label: `program ${spec}` }
  }
  if (typeof spec === 'string') {
    const key = spec.trim().toLowerCase().replace(/[\s_]+/g, '-')
    if (key in INSTRUMENTS) return { program: INSTRUMENTS[key], bank: 0, label: key }
    const asNumber = Number(key)
    if (Number.isInteger(asNumber) && asNumber >= 0 && asNumber <= 127) return { program: asNumber, bank: 0, label: `program ${asNumber}` }
    const nearby = suggestInstruments(key)
    throw new Error(
      `unknown instrument "${spec}"; ${nearby.length > 0 ? `closest names: ${nearby.join(', ')}. ` : 'there is nothing close to that name. '}`
      + 'Use anyaudio_sources action "instruments" for GM aliases, or pass a GM program number.',
    )
  }
  if (typeof spec === 'object') {
    const base = resolveInstrument(spec.program ?? spec.presetName ?? 0)
    return { program: base.program, bank: Number.isFinite(spec.bank) ? spec.bank : 0, label: spec.name ?? base.label }
  }
  throw new Error(`invalid instrument: ${String(spec)}`)
}

/**
 * A track may name a VST3 plugin instead of a SoundFont preset. Accept the
 * short form (`"vst": "C:/…/Juno.vst3"`) and the long one
 * (`{ plugin, params, controls }`); refuse anything else with the reason,
 * because a silently ignored instrument is the worst outcome here — the part
 * renders through the default piano and sounds wrong for no visible reason.
 */
function normalizeVst(spec, trackName) {
  if (spec === undefined || spec === null || spec === false) return undefined
  const raw = typeof spec === 'string' ? { plugin: spec } : spec
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ScoreError(`track "${trackName}": vst must be a .vst3 path or { plugin, params }`)
  }
  const plugin = typeof raw.plugin === 'string' ? raw.plugin.trim() : ''
  if (!plugin) throw new ScoreError(`track "${trackName}": vst needs a "plugin" path to a .vst3 file`)
  const params = raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? raw.params : {}
  const controls = Array.isArray(raw.controls)
    ? raw.controls.filter((entry) => Array.isArray(entry) && entry.length >= 3 && entry.every((value) => Number.isFinite(Number(value))))
      .map((entry) => [Number(entry[0]), Number(entry[1]), Number(entry[2])])
    : undefined
  // A multi-timbral instrument (one instance, many channels) needs to know
  // which of its MIDI channels and which bank this part answers on; single-part
  // synths ignore both. Values outside the MIDI ranges are clamped, not thrown:
  // a wrong channel should sound wrong in an obvious way, not kill the render.
  const channel = Number.isInteger(raw.channel) ? Math.max(0, Math.min(15, raw.channel)) : undefined
  const bank = Number.isInteger(raw.bank) ? Math.max(0, Math.min(127, raw.bank)) : undefined
  // The bank select is two bytes: CC0 picks the bank (MSB) and CC32 its page
  // (LSB). Multi-timbral modules often put the instrument family in the LSB --
  // the EDIROL modules do -- so a part that wants the brass bank sends 0/2.
  const bankLsb = Number.isInteger(raw.bankLsb) ? Math.max(0, Math.min(127, raw.bankLsb)) : undefined
  // A patch the plugin saved itself (.vstpreset / .fxp) is not a parameter
  // list: only the plugin knows what is inside. It travels with the part and is
  // handed to the worker as `state`, so a sound the person dialled in by hand
  // reaches the render without anyone re-deriving its settings.
  const state = raw.state && typeof raw.state === 'object' && !Array.isArray(raw.state) ? raw.state : undefined
  return {
    plugin, params,
    ...(controls ? { controls } : {}),
    ...(state ? { state } : {}),
    ...(channel !== undefined ? { channel } : {}),
    ...(bank !== undefined ? { bank } : {}),
    ...(bankLsb !== undefined ? { bankLsb } : {}),
  }
}

/**
 * A hardware part: notes leave through a MIDI port and the sound comes back
 * through a line input. It is the one source that cannot be rendered faster
 * than it plays, and the one whose latency belongs to the wire rather than to
 * the software — hence `latencyMs`, measured once per rig by
 * `anyaudio_midiout calibrate`.
 */
/**
 * A part that is already a recording. It has no program, no channel and no
 * bank: the file is the part, and the score only says where it sits and how
 * loud it is. Kept separate from `midi` because nothing is sent anywhere --
 * a wav is summed into the mix, not played.
 */
function midiSpecPresent(track) {
  return track.midi !== undefined || track.hw !== undefined
}

// A provider is another process that renders the part: a singing synthesiser,
// a continuation model, a user's own sampler. docs/source-protocol.md is the
// contract; this is only the shape of the spec written in a score.
function normalizeProvider(spec, trackName) {
  if (typeof spec === 'string' && spec.trim()) return { command: spec.trim() }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error(`track "${trackName}": provider must be a command string or an object like {command, args, source}`)
  }
  const command = typeof spec.command === 'string' ? spec.command.trim() : ''
  if (!command) throw new Error(`track "${trackName}": provider needs a "command" to run`)
  return {
    command,
    ...(Array.isArray(spec.args) ? { args: spec.args.map((value) => String(value)) } : {}),
    ...(typeof spec.cwd === 'string' && spec.cwd.trim() ? { cwd: spec.cwd.trim() } : {}),
    ...(spec.env && typeof spec.env === 'object' && !Array.isArray(spec.env) ? { env: { ...spec.env } } : {}),
    ...(typeof spec.source === 'string' && spec.source.trim() ? { source: spec.source.trim() } : {}),
    ...(typeof spec.preset === 'string' && spec.preset.trim() ? { preset: spec.preset.trim() } : {}),
  }
}

function normalizeAudio(spec, trackName) {
  if (spec === undefined || spec === null || spec === false) return undefined
  const raw = typeof spec === 'string' ? { path: spec } : spec
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ScoreError(`track "${trackName}": audio must be a file path or { path, gainDb, pan }`)
  }
  const path = typeof raw.path === 'string' ? raw.path.trim() : ''
  if (!path) throw new ScoreError(`track "${trackName}": audio needs a "path" to a .wav file`)
  const gainDb = Number.isFinite(raw.gainDb) ? raw.gainDb : undefined
  const pan = Number.isFinite(raw.pan) ? Math.max(-1, Math.min(1, raw.pan)) : undefined
  return { path, ...(gainDb !== undefined ? { gainDb } : {}), ...(pan !== undefined ? { pan } : {}) }
}

function normalizeMidi(spec, trackName, externals = []) {
  if (spec === undefined || spec === null || spec === false) return undefined
  let raw = typeof spec === 'string' ? { port: spec } : spec
  // A rig configured in Settings → AnyAudio can be named instead of spelled out:
  // hw: "SD-20" carries the port, the input and the measured latency at once.
  // Anything written on the track still wins over the stored rig, so a score can
  // say hw: { name: "SD-20", channel: 3 } and keep one channel different.
  const wantedName = typeof spec === 'string'
    ? spec.trim()
    : (spec && typeof spec.name === 'string' ? spec.name.trim() : '')
  if (wantedName) {
    const rig = (Array.isArray(externals) ? externals : []).find(
      (entry) => entry && typeof entry.name === 'string' && entry.name.toLowerCase() === wantedName.toLowerCase(),
    )
    if (rig) {
      const fromRig = {
        port: rig.port,
        channel: rig.channel,
        program: rig.program,
        bank: rig.bank,
        bankLsb: rig.bankLsb,
        captureDevice: rig.device,
        latencyMs: rig.latencyMs,
        voices: rig.voices,
        capture: rig.device === undefined ? false : { device: rig.device },
      }
      raw = typeof spec === 'string'
        ? fromRig
        : { ...fromRig, ...spec }
    }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ScoreError(`track "${trackName}": midi (or hw) must be a MIDI port name or { port, channel, program }`)
  }
  const port = typeof raw.port === 'string' ? raw.port.trim() : ''
  if (!port) {
    throw new ScoreError(
      `track "${trackName}": midi needs a "port" — the name of a MIDI output (anyaudio_midiout action "ports" lists them)`,
    )
  }
  const wantedChannel = Number(raw.channel)
  const channel = Number.isInteger(wantedChannel) ? Math.max(0, Math.min(15, wantedChannel)) : 0
  const wantedProgram = Number(raw.program)
  const program = Number.isInteger(wantedProgram) ? Math.max(0, Math.min(127, wantedProgram)) : undefined
  const captureDevice = typeof raw.captureDevice === 'string' && raw.captureDevice.trim() ? raw.captureDevice.trim() : undefined
  const wantedLatency = Number(raw.latencyMs)
  const latencyMs = Number.isFinite(wantedLatency) ? Math.max(0, wantedLatency) : undefined
  const wantedVoices = Number(raw.voices)
  const voices = Number.isFinite(wantedVoices) && wantedVoices > 0 ? Math.round(wantedVoices) : undefined
  const wantedBank = Number(raw.bank)
  const bank = Number.isInteger(wantedBank) ? Math.max(0, Math.min(127, wantedBank)) : undefined
  const wantedBankLsb = Number(raw.bankLsb)
  const bankLsb = Number.isInteger(wantedBankLsb) ? Math.max(0, Math.min(127, wantedBankLsb)) : undefined
  // A MIDI part may be pure output: it sends notes to a port and nothing
  // records it, so it contributes no audio to the render. "capture" turns that
  // on, and `hw` is now just sugar for "midi plus capture".
  let capture = null
  if (raw.capture === false) {
    capture = null
  } else if (raw.capture && typeof raw.capture === 'object' && !Array.isArray(raw.capture)) {
    const device = typeof raw.capture.device === 'string' ? raw.capture.device.trim() : captureDevice
    const wantedCaptureLatency = Number(raw.capture.latencyMs)
    const captureLatency = Number.isFinite(wantedCaptureLatency) ? Math.max(0, wantedCaptureLatency) : latencyMs
    capture = {
      ...(device ? { device } : {}),
      ...(captureLatency === undefined ? {} : { latencyMs: captureLatency }),
      ...(raw.capture.align === false ? { align: false } : {}),
    }
  } else if (captureDevice || latencyMs !== undefined) {
    // A rig may name only the measured latency and let the render pick the input
    // from ANYAUDIO_CAPTURE_DEVICE; keeping the number here means `hw` stays a
    // valid spelling for a part whose input is configured once on the machine.
    capture = {
      ...(captureDevice ? { device: captureDevice } : {}),
      ...(latencyMs === undefined ? {} : { latencyMs }),
    }
  }
  return {
    port,
    channel,
    ...(program === undefined ? {} : { program }),
    ...(bank === undefined ? {} : { bank }),
    ...(bankLsb === undefined ? {} : { bankLsb }),
    ...(voices === undefined ? {} : { voices }),
    capture,
  }
}

/** `hw` is the old spelling of "a MIDI part with a capture rig": same thing,
 *  only it insists on a recording input, because a part played on a module and
 *  never recorded would leave the mix silent. */
function normalizeHw(spec, trackName, externals = []) {
  const midi = normalizeMidi(spec, trackName, externals)
  if (!midi.capture || !midi.capture.device) {
    throw new ScoreError(
      `track "${trackName}": hw plays on "${midi.port}" but nothing records it: `
      + 'write midi: { port, capture: { device } } for output-only parts, or add "captureDevice" to hw',
    )
  }
  return {
    port: midi.port,
    channel: midi.channel,
    ...(midi.program === undefined ? {} : { program: midi.program }),
    ...(midi.bank === undefined ? {} : { bank: midi.bank }),
    ...(midi.bankLsb === undefined ? {} : { bankLsb: midi.bankLsb }),
    ...(midi.voices === undefined ? {} : { voices: midi.voices }),
    captureDevice: midi.capture.device,
    ...(midi.capture.latencyMs === undefined ? {} : { latencyMs: midi.capture.latencyMs }),
  }
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function number(value, what) {
  const parsed = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(parsed)) throw new Error(`${what} must be a number, got ${JSON.stringify(value)}`)
  return parsed
}

/** A time may be written in seconds (0.5) or counted out loud ("3:1:1:0",
 *  { bar: 3, beat: 1 }) — the latter goes through the tempo map, so a bar line
 *  means the same thing to the score and to the person who wrote it. */
function scoreTime(value, timeMap, what) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && /^\d+(:\d+){0,3}$/.test(value.trim())) {
    const [bar, beat = 1, sixteenth = 1, tick = 0] = value.trim().split(':').map(Number)
    return barToSeconds(timeMap, bar, beat, sixteenth, tick)
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && value.bar !== undefined) {
    return barToSeconds(
      timeMap,
      Number(value.bar),
      Number(value.beat ?? 1),
      Number(value.sixteenth ?? 1),
      Number(value.tick ?? 0),
    )
  }
  const got = typeof value === 'string' ? JSON.stringify(value) : String(value)
  throw new Error(`${what} must be seconds or bar:beat:sixteenth:tick, got ${got}`)
}

function collectNotes(track, warn, drums = false, timeMap = null) {
  const notes = []
  if (!Array.isArray(track.notes)) throw new Error(`track "${track.name}" needs a notes array`)
  const parseOne = (value) => {
    if (drums && typeof value === 'string') {
      const key = value.trim().toLowerCase().replace(/[\s_]+/g, '-')
      if (key in DRUM_MAP) return DRUM_MAP[key]
    }
    return parsePitch(value)
  }
  track.notes.forEach((entry, index) => {
    let start, duration, pitch, velocity, art, expr, lyric
    if (Array.isArray(entry)) {
      ;[start, duration, pitch, velocity, art] = entry
    } else if (entry && typeof entry === 'object') {
      start = entry.t ?? entry.start ?? entry.time
      duration = entry.d ?? entry.dur ?? entry.duration
      pitch = entry.p ?? entry.pitch ?? entry.n ?? entry.note
      velocity = entry.v ?? entry.velocity
      art = entry.art ?? entry.articulation
      expr = entry.expr ?? entry.expression
      lyric = entry.lyric ?? entry.syllable ?? entry.word
    } else {
      throw new Error(`track "${track.name}" note #${index} must be an array or object`)
    }
    start = timeMap ? scoreTime(start, timeMap, `note #${index} start`) : number(start, `note #${index} start`)
    // A start is a place on the timeline and may be counted in bars; a duration
    // is a length, so it stays in seconds (a bar is not a length at a tempo change).
    duration = number(duration, `note #${index} duration`)
    if (start < 0) throw new Error(`track "${track.name}" note #${index} starts before 0`)
    if (duration <= 0) throw new Error(`track "${track.name}" note #${index} duration must be > 0`)
    if (art !== undefined && art !== null && art !== '') {
      if (typeof art !== 'string') throw new Error(`track "${track.name}" note #${index} art must be a string`)
      art = art.trim() || undefined
    } else {
      art = undefined
    }
    // The CC11 arrival value for this track: the curve reaches `expr` when the
    // note ends and holds it until the next mark. One number and no time, so the
    // Agent writes the phrasing instead of counting seconds.
    // A lyric belongs to the note, not the track: one syllable per pitch, and
    // an empty string means the previous syllable is still being held.
    if (lyric !== undefined && lyric !== null && typeof lyric !== 'string') {
      lyric = String(lyric)
    }
    if (expr !== undefined && expr !== null && expr !== '') {
      const value = number(expr, `note #${index} expr`)
      if (value < 0 || value > 127) warn(`track "${track.name}" note #${index} expr clamped to 0..127`)
      expr = Math.max(0, Math.min(127, value))
    } else {
      expr = undefined
    }
    const pitches = Array.isArray(pitch) ? pitch : [pitch]
    if (!pitches.length) throw new Error(`track "${track.name}" note #${index} has no pitch`)
    const strum = art !== undefined && STRUM_ARTS.has(art)
    if (strum && pitches.length < 2) {
      throw new Error(`track "${track.name}" note #${index}: art "${art}" needs a chord (an array of pitches)`)
    }
    const ordered = strum
      ? [...pitches].sort((a, b) => parseOne(a) - parseOne(b))
      : pitches
    if (strum && art === 'strum-up') ordered.reverse()
    const vel = velocity === undefined ? DEFAULT_VELOCITY : Math.round(number(velocity, `note #${index} velocity`))
    if (vel < 1 || vel > 127) warn(`track "${track.name}" note #${index} velocity clamped to 1..127`)
    for (const [position, p] of ordered.entries()) {
      notes.push({
        start: start + (strum ? position * STRUM_SPREAD_SEC : 0),
        duration,
        midi: parseOne(p),
        velocity: Math.max(1, Math.min(127, vel)),
        ...(art ? { art } : {}),
        ...(expr !== undefined ? { expr } : {}),
        ...(typeof lyric === 'string' ? { lyric } : {}),
      })
    }
  })
  return notes
}

function applyHumanize(notes, humanize, seed) {
  if (!humanize) return notes
  const timing = Math.max(0, Number(humanize.timingMs ?? 0)) / 1000
  const velocitySpread = Math.max(0, Number(humanize.velocity ?? 0))
  if (!timing && !velocitySpread) return notes
  const random = mulberry32(seed)
  return notes.map((note) => {
    const shift = timing ? (random() * 2 - 1) * timing : 0
    const velocityJitter = velocitySpread ? Math.round((random() * 2 - 1) * velocitySpread) : 0
    return {
      ...note,
      start: Math.max(0, note.start + shift),
      velocity: Math.max(1, Math.min(127, note.velocity + velocityJitter)),
    }
  })
}

/**
 * Turn `{ t, value }` points into evenly sampled CC events: a straight line
 * between two points, one event every 50 ms. Both the automation points and the
 * note-anchored `expr` marks end up here, so the two routes cannot drift apart.
 */
function sampleCurve(points, { controller = null, kind = 'cc', curve = 'linear' } = {}) {
  const events = []
  const step = 1 / 20
  const eventOf = (t, value) => (kind === 'pc'
    ? { t, type: 'program', program: Math.round(value) }
    : { t, type: 'cc', controller, value: Math.round(value) })
  for (let i = 0; i < points.length; i++) {
    const current = points[i]
    events.push(eventOf(current.t, current.value))
    const next = points[i + 1]
    if (!next) continue
    const segmentCurve = current.curve ?? curve
    // A step curve holds the value until the next point: MIDI controllers already
    // hold, so the point itself is the whole segment. A program change cannot be
    // interpolated at all — there is no program 7.5 — so it always steps.
    if (kind === 'pc' || segmentCurve === 'step' || segmentCurve === 'hold') continue
    const span = next.t - current.t
    if (span <= step) continue
    for (let t = current.t + step; t < next.t - 1e-6; t += step) {
      const ratio = (t - current.t) / span
      events.push(eventOf(t, current.value + (next.value - current.value) * ratio))
    }
  }
  return events
}

/**
 * What a controller name means. `"cc:64"` reaches any of the 128 controllers,
 * `"pc"` is a program change, and `"vst:<name>"` / `"vst2:<name>"` name a plugin
 * parameter. The named forms keep working (`expression` is CC 11).
 */
function parseController(controller) {
  if (typeof controller === 'number' && Number.isFinite(controller)) {
    return { kind: 'cc', cc: Math.trunc(controller) }
  }
  const original = String(controller ?? 'expression').trim()
  const text = original.toLowerCase()
  const ccMatch = /^cc\s*:\s*(\d{1,3})$/.exec(text)
  if (ccMatch) return { kind: 'cc', cc: Number(ccMatch[1]) }
  if (text === 'pc' || text === 'program' || text === 'program-change') return { kind: 'pc', cc: null }
  // Match the prefix case-insensitively but keep the parameter name as written:
  // plugin parameter names are displayed to the person, and lowercasing them here
  // would turn "VCF CUTOFF FREQ" into a name no manual mentions.
  const vstMatch = /^(vst3?|vst2)\s*:\s*(.+)$/i.exec(original)
  if (vstMatch) return { kind: 'param', cc: null, family: vstMatch[1].toLowerCase(), name: vstMatch[2].trim() }
  const cc = AUTOMATION[text]
  return { kind: 'cc', cc }
}

function automationEvents(automation, warn) {
  const trackName = automation.track ?? automation.name
  if (!trackName) throw new Error('automation entry needs a track name')
  const controller = automation.controller ?? automation.cc
  const target = parseController(controller)
  if (target.kind === 'cc' && target.cc === undefined) {
    throw new Error(
      `unknown automation controller "${controller}". Use a named one (volume, pan, expression, `
      + 'sustain, reverb-send), "cc:<0-127>" for any other controller, or "pc" for a program change.',
    )
  }
  if (target.kind === 'cc' && (target.cc < 0 || target.cc > 127)) {
    throw new Error(`automation controller "cc:${target.cc}" is out of range: CC numbers are 0..127`)
  }
  if (target.kind === 'param') {
    // The built-in renderers play a part in one pass, so a parameter cannot move
    // mid-render. A curve still says something useful: its first point is the
    // value the part starts from, and that one can be applied before rendering.
    const points = automation.points
    if (!Array.isArray(points) || points.length === 0) throw new Error(`automation for "${trackName}" needs points`)
    const first = points[0]
    const value = Number(Array.isArray(first) ? first[1] : first?.value)
    if (!Number.isFinite(value)) throw new Error(`automation for "${trackName}" needs a numeric value at every point`)
    warn(
      `track "${trackName}": ${target.family} parameter "${target.name}" is set once, to ${value}, before the part is rendered — `
      + 'a curve cannot move it while the part plays. The rest of the points are ignored.',
    )
    return { trackName, events: [{ type: 'param', parameter: target.name, value, t: 0 }] }
  }
  const points = automation.points
  if (!Array.isArray(points) || points.length === 0) throw new Error(`automation for "${trackName}" needs points`)
  const clamped = []
  const parsed = points.map((point, index) => {
    const [t, raw] = Array.isArray(point) ? point : [point.t, point.v ?? point.value]
    const value = number(raw, `automation point #${index} value`)
    if (value < 0 || value > 127) {
      clamped.push({ index, value, to: Math.max(0, Math.min(127, value)) })
    }
    return { t: Math.max(0, number(t, `automation point #${index} time`)), value: Math.max(0, Math.min(127, value)) }
  })
  // A CC value is 0..127. Writing dB here (-26, -20) is the mistake that is
  // easiest to make — gainDb on the same track takes dB, so the two look alike —
  // and the clamp then turns every negative into 0, which is silence. One real
  // session shipped a warm pad that was digit-for-digit zero for 64 seconds
  // because of this, and the only warning said it sat "102.6 dB below the
  // loudest track", pointing at gainDb instead of at these points.
  if (clamped.length > 0) {
    const worst = clamped[0]
    warn(
      `automation for "${trackName}": ${clamped.length} point(s) fall outside 0..127 and were clamped — point #${worst.index} is ${worst.value}, clamped to ${worst.to}`
      + `${clamped.some((entry) => entry.to === 0) ? ', and 0 silences the controller for its whole span' : ''}.`
      + ' CC values are 0..127, not dB: use 127 for the loudest, 0 for silence, and roughly 100 for a -12 dB part.',
    )
  }
  parsed.sort((a, b) => a.t - b.t)
  const curve = automation.curve === 'step' || automation.curve === 'hold' ? 'step' : 'linear'
  return {
    trackName,
    events: sampleCurve(parsed, { controller: target.cc, kind: target.kind === 'pc' ? 'pc' : 'cc', curve }),
  }
}

/**
 * CC11 curve built from the notes' `expr` marks.
 *
 * Each mark is an arrival value at that note's end; the value holds until the
 * next mark. A track with no marks emits nothing at all, which is what keeps a
 * score without phrasing identical to what it rendered before `expr` existed.
 * Two marks on the same instant take the weaker one, so two parts landing
 * together can never add up into a crescendo nobody asked for.
 */
function expressionEvents(notes) {
  const marks = new Map()
  for (const note of notes) {
    if (note.expr === undefined) continue
    const t = note.start + note.duration
    const previous = marks.get(t)
    if (previous === undefined || note.expr < previous) marks.set(t, note.expr)
  }
  if (marks.size === 0) return []
  const points = [{ t: 0, value: 127 }, ...[...marks].map(([t, value]) => ({ t, value }))]
  points.sort((a, b) => a.t - b.t)
  return sampleCurve(points, { controller: 11 })
}

/**
 * CC7 for a relative gain. spessasynth's concave volume curve gives an
 * attenuation of 40*log10(cc/127) dB, so a plain dB conversion needs /40.
 */
function cc7For(gainDb) {
  return Math.max(1, Math.min(127, Math.round(127 * Math.pow(10, gainDb / 40))))
}

/**
 * Reject notes a VST3 instrument cannot sound, and articulation ids it does not
 * have. The sidecar would render an out-of-range note as silence, so catching it
 * here names the track and the source instead of shipping an empty stem.
 */
export function checkVst3Notes(trackName, entry, notes) {
  const { low, high } = entry.range
  const outside = notes.filter((note) => note.midi < low || note.midi > high)
  if (outside.length > 0) {
    const first = outside[0]
    throw new ScoreError(
      `track "${trackName}" uses VST3 source "${entry.id}" (${entry.name}), whose measured range is MIDI ${low}-${high}; `
      + `note at ${first.start.toFixed(2)}s (pitch ${first.midi}) is outside it and would be silent. `
      + 'Move the pitch into range.',
    )
  }
  const artIds = new Set((entry.articulations ?? []).map((item) => item.id))
  for (const note of notes) {
    if (note.art && !STRUM_ARTS.has(note.art) && !artIds.has(note.art)) {
      throw new ScoreError(
        `track "${trackName}" note at ${note.start.toFixed(2)}s: art "${note.art}" is not one of ${entry.id}'s articulations (${[...artIds].join(', ')})`,
      )
    }
  }
}

/**
 * Compile a score object into per-track event lists.
 * Notes use seconds so the musical timeline and the video timeline share one
 * clock; no tempo map is needed.
 */
export function compileScore(score, { sampleRate = 48000, externals = [] } = {}) {
  if (!score || typeof score !== 'object') throw new ScoreError('score must be a JSON object')
  if (!Array.isArray(score.tracks) || score.tracks.length === 0) throw new ScoreError('score.tracks must be a non-empty array')
  if (score.tracks.length > 16) throw new ScoreError('a score can use at most 16 tracks (one MIDI channel each)')
  // Concert pitch. The renderer resamples the finished mix by 440/tuningHz,
  // so 432 Hz sits 31.8 cents low without any instrument knowing about it.
  const tuningHz = Number(score.tuningHz ?? 440)
  if (!Number.isFinite(tuningHz) || tuningHz < 380 || tuningHz > 500) {
    throw new ScoreError('score.tuningHz must be a concert pitch between 380 and 500 Hz (default 440)')
  }
  const warnings = []
  const warn = (message) => {
    if (!warnings.includes(message)) warnings.push(message)
  }

  let tempo = []
  if (score.tempo !== undefined && score.tempo !== null) {
    try {
      tempo = buildTempoMap(score.tempo)
    } catch (error) {
      throw new ScoreError(error.message)
    }
  }
  // Bar lines mean something even without an explicit tempo: a score counted in
  // bars (bar:beat:sixteenth:tick) reads as 4/4 at 120 BPM unless it says otherwise.
  const timeMap = tempo.length ? tempo : buildTempoMap([{ bar: 1, bpm: 120, meter: [4, 4] }])

  const usedChannels = new Set()
  // Per-track volume goes out as CC7. spessasynth maps CC7 to initialAttenuation
  // with a 40*log10 curve (not the 20*log10 a plain dB gain would need), so the
  // gain is applied as (gainDb - offset) / 40 with one offset per score: that
  // keeps the authored balance, makes positive gains reachable (the loudest
  // track sits at CC7 127) and keeps the master normalisation in charge of the
  // absolute level. See test/verify.mjs "per-track gainDb matches the request".
  const gainCeiling = score.tracks.reduce((max, raw) => {
    const value = Number(raw?.gainDb)
    return Number.isFinite(value) ? Math.max(max, value) : max
  }, 0)
  const tracks = score.tracks.map((raw, index) => {
    const track = raw ?? {}
    const name = String(track.name ?? `track-${index + 1}`)
    const drums = track.drums === true || track.kit === true
      // `instrument: "drums"` is the obvious way to write a drum part; treat it as
      // the explicit flag instead of a melodic track that renders to nothing.
      || /^(drums?|drum ?kit|percussion)$/i.test(String(track.instrument ?? '').trim())
    // A plugin is its own instrument in its own process: it does not claim one
    // of the 16 SoundFont channels, and its bank/program events are meaningless.
    const vst = normalizeVst(track.vst, name)
    // A part that is already a recording: the file plays through nothing, so it
    // claims no channel and produces no MIDI events. It also cannot share a
    // track with a sound source -- a part answers through one path only.
    // The clash is checked before normalising: writing a file and a source on the
    // same part must say so, whichever one would otherwise win.
    const wantsAudio = track.audio !== undefined && track.audio !== null && track.audio !== false
    const provider = track.provider !== undefined && track.provider !== null
      ? normalizeProvider(track.provider, name)
      : undefined
    const namedSource = vst !== undefined
      || provider !== undefined
      || track.hw !== undefined
      || track.midi !== undefined
      || (typeof track.source === 'string' && track.source.trim() !== '')
    if (wantsAudio && namedSource) {
      throw new ScoreError(`track "${name}" writes both audio and a sound source; a part is either a file or something played — keep one of them`)
    }
    const audio = wantsAudio ? normalizeAudio(track.audio, name) : undefined
    if (vst && (track.hw || track.midi)) {
      throw new ScoreError(`track "${name}" asks for both vst and a MIDI port; a part has one sound source — keep one of them`)
    }
    if (track.midi !== undefined && track.hw !== undefined) {
      throw new ScoreError(
        `track "${name}" writes both midi and hw; hw is the old name of "midi with a capture rig" — keep one of them`,
      )
    }
    const midi = vst ? undefined : normalizeMidi(track.midi !== undefined ? track.midi : track.hw, name, externals)
    // A capture rig is what makes the part audible in the mix. Without one the
    // part is pure MIDI output: it plays on the module, nothing records it, and
    // the render has no audio for it — say so instead of letting it vanish.
    // `hw` spelled in the score means "record this back", so it always has a
    // capture half — even when the rig is only named later (the render then
    // says which input is missing). `midi` with a capture rig behaves the same;
    // `midi` alone is output only.
    const recorded = Boolean(midi && (track.hw !== undefined || (midi.capture && midi.capture.device)))
    const hw = recorded ? {
      port: midi.port,
      channel: midi.channel,
      ...(midi.program === undefined ? {} : { program: midi.program }),
      ...(midi.bank === undefined ? {} : { bank: midi.bank }),
      ...(midi.bankLsb === undefined ? {} : { bankLsb: midi.bankLsb }),
      ...(midi.voices === undefined ? {} : { voices: midi.voices }),
      ...(midi.capture && midi.capture.device ? { captureDevice: midi.capture.device } : {}),
      ...(midi.capture && midi.capture.latencyMs !== undefined ? { latencyMs: midi.capture.latencyMs } : {}),
      ...(midi.capture && midi.capture.align === false ? { align: false } : {}),
    } : undefined
    if (midi && !hw && warn) {
      warn(
        `track "${name}" sends MIDI to "${midi.port}" but records nothing, so it adds no audio to the render; `
        + 'add capture: { device } to hear it, or export the arrangement as .mid',
      )
    }
    const external = Boolean(vst || midi)
    let channel
    if (audio || provider) {
      // A recording or another process's render is not addressed by anything:
      // no channel, no program.
      channel = undefined
    } else if (vst) {
      // A plugin part does not consume a SoundFont channel, but a multi-timbral
      // plugin does listen on one, so the part's own number is passed through.
      channel = Number.isInteger(vst.channel) ? vst.channel : 0
    } else if (external) {
      channel = Number.isInteger(midi?.channel) ? midi.channel : 0
    } else {
      channel = Number.isInteger(track.channel) ? track.channel : drums ? 9 : undefined
      if (channel === undefined) {
        channel = [...Array(16).keys()].find((candidate) => !usedChannels.has(candidate) && candidate !== 9)
      }
      if (channel === undefined) throw new ScoreError('ran out of free MIDI channels; merge some tracks')
      if (channel < 0 || channel > 15) throw new ScoreError(`track "${name}": channel must be 0..15`)
      if (usedChannels.has(channel)) throw new ScoreError(`track "${name}": channel ${channel} is already used by another track`)
      usedChannels.add(channel)
    }

    const instrument = resolveInstrument(track.instrument ?? track.program ?? (drums ? 'drums' : 'piano'))
    // Whether the score named a timbre at all: a track that names none falls
    // back to piano, and the reply should say so instead of pretending the
    // fallback was a choice.
    const instrumentExplicit = (track.instrument !== undefined && track.instrument !== null && track.instrument !== '')
      || Number.isFinite(track.program)
    const source = typeof track.source === 'string' && track.source.trim() ? track.source.trim() : undefined
    // `preset` is a VST3 timbre: it names one of the presets the source offers.
    // A SoundFont track picks its timbre with `instrument` instead, so a preset
    // without a source has nothing to apply to and is a mistake worth naming.
    const preset = typeof track.preset === 'string' && track.preset.trim() ? track.preset.trim() : undefined
    if (track.preset !== undefined && track.preset !== null && track.preset !== '' && !preset) {
      throw new ScoreError(`track "${name}": preset must be a non-empty string (the timbre name anyaudio_sources lists for that source)`)
    }
    if (preset && !source) {
      throw new ScoreError(
        `track "${name}": preset "${preset}" needs a source — preset only applies to a VST3 source, `
        + 'so write source as well (anyaudio_sources action "list" gives both).',
      )
    }
    // A source that names a built-in VST3 instrument is not a SoundFont id: the
    // renderer sends this track to the sidecar instead of the SF2 synth.
    const vst3 = source ? builtInCatalog().plugins.find((entry) => entry.id === source) ?? null : null
    const gainDb = Number.isFinite(Number(track.gainDb)) ? Number(track.gainDb) : 0
    const pan = Number.isFinite(Number(track.pan)) ? Math.max(-1, Math.min(1, Number(track.pan))) : 0
    const reverb = Number.isFinite(Number(track.reverb)) ? Math.max(0, Math.min(1, Number(track.reverb))) : 0.35
    const chorus = Number.isFinite(Number(track.chorus)) ? Math.max(0, Math.min(1, Number(track.chorus))) : 0

    // A recorded part plays itself: notes on it would be sent to nothing, so
    // they are read (and validated) but not turned into events.
    let notes = audio ? [] : collectNotes(track, warn, drums, timeMap)
    notes = applyHumanize(notes, track.humanize, index * 7919 + (Number(track.humanize?.seed) || 0))
    // A drum track's pitches are GM drum-map keys, not a melodic range, so the
    // measured range does not apply to it. Whether a drum track may name a VST3
    // source at all is settled where the source is resolved.
    if (vst3 && !drums) checkVst3Notes(name, vst3, notes)

    const events = []
    const program = drums ? 0 : instrument.program
    if (vst) {
      // VST2 parts travel as a MIDI file, so bank/program really reach the
      // plugin — that is how a multi-timbral instrument picks one of its
      // modules (Super Quartet: CC0 0/1/2/3 selects piano/guitar/bass/drums).
      if (Number.isInteger(vst.bank)) events.push({ t: 0, type: 'bank', channel, bank: vst.bank })
      if (Number.isInteger(vst.bankLsb)) events.push({ t: 0, type: 'banklsb', channel, bank: vst.bankLsb })
      events.push({ t: 0, type: 'program', channel, program })
    }
    if (!external && !audio) {
      events.push({ t: 0, type: 'bank', channel, bank: instrument.bank })
      events.push({ t: 0, type: 'program', channel, program })
      events.push({ t: 0, type: 'cc', channel, controller: 7, value: cc7For(gainDb - gainCeiling) })
      events.push({ t: 0, type: 'cc', channel, controller: 10, value: Math.round((pan + 1) * 63.5) })
      events.push({ t: 0, type: 'cc', channel, controller: 91, value: Math.round(reverb * 127) })
      if (chorus > 0) events.push({ t: 0, type: 'cc', channel, controller: 93, value: Math.round(chorus * 127) })
      // The upstream 0.5 slider writes a CC11 curve; it only means something to
      // the SoundFont half, because a plugin part never sees these events.
      for (const event of expressionEvents(notes)) events.push({ ...event, channel })
    }
    for (const note of notes) {
      events.push({ t: note.start, type: 'on', channel, note: note.midi, velocity: note.velocity })
      events.push({ t: note.start + note.duration, type: 'off', channel, note: note.midi })
    }
    events.sort((a, b) => a.t - b.t || EVENT_PRIORITY[a.type] - EVENT_PRIORITY[b.type])

    // The linear gain that CC7 will apply for this track. A plugin part has no
    // CC7 to send, so the same number is applied to its samples instead — that
    // keeps one `gainDb` meaning across both halves of a hybrid score.
    const mixGain = Math.pow(10, (gainDb - gainCeiling) / 40)

    const end = notes.reduce((max, note) => Math.max(max, note.start + note.duration), 0)
    return {
      name, channel, program, bank: instrument.bank, instrument: instrument.label, instrumentExplicit, source,
      preset, vst3, drums, gainDb, pan, reverb, chorus, mixGain, notes, events, endSec: end,
      ...(vst ? { vst } : {}),
      ...(midi ? { midi } : {}),
      ...(hw ? { hw } : {}),
      ...(audio ? { audio } : {}),
      ...(provider ? { provider } : {}),
    }
  })

  const byName = new Map(tracks.map((track) => [track.name, track]))
  for (const automation of score.automation ?? []) {
    const { trackName, events } = automationEvents(automation, warn)
    const target = byName.get(trackName)
    // The name is the identifier here, and the mistake in a real session was
    // passing the track's index instead. Naming what is available ends it; a bare
    // "unknown track" leaves the model guessing at the same wrong value.
    if (!target) {
      const available = tracks.map((track, index) => `#${index} "${track.name}"`).join(', ')
      throw new ScoreError(
        `automation references unknown track "${trackName}". This score has: ${available || '(none)'}. `
        + 'automation.track takes the track name, not its index or MIDI channel.',
      )
    }
    // Both routes write the same controller. A track that already carries `expr`
    // marks and then gets an expression automation curve is pressed twice, and
    // which value survives depends on event order — say it rather than ship a
    // curve nobody can predict.
    if (events[0]?.controller === 11 && target.notes.some((note) => note.expr !== undefined)) {
      warn(`track "${trackName}": "expr" marks and an "expression" automation curve both drive CC11 — use one of them, since the last event at each moment wins`)
    }
    // A plugin parameter is not a MIDI event: it becomes a fixed value on the
    // part, so the renderer sets it once before the first block.
    for (const event of events.filter((item) => item.type === 'param')) {
      if (!target.vst) {
        warn(`track "${trackName}": "${event.parameter}" is a plugin parameter, but this track names no vst — the value is ignored`)
        continue
      }
      target.vst = { ...target.vst, params: { ...(target.vst.params ?? {}), [event.parameter]: event.value } }
    }
    for (const event of events) {
      if (event.type === 'param') continue
      target.events.push({ ...event, channel: target.channel })
    }
    target.events.sort((a, b) => a.t - b.t || EVENT_PRIORITY[a.type] - EVENT_PRIORITY[b.type])
  }

  // Expression writes what a player adds on top of the notes — a bend, a
  // swell, the pedal, a little timing slack. It runs after automation so an
  // expression never silently replaces a controller the score set on purpose.
  const expressionReports = Array.isArray(score.expression) && score.expression.length
    ? applyExpression(tracks, score.expression, { warn })
    : []

  // A tempo map decides where bar lines fall, not what the notes sound like:
  // a score keeps its note times in seconds, so changing the tempo at bar 9
  // never moves audio that was already rendered. buildTempoMap throws a plain
  // Error; a bad score should surface as a ScoreError like every other refusal.

  const endSec = tracks.reduce((max, track) => Math.max(max, track.endSec), 0)
  const declared = Number(score.durationSec)
  const durationSec = Number.isFinite(declared) && declared > 0 ? Math.max(declared, endSec) : endSec

  return {
    sampleRate,
    title: score.title ?? 'untitled',
    tracks,
    endSec,
    durationSec,
    effects: {
      reverb: Number.isFinite(Number(score.effects?.reverb)) ? Number(score.effects.reverb) : 1,
      chorus: Number.isFinite(Number(score.effects?.chorus)) ? Number(score.effects.chorus) : 0,
      delay: Number.isFinite(Number(score.effects?.delay)) ? Number(score.effects.delay) : 0,
    },
    ...(expressionReports.length ? { expression: expressionReports } : {}),
    ...(tempo.length ? { tempo } : {}),
    ...(tuningHz !== 440 ? { tuningHz } : {}),
    warnings,
  }
}

export { BLOCK }
