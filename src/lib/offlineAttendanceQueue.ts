/**
 * Offline attendance draft queue backed by localStorage.
 * Stores unsent `save_draft_session` payloads when offline or on network failure,
 * and replays them automatically when connectivity returns.
 */

import type { SessionType } from '../types'

const STORAGE_KEY = 'proxy_offline_attendance_drafts_v1'

export interface QueuedDraftPayload {
  id: string
  sessionId: number | null
  teachingAssignmentId: number
  date: string
  sessionType: SessionType
  records: { student_id: number; status: 'present' | 'absent' }[]
  queuedAt: string
  label?: string
}

function readQueue(): QueuedDraftPayload[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeQueue(items: QueuedDraftPayload[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY)
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
    }
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
}

export function getQueuedDrafts(): QueuedDraftPayload[] {
  return readQueue()
}

export function enqueueOfflineDraft(
  payload: Omit<QueuedDraftPayload, 'id' | 'queuedAt'>
): QueuedDraftPayload {
  const queue = readQueue()
  const key = `${payload.teachingAssignmentId}:${payload.date}:${payload.sessionType}`
  const existingIdx = queue.findIndex(
    item => `${item.teachingAssignmentId}:${item.date}:${item.sessionType}` === key
  )

  const entry: QueuedDraftPayload = {
    ...payload,
    id: existingIdx >= 0 ? queue[existingIdx].id : `${key}:${Date.now()}`,
    queuedAt: new Date().toISOString(),
  }

  if (existingIdx >= 0) {
    queue[existingIdx] = entry
  } else {
    queue.push(entry)
  }

  writeQueue(queue)
  return entry
}

export function removeQueuedDraft(id: string): void {
  writeQueue(readQueue().filter(item => item.id !== id))
}

export interface FlushResult {
  synced: number
  failed: number
  remaining: number
}

export async function flushOfflineDraftQueue(
  submitFn: (payload: QueuedDraftPayload) => Promise<{ error?: { message?: string } | null }>
): Promise<FlushResult> {
  const queue = readQueue()
  if (queue.length === 0) return { synced: 0, failed: 0, remaining: 0 }

  let synced = 0
  let failed = 0
  const remaining: QueuedDraftPayload[] = []

  for (const item of queue) {
    try {
      const res = await submitFn(item)
      if (res?.error) {
        failed++
        remaining.push(item)
      } else {
        synced++
      }
    } catch {
      failed++
      remaining.push(item)
    }
  }

  writeQueue(remaining)
  return { synced, failed, remaining: remaining.length }
}
