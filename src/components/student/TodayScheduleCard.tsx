import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { formatTime, todayWeekday, WEEKDAY_FULL } from '../../lib/utils'
import { extractSingleRelation } from '../../lib/adminUtils'
import { Calendar, Clock, ChevronRight } from 'lucide-react'

interface Props {
  classId: number | null | undefined
  batchId: number | null | undefined
}

function toMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

export default function TodayScheduleCard({ classId, batchId }: Props) {
  const [nowMinutes, setNowMinutes] = useState(() => {
    const d = new Date()
    return d.getHours() * 60 + d.getMinutes()
  })

  // Refresh countdown every 60s
  useEffect(() => {
    const id = window.setInterval(() => {
      const d = new Date()
      setNowMinutes(d.getHours() * 60 + d.getMinutes())
    }, 60_000)
    return () => window.clearInterval(id)
  }, [])

  const weekday = todayWeekday()

  const { data: todaySlots = [], isLoading } = useQuery({
    queryKey: ['student-today-slots', classId, batchId, weekday],
    enabled: !!classId,
    queryFn: async () => {
      const { data: tas, error: taErr } = await supabase
        .from('teaching_assignments')
        .select('id, batch_id')
        .eq('class_id', classId!)
      if (taErr) throw taErr

      const ids = (tas ?? [])
        .filter(a => a.batch_id === null || a.batch_id === batchId)
        .map(a => a.id)
      if (ids.length === 0) return []

      const { data, error } = await supabase
        .from('timetable_slots')
        .select('id, start_time, end_time, room, teaching_assignments(subject_id, subjects(id, name, code, type))')
        .in('teaching_assignment_id', ids)
        .eq('weekday', weekday)
        .order('start_time')

      if (error) throw error
      return data ?? []
    },
  })

  const slots = todaySlots
  let highlighted: { slotId: number; state: 'live' | 'next'; label: string } | null = null
  for (const slot of slots) {
    const start = toMinutes(slot.start_time)
    const end = toMinutes(slot.end_time)
    if (nowMinutes >= start && nowMinutes < end) {
      highlighted = { slotId: slot.id, state: 'live', label: 'In progress' }
      break
    }
    if (start > nowMinutes) {
      const diff = start - nowMinutes
      const label = diff < 60 ? `Starts in ${diff}m` : `Starts in ${Math.floor(diff / 60)}h ${diff % 60}m`
      highlighted = { slotId: slot.id, state: 'next', label }
      break
    }
  }

  if (!classId || isLoading) return null

  return (
    <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
          <Calendar size={16} className="text-brand-600 shrink-0" />
          <span>Today&apos;s Classes ({WEEKDAY_FULL[weekday]})</span>
        </h2>
        <Link to="/student/timetable" className="text-xs font-medium text-brand-600 hover:underline shrink-0">
          Full Schedule
        </Link>
      </div>

      {todaySlots.length === 0 ? (
        <p className="text-xs text-gray-500">No classes scheduled today. Enjoy your free day!</p>
      ) : (
        <div className="space-y-2">
          {todaySlots.map(slot => {
            const ta = extractSingleRelation(slot.teaching_assignments as any)
            const subject = extractSingleRelation(ta?.subjects)
            const subjectId = subject?.id ?? ta?.subject_id
            const activeHighlight = highlighted && highlighted.slotId === slot.id ? highlighted : null
            const ended = toMinutes(slot.end_time) <= nowMinutes

            const row = (
              <div
                className={`rounded-xl border px-3 py-2.5 flex items-center gap-3 transition-colors ${
                  activeHighlight?.state === 'live'
                    ? 'border-green-300 bg-green-50/70'
                    : activeHighlight
                    ? 'border-brand-300 bg-brand-50/60'
                    : ended
                    ? 'border-gray-100 bg-gray-50/70 opacity-70'
                    : 'border-gray-100 bg-gray-50/40 hover:border-brand-200'
                }`}
              >
                <div className="min-w-[62px] text-center shrink-0">
                  <p className="text-xs font-bold text-gray-800">{formatTime(slot.start_time)}</p>
                  <p className="text-xs text-gray-400">{formatTime(slot.end_time)}</p>
                </div>
                <div className="w-px h-8 bg-gray-200 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-gray-900 truncate">{subject?.name ?? 'Class'}</p>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500 mt-0.5">
                    <span>{slot.room ? `Room ${slot.room}` : 'Room TBA'}</span>
                    {activeHighlight && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full font-semibold ${
                          activeHighlight.state === 'live'
                            ? 'bg-green-100 text-green-800'
                            : 'bg-brand-100 text-brand-700'
                        }`}
                      >
                        <Clock size={11} />
                        {activeHighlight.label}
                      </span>
                    )}
                  </div>
                </div>
                {subjectId && <ChevronRight size={16} className="text-gray-400 shrink-0" />}
              </div>
            )

            return subjectId ? (
              <Link key={slot.id} to={`/student/subject/${subjectId}`} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-xl">
                {row}
              </Link>
            ) : (
              <div key={slot.id}>{row}</div>
            )
          })}
        </div>
      )}
    </div>
  )
}
