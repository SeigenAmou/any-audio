/**
 * Score loading for the timeline roll.
 *
 * A music render freezes the score it came from next to the material
 * (sources/<id>.score.json), and the host reduces it to note rectangles on
 * request. This is the same memoised one-per-material pattern as peaks.js: the
 * editor wants the notes the moment a clip is visible, and two clips of the same
 * material must not fetch twice.
 */
import { useEffect, useState } from 'react'
import { API } from '../api.js'

const cache = new Map()

export function scoreUrl(root, projectId, materialId) {
  return `${API}/clipbay/score?root=${encodeURIComponent(root)}&project=${encodeURIComponent(projectId)}&id=${encodeURIComponent(materialId)}`
}

/** Fetch one material's score, memoised. Resolves to null when it has none. */
export function loadScore(url) {
  const existing = cache.get(url)
  if (existing) return existing
  const pending = fetch(url)
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => (body && body.ok && body.score ? body.score : null))
    .catch(() => null)
  cache.set(url, pending)
  return pending
}

/** Drop everything, for a workspace switch or a test. */
export function clearScoreCache() {
  cache.clear()
}

/**
 * Load the score of every material that has one. Materials without a snapshot
 * are skipped without a request, so a project of recordings costs nothing.
 */
export function useScores(root, projectId, materials) {
  const [byId, setById] = useState(() => new Map())

  useEffect(() => {
    if (!root || !projectId || materials.length === 0) return undefined
    let cancelled = false
    const wanted = materials.filter((material) => material?.id && material?.source?.snapshot)
    if (wanted.length === 0) {
      setById(new Map())
      return undefined
    }
    Promise.all(wanted.map((material) => loadScore(scoreUrl(root, projectId, material.id))))
      .then((results) => {
        if (cancelled) return
        const next = new Map()
        wanted.forEach((material, index) => {
          if (results[index]) next.set(material.id, results[index])
        })
        setById(next)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [root, projectId, materials])

  return byId
}
