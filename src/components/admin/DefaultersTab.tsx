import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { extractSingleRelation } from '../../lib/adminUtils'
import { calcPercent } from '../../lib/attendance'
import { downloadCsvFile } from '../../lib/exportUtils'
import { useAuth } from '../../hooks/useAuth'
import Badge from '../ui/Badge'
import Button from '../ui/Button'
import Spinner from '../ui/Spinner'
import { AlertTriangle, Download, Megaphone, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'

interface DefaulterRow {
  studentId: number
  name: string
  rollNo: string
  classId: number
  className: string
  semester: number
  attended: number
  held: number
  percent: number
}

export default function DefaultersTab() {
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [classFilter, setClassFilter] = useState('all')

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-defaulters'],
    queryFn: async () => {
      const [
        { data: policy, error: pErr },
        { data: classes, error: cErr },
        { data: students, error: stErr },
        { data: tas, error: taErr },
        { data: sessions, error: seErr },
        { data: records, error: arErr },
      ] = await Promise.all([
        supabase.from('attendance_policy').select('threshold_percent').single(),
        supabase.from('classes').select('id, name, semester').order('name'),
        supabase.from('students').select('id, roll_no, class_id, batch_id, profiles(name)'),
        supabase.from('teaching_assignments').select('id, class_id, batch_id'),
        supabase.from('sessions').select('id, teaching_assignment_id').eq('status', 'submitted'),
        supabase.from('attendance_records').select('session_id, student_id, status'),
      ])

      const firstErr = pErr || cErr || stErr || taErr || seErr || arErr
      if (firstErr) throw firstErr

      const threshold = policy?.threshold_percent ?? 75
      const classMap = new Map((classes ?? []).map(c => [c.id, c]))
      const presentSet = new Set(
        (records ?? [])
          .filter(r => r.status === 'present')
          .map(r => `${r.session_id}:${r.student_id}`)
      )

      // Group submitted sessions by teaching_assignment_id
      const sessionsByTa = new Map<number, number[]>()
      for (const s of sessions ?? []) {
        const list = sessionsByTa.get(s.teaching_assignment_id) ?? []
        list.push(s.id)
        sessionsByTa.set(s.teaching_assignment_id, list)
      }

      const defaulters: DefaulterRow[] = []
      for (const stu of students ?? []) {
        if (!stu.class_id) continue
        const cls = classMap.get(stu.class_id)
        if (!cls) continue

        let held = 0
        let attended = 0
        for (const ta of tas ?? []) {
          if (ta.class_id !== stu.class_id) continue
          if (ta.batch_id !== null && ta.batch_id !== stu.batch_id) continue
          const sessIds = sessionsByTa.get(ta.id) ?? []
          for (const sid of sessIds) {
            held++
            if (presentSet.has(`${sid}:${stu.id}`)) attended++
          }
        }

        const percent = calcPercent(attended, held)
        if (percent !== null && percent < threshold) {
          defaulters.push({
            studentId: stu.id,
            name: extractSingleRelation(stu.profiles)?.name ?? 'Student',
            rollNo: stu.roll_no,
            classId: stu.class_id,
            className: cls.name,
            semester: cls.semester,
            attended,
            held,
            percent,
          })
        }
      }

      defaulters.sort((a, b) => a.percent - b.percent)
      return { threshold, classes: classes ?? [], defaulters }
    },
  })

  const notifyClassMutation = useMutation({
    mutationFn: async (classId: number) => {
      if (!profile) throw new Error('Not signed in.')
      const threshold = data?.threshold ?? 75
      const { error } = await supabase.from('announcements').insert({
        title: `Attendance Shortage Reminder (< ${threshold}%)`,
        body: `Students currently below ${threshold}% overall attendance are advised to attend all upcoming lectures and practicals to meet eligibility requirements.`,
        created_by: profile.id,
        class_id: classId,
        is_pinned: true,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Shortage notice sent to class!')
      queryClient.invalidateQueries({ queryKey: ['manage-announcements'] })
      queryClient.invalidateQueries({ queryKey: ['student-announcements'] })
    },
    onError: (err: any) => toast.error(err.message || 'Failed to send notice'),
  })

  const threshold = data?.threshold ?? 75
  const filtered = (data?.defaulters ?? []).filter(
    d => classFilter === 'all' || String(d.classId) === classFilter
  )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-gray-700 text-sm uppercase tracking-wide flex items-center gap-1.5">
            <AlertTriangle size={15} className="text-red-500 shrink-0" />
            <span>Defaulters (&lt; {threshold}%)</span>
          </h3>
          <p className="text-xs text-gray-500">
            Students currently below the minimum overall attendance threshold.
          </p>
        </div>

        {filtered.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              downloadCsvFile(
                `defaulters_below_${threshold}pct.csv`,
                ['Roll No', 'Name', 'Class', 'Semester', 'Attended', 'Held', 'Percentage'],
                filtered.map(d => [d.rollNo, d.name, d.className, d.semester, d.attended, d.held, `${d.percent}%`])
              )
            }}
          >
            <Download size={14} className="mr-1" />
            CSV
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter defaulters by class"
          value={classFilter}
          onChange={e => setClassFilter(e.target.value)}
          className="flex-1 min-w-[160px] min-h-[44px] rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="all">All Classes</option>
          {(data?.classes ?? []).map(c => (
            <option key={c.id} value={c.id}>
              {c.name} (Sem {c.semester})
            </option>
          ))}
        </select>

        {classFilter !== 'all' && filtered.length > 0 && (
          <Button
            size="sm"
            loading={notifyClassMutation.isPending}
            onClick={() => notifyClassMutation.mutate(Number(classFilter))}
          >
            <Megaphone size={14} className="mr-1" />
            Notify Class
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Spinner className="h-8 w-8" /></div>
      ) : isError ? (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-center space-y-2">
          <p className="text-xs text-red-700">{(error as any)?.message || 'Failed to compute defaulter list.'}</p>
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            <RefreshCw size={13} className="mr-1" /> Retry
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <p className="text-center text-gray-400 py-8 text-sm">
          No students are currently below {threshold}%.
        </p>
      ) : (
        <div className="space-y-2">
          {filtered.map(d => (
            <div
              key={d.studentId}
              className="bg-white rounded-xl border border-gray-200 px-4 py-3 flex items-center justify-between gap-3 shadow-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-gray-900 truncate">{d.name}</p>
                <p className="text-xs text-gray-500">
                  Roll {d.rollNo} · {d.className} (Sem {d.semester}) · {d.attended}/{d.held}
                </p>
              </div>
              <div className="shrink-0">
                <Badge variant="red">{d.percent}%</Badge>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
