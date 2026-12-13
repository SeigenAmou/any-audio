/**
 * VST 分类档案：哪些插件是乐器、哪些是效果器。
 *
 * 扫描只看得见文件名和 PE 头；加载一次问 pedalboard 的 is_instrument 才答得出。
 * 一次加载要 0.5–20 秒，所以答案落成缓存：扫一遍（probe:true）之后，再 scan
 * 就是秒开的。认不出来的一律不猜——不知道就说不知道。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { anyaudioHome } from './home.js'
import { probeVstPlugins } from './vst-host.js'

const FILE = 'vst-kinds.json'

function kindFile() {
  return join(anyaudioHome(), FILE)
}

/** 缓存：小写路径 → { kind: 'instrument'|'effect', at, name?, vendor? }。 */
export async function readVstKinds() {
  try {
    const parsed = JSON.parse(await readFile(kindFile(), 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export async function writeVstKinds(map) {
  await mkdir(dirname(kindFile()), { recursive: true })
  await writeFile(kindFile(), JSON.stringify(map, null, 2), 'utf8')
}

export function kindOf(kinds, path) {
  const entry = kinds[String(path ?? '').toLowerCase()]
  return entry?.kind === 'instrument' || entry?.kind === 'effect' ? entry.kind : ''
}

/**
 * 加载一批插件弄清它们是乐器还是效果器，写回缓存。
 *
 * 并发默认 3：大采样器一次加载要几秒、几百 MB，再多会把内存挤爆。已缓存的
 * 路径直接跳过。返回本次探测成功的数量与失败数量。
 */
export async function classifyVstPlugins(paths, { concurrency = 3, timeoutMs = 20000 } = {}) {
  const kinds = await readVstKinds()
  const todo = [...new Set((Array.isArray(paths) ? paths : []).map((path) => String(path)).filter(Boolean))]
    .filter((path) => !kindOf(kinds, path))
  let probed = 0
  let failed = 0
  let cursor = 0
  const worker = async () => {
    while (cursor < todo.length) {
      const path = todo[cursor]
      cursor += 1
      try {
        const [row] = await probeVstPlugins([path], { timeoutMs })
        if (row?.ok) {
          kinds[path.toLowerCase()] = {
            kind: row.instrument ? 'instrument' : 'effect',
            at: Date.now(),
            ...(row.name ? { name: row.name } : {}),
            ...(row.vendor ? { vendor: row.vendor } : {}),
          }
          probed += 1
        } else {
          failed += 1
        }
      } catch {
        failed += 1
      }
    }
  }
  const width = Math.max(1, Math.min(concurrency, todo.length))
  await Promise.all(Array.from({ length: width }, () => worker()))
  if (probed) await writeVstKinds(kinds)
  return { probed, failed, pending: todo.length - probed - failed, kinds }
}
