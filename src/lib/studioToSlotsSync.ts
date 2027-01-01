import { supabase } from './supabase'
import type { MasterTimetableGridData } from '../types/timetableMaker'

export interface SyncSlotCandidate {
  teaching_assignment_id: number
  weekday: number
  start_time: string
  end_time: string
  room: string | null
}

/** Converts "08.00" or "8:30" into "08:00:00" HH:MM:SS format */
export function normalizeStudioTime(raw: string): string | null {
  const match = /^(\d{1,2})[.:](\d{2})$/.exec(String(raw ?? '').trim())
  if (!match) return null
  const h = Number(match[1])
  const m = Number(match[2])
  if (h < 0 || h > 23 || m < 0 || m > 59) return null
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`
}

/** Converts YYYY-MM-DD date string into app weekday index (0=Mon..6=Sun) */
export function isoDateToWeekday(dateISO: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO.trim())
  const d = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(dateISO)
  const jsDay = d.getDay()
  return jsDay === 0 ? 6 : jsDay - 1
}

export interface StudioSyncResult {
  syncedCount: number
  skippedCount: number
  weekday: number
}

/**
 * Syncs a published Timetable Studio grid for a given date into `timetable_slots`
 * so Student Home (Today's Classes), Safe Skip Planner, and Professor Home stay in sync.
 */
export async function syncStudioGridToWeeklySlots(
  gridData: MasterTimetableGridData,
  dateISO: string,
  semester: number
): Promise<StudioSyncResult> {
  const weekday = isoDateToWeekday(dateISO)

  const [{ data: classes, error: cErr }, { data: subjects, error: sErr }, { data: assignments, error: aErr }] =
    await Promise.all([
      supabase.from('classes').select('id, name, semester').eq('semester', semester),
      supabase.from('subjects').select('id, name, code'),
      supabase.from('teaching_assignments').select('id, class_id, subject_id, batch_id'),
    ])

  if (cErr) throw cErr
  if (sErr) throw sErr
  if (aErr) throw aErr

  const classList = classes ?? []
  const subjectList = subjects ?? []
  const taList = assignments ?? []

  const norm = (v: string | undefined | null) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '')

  const findClassId = (branchLabel: string): number | null => {
    const target = norm(branchLabel)
    const exact = classList.find(c => norm(c.name) === target)
    if (exact) return exact.id
    const partial = classList.find(c => norm(c.name).includes(target) || target.includes(norm(c.name)))
    return partial?.id ?? null
  }

  const findSubjectId = (cellSubj: string): number | null => {
    const target = norm(cellSubj)
    if (!target || target === '-') return null
    const byCode = subjectList.find(s => norm(s.code) === target || norm(s.code).startsWith(`${target}-`))
    if (byCode) return byCode.id
    const byName = subjectList.find(s => norm(s.name).includes(target) || norm(s.name) === target)
    return byName?.id ?? null
  }

  const candidates: SyncSlotCandidate[] = []
  const touchedAssignmentIds = new Set<number>()
  let skippedCount = 0

  for (const period of gridData.periods) {
    if (period.isBreak) continue
    const startTime = normalizeStudioTime(period.startTime)
    const endTime = normalizeStudioTime(period.endTime)
    if (!startTime || !endTime) continue

    gridData.branches.forEach((branchLabel, branchIdx) => {
      const cell = gridData.cells[`${period.id}_${branchIdx}`]
      if (!cell || cell.type === 'empty' || cell.type === 'break') return

      const classId = findClassId(branchLabel)
      if (!classId) {
        skippedCount++
        return
      }

      if (cell.type === 'theory' && cell.subject) {
        const subjectId = findSubjectId(cell.subject)
        if (!subjectId) {
          skippedCount++
          return
        }
        const ta = taList.find(a => a.class_id === classId && a.subject_id === subjectId && a.batch_id === null)
          ?? taList.find(a => a.class_id === classId && a.subject_id === subjectId)
        if (!ta) {
          skippedCount++
          return
        }
        touchedAssignmentIds.add(ta.id)
        candidates.push({
          teaching_assignment_id: ta.id,
          weekday,
          start_time: startTime,
          end_time: endTime,
          room: cell.room?.trim() || null,
        })
      }
    })
  }

  if (touchedAssignmentIds.size === 0) {
    return { syncedCount: 0, skippedCount, weekday }
  }

  // Replace slots for this weekday only across matched assignments
  const { error: delErr } = await supabase
    .from('timetable_slots')
    .delete()
    .eq('weekday', weekday)
    .in('teaching_assignment_id', Array.from(touchedAssignmentIds))
  if (delErr) throw delErr

  if (candidates.length > 0) {
    const { error: insErr } = await supabase.from('timetable_slots').insert(candidates)
    if (insErr) throw insErr
  }

  return { syncedCount: candidates.length, skippedCount, weekday }
}
