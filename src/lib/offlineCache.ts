/**
 * Lightweight localStorage cache for offline-first student attendance summaries
 * and latest published timetable metadata (used in basements / poor-signal areas).
 */

interface CacheEnvelope<T> {
  savedAt: number
  data: T
}

export function saveOfflineCache<T>(key: string, data: T): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    const payload: CacheEnvelope<T> = { savedAt: Date.now(), data }
    window.localStorage.setItem(`proxy_cache_${key}`, JSON.stringify(payload))
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
}

export function readOfflineCache<T>(key: string, maxAgeMs = 7 * 24 * 60 * 60 * 1000): T | undefined {
  if (typeof window === 'undefined' || !window.localStorage) return undefined
  try {
    const raw = window.localStorage.getItem(`proxy_cache_${key}`)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as CacheEnvelope<T>
    if (!parsed || typeof parsed.savedAt !== 'number') return undefined
    if (Date.now() - parsed.savedAt > maxAgeMs) return undefined
    return parsed.data
  } catch {
    return undefined
  }
}
