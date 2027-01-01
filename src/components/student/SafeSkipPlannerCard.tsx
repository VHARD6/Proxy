import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { calcSafeSkipPlan, type PlannerSubjectSummary } from '../../lib/safeSkipPlanner'
import { extractSingleRelation } from '../../lib/adminUtils'
import { todayISO } from '../../lib/utils'
import Badge from '../ui/Badge'
import { CalendarRange } from 'lucide-react'

interface Props {
  classId: number | null | undefined
  batchId: number | null | undefined
  summaries: PlannerSubjectSummary[]
  threshold: number
}

export default function SafeSkipPlannerCard({ classId, batchId, summaries, threshold }: Props) {
  const [startDate, setStartDate] = useState(todayISO)
  const [endDate, setEndDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 2)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })

  const { data: slots = [] } = useQuery({
    queryKey: ['planner-slots', classId, batchId],
    enabled: !!classId,
    queryFn: async () => {
      const { data: tas, error: taErr } = await supabase
        .from('teaching_assignments')
        .select('id, batch_id, subject_id')
        .eq('class_id', classId!)
      if (taErr) throw taErr

      const validTas = (tas ?? []).filter(a => a.batch_id === null || a.batch_id === batchId)
      if (validTas.length === 0) return []

      const taToSubject = new Map(validTas.map(a => [a.id, a.subject_id]))
      const { data, error } = await supabase
        .from('timetable_slots')
        .select('teaching_assignment_id, weekday, teaching_assignments(subject_id)')
        .in('teaching_assignment_id', validTas.map(a => a.id))
      if (error) throw error

      return (data ?? [])
        .map(row => {
          const ta = extractSingleRelation(row.teaching_assignments as any)
          const subjectId = ta?.subject_id ?? taToSubject.get(row.teaching_assignment_id)
          return subjectId ? { subjectId: Number(subjectId), weekday: row.weekday } : null
        })
        .filter((x): x is { subjectId: number; weekday: number } => x !== null)
    },
  })

  const plan = useMemo(
    () => calcSafeSkipPlan(summaries, slots, startDate, endDate, threshold),
    [summaries, slots, startDate, endDate, threshold]
  )

  const totalMissed = plan.reduce((acc, item) => acc + item.missedClasses, 0)
  const invalidRange = endDate < startDate

  if (!classId || summaries.length === 0) return null

  return (
    <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
            <CalendarRange size={16} className="text-brand-600 shrink-0" />
            <span>Safe Skip / Leave Planner</span>
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Pick dates to preview attendance impact from your scheduled classes.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-gray-600">From</span>
          <input
            type="date"
            value={startDate}
            onChange={e => setStartDate(e.target.value)}
            className="w-full min-h-[44px] text-sm rounded-xl border border-gray-300 px-2.5 bg-gray-50"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-gray-600">To</span>
          <input
            type="date"
            value={endDate}
            onChange={e => setEndDate(e.target.value)}
            className="w-full min-h-[44px] text-sm rounded-xl border border-gray-300 px-2.5 bg-gray-50"
          />
        </label>
      </div>

      {invalidRange ? (
        <p className="text-xs text-red-600">End date must be on or after the start date.</p>
      ) : slots.length === 0 ? (
        <p className="text-xs text-gray-500">
          No weekly timetable slots are configured for your class yet.
        </p>
      ) : totalMissed === 0 ? (
        <p className="text-xs text-green-700 bg-green-50 border border-green-100 rounded-xl px-3 py-2">
          No scheduled classes fall within this date range.
        </p>
      ) : (
        <div className="space-y-2 pt-1">
          {plan
            .filter(item => item.missedClasses > 0)
            .map(item => (
              <div
                key={item.subjectId}
                className="flex items-center justify-between gap-2 bg-gray-50 rounded-xl px-3 py-2 border border-gray-100"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900 truncate">{item.subjectName}</p>
                  <p className="text-xs text-gray-500">
                    -{item.missedClasses} class{item.missedClasses > 1 ? 'es' : ''} · {item.projectedAttended}/{item.projectedHeld}
                  </p>
                </div>
                <div className="shrink-0">
                  <Badge
                    variant={
                      item.status === 'safe'
                        ? 'green'
                        : item.status === 'warning'
                        ? 'yellow'
                        : item.status === 'danger'
                        ? 'red'
                        : 'gray'
                    }
                  >
                    {item.projectedPercent !== null ? `${item.projectedPercent}%` : '--'}
                  </Badge>
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  )
}
