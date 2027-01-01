function calcPercentLocal(attended: number, held: number): number | null {
  if (held <= 0) return null
  return Math.round((attended / held) * 1000) / 10
}

export interface PlannerSubjectSummary {
  subjectId: number
  subjectName: string
  subjectCode: string
  attended: number
  held: number
}

export interface PlannerSlot {
  subjectId: number
  weekday: number // 0=Mon .. 6=Sun
}

export interface PlannedSubjectImpact {
  subjectId: number
  subjectName: string
  subjectCode: string
  currentPercent: number | null
  missedClasses: number
  projectedPercent: number | null
  projectedAttended: number
  projectedHeld: number
  status: 'safe' | 'warning' | 'danger' | 'unknown'
}

/**
 * Counts how many times each weekday (0=Mon..6=Sun) occurs in [startISO, endISO] inclusive.
 * Caps range at 90 days to guard against huge accidental inputs.
 */
export function countWeekdaysInRange(startISO: string, endISO: string): Record<number, number> {
  const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }
  const sMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startISO.trim())
  const eMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endISO.trim())
  if (!sMatch || !eMatch) return counts

  const start = new Date(Number(sMatch[1]), Number(sMatch[2]) - 1, Number(sMatch[3]))
  const end = new Date(Number(eMatch[1]), Number(eMatch[2]) - 1, Number(eMatch[3]))
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return counts

  const cursor = new Date(start)
  let steps = 0
  while (cursor <= end && steps < 90) {
    const jsDay = cursor.getDay()
    const weekday = jsDay === 0 ? 6 : jsDay - 1
    counts[weekday] = (counts[weekday] ?? 0) + 1
    cursor.setDate(cursor.getDate() + 1)
    steps++
  }

  return counts
}

/**
 * Projects attendance per subject assuming every scheduled class in [startISO, endISO] is skipped.
 */
export function calcSafeSkipPlan(
  summaries: PlannerSubjectSummary[],
  slots: PlannerSlot[],
  startISO: string,
  endISO: string,
  threshold: number
): PlannedSubjectImpact[] {
  const weekdayCounts = countWeekdaysInRange(startISO, endISO)
  const missedBySubject = new Map<number, number>()

  for (const slot of slots) {
    const add = weekdayCounts[slot.weekday] ?? 0
    if (add > 0) {
      missedBySubject.set(slot.subjectId, (missedBySubject.get(slot.subjectId) ?? 0) + add)
    }
  }

  return summaries.map(s => {
    const missedClasses = missedBySubject.get(s.subjectId) ?? 0
    const projectedHeld = s.held + missedClasses
    const projectedAttended = s.attended
    const currentPercent = calcPercentLocal(s.attended, s.held)
    const projectedPercent = calcPercentLocal(projectedAttended, projectedHeld)

    let status: PlannedSubjectImpact['status'] = 'unknown'
    if (projectedPercent !== null) {
      if (projectedPercent >= threshold + 5) status = 'safe'
      else if (projectedPercent >= threshold) status = 'warning'
      else status = 'danger'
    }

    return {
      subjectId: s.subjectId,
      subjectName: s.subjectName,
      subjectCode: s.subjectCode,
      currentPercent,
      missedClasses,
      projectedPercent,
      projectedAttended,
      projectedHeld,
      status,
    }
  })
}
