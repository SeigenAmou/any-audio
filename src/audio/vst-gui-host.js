/**
 * The GUI preset host.
 *
 * Some plug-ins keep their preset inside a chunk the host only ever hands over
 * through its own window: SD-8's `.fxb` files are a `CcnK`/`FBCh` bank chunk that
 * `load_state` accepts and silently ignores, and the only way to get a single
 * program out of it is the plug-in's own editor. `VstGuiHost.exe` exists for
 * exactly that — it loads a plug-in, shows its native window, and writes a
 * standard `.vstpreset` / `.fxp` that every other host can read.
 *
 * It is a separate executable, not part of this package: the build is Windows
 * only and it pulls the MSVC runtime. `bin/vst-gui-host/VstGuiHost.exe` is where
 * a release puts it; `ANYAUDIO_VST_HOST` points somewhere else.
 *
 * Every action is one CLI call and one JSON answer, so the plugin never links
 * against it and a missing binary is a clean "not installed" rather than a crash.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')

/** Where the host binary lives, or null when this machine has none. */
export function vstHostPath() {
  const configured = String(process.env.ANYAUDIO_VST_HOST ?? '').trim()
  if (configured) return existsSync(configured) ? configured : null
  if (process.platform !== 'win32') return null
  const bundled = join(REPO_ROOT, 'bin', 'vst-gui-host', 'VstGuiHost.exe')
  return existsSync(bundled) ? bundled : null
}

/** Whether the host is installed, and what it says about itself. */
export function vstHostStatus() {
  const path = vstHostPath()
  if (!path) {
    return {
      installed: false,
      path: null,
      note: '放一个 VstGuiHost.exe 到 bin/vst-gui-host/，或把 ANYAUDIO_VST_HOST 指向它',
    }
  }
  const run = spawnSync(path, ['--version'], { encoding: 'utf8', timeout: 15000, windowsHide: true })
  const version = String(run.stdout ?? '').trim() || `exit ${run.status}`
  return { installed: true, path, version }
}

function runHost(args, { timeoutMs = 120000 } = {}) {
  const path = vstHostPath()
  if (!path) throw new Error('VstGuiHost.exe is not installed (bin/vst-gui-host/ or ANYAUDIO_VST_HOST)')
  const run = spawnSync(path, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true })
  const stdout = String(run.stdout ?? '').trim()
  const stderr = String(run.stderr ?? '').trim()
  if (run.error) throw new Error(`the preset host could not start: ${run.error.message}`)
  if (run.status !== 0) {
    throw new Error(`the preset host failed (exit ${run.status}): ${(stderr || stdout || 'no output').slice(0, 600)}`)
  }
  return { stdout, stderr }
}

const jsonTail = (text) => {
  // `--json` prints a bare array for --params and --scan, an object elsewhere;
  // an otherwise chatty host may print a banner first, so start at the last
  // opening bracket and widen to the first one that parses.
  const starts = []
  for (let i = text.length - 1; i >= 0; i--) if (text[i] === '{' || text[i] === '[') starts.push(i)
  for (const start of starts) {
    try { return JSON.parse(text.slice(start)) } catch { /* keep looking */ }
  }
  return null
}

/** The parameters of one plug-in, in the host's own order. */
export function hostParams(plugin, presetFile = null) {
  const args = ['--params', '--plugin', plugin, '--json']
  if (presetFile) args.push('--preset', presetFile)
  const { stdout } = runHost(args)
  const parsed = jsonTail(stdout)
  return Array.isArray(parsed) ? parsed : (parsed?.parameters ?? [])
}

/**
 * Write a standard preset file without opening a window.
 *
 * `sets` is `{ "Cutoff": 0.4 }` in the plug-in's own raw range. The host loads
 * the plugin, applies the values, and writes `.vstpreset` (VST3) or `.fxp`
 * (VST2) — the one path that works for a plug-in whose own exporter is the only
 * thing that understands its state.
 */
export function hostExportPreset(plugin, out, sets = {}) {
  const args = ['--export-preset', '--plugin', plugin, '--out', out]
  for (const [name, value] of Object.entries(sets ?? {})) args.push('--set', `${name}=${value}`)
  runHost(args, { timeoutMs: 180000 })
  if (!existsSync(out)) throw new Error(`the preset host reported success but wrote no file at ${out}`)
  return { path: out, bytes: readFileSync(out).length }
}

/** Open the plug-in's own window so a person can dial it in and export. */
export function openHostEditor(plugin, { presetFile = null, quitAfterSec = null } = {}) {
  const path = vstHostPath()
  if (!path) throw new Error('VstGuiHost.exe is not installed (bin/vst-gui-host/ or ANYAUDIO_VST_HOST)')
  const args = ['--gui', '--plugin', plugin]
  if (presetFile) args.push('--preset', presetFile)
  if (quitAfterSec) args.push('--quit-after', String(quitAfterSec))
  const child = spawn(path, args, { detached: true, stdio: 'ignore', windowsHide: false })
  child.unref()
  return { pid: child.pid, args }
}

/** Every plug-in the host can see under the folders AnyAudio also scans. */
export function hostScanAnyaudio() {
  const { stdout } = runHost(['--scan-anyaudio', '--json'], { timeoutMs: 180000 })
  const parsed = jsonTail(stdout)
  return Array.isArray(parsed) ? parsed : (parsed?.plugins ?? [])
}
