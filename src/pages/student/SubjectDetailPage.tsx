import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import TopBar from '../../components/ui/TopBar'
import Badge from '../../components/ui/Badge'
import Spinner from '../../components/ui/Spinner'
import Button from '../../components/ui/Button'
import { calcPercent, calcSkippable, calcNeeded, calcAttendanceStreak } from '../../lib/attendance'
import { formatDate } from '../../lib/utils'
import { AlertCircle, RefreshCw, Flame, Flag, X } from 'lucide-react'
import WhatIfSimulatorCard from '../../components/student/WhatIfSimulatorCard'
import toast from 'react-hot-toast'

const DEFAULT_THRESHOLD = 75

export default function SubjectDetailPage() {
  const { subjectId } = useParams<{ subjectId: string }>()
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [flagSessionId, setFlagSessionId] = useState<number | null>(null)
  const [flagReason, setFlagReason] = useState('')

  // Fetch subject info
  const {
    data: subject,
    isError: isSubjectError,
    error: subjectError,
    refetch: refetchSubject,
  } = useQuery({
    queryKey: ['subject', subjectId],
    enabled: !!subjectId,
    queryFn: async () => {
      const { data, error } = await supabase.from('subjects').select('*').eq('id', subjectId!).single()
      if (error) throw error
      return data
    },
  })

  // Fetch the student row
  const {
    data: student,
    isLoading: isStudentLoading,
    isError: isStudentError,
    error: studentError,
    refetch: refetchStudent,
  } = useQuery({
    queryKey: ['my-student', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data, error } = await supabase.from('students').select('*').eq('user_id', profile!.id).maybeSingle()
      if (error) throw error
      return data
    },
  })

  // Fetch attendance policy
  const {
    data: policy,
    isError: isPolicyError,
    error: policyError,
    refetch: refetchPolicy,
  } = useQuery({
    queryKey: ['policy'],
    queryFn: async () => {
      const { data, error } = await supabase.from('attendance_policy').select('*').single()
      if (error) throw error
      return data
    },
  })

  const threshold = policy?.threshold_percent ?? DEFAULT_THRESHOLD

  // Fetch per-session attendance records for this student + subject
  const {
    data: records,
    isLoading: isRecordsLoading,
    isError: isRecordsError,
    error: recordsError,
    refetch: refetchRecords,
  } = useQuery({
    queryKey: ['subject-records', subjectId, student?.id],
    enabled: !!student && !!student.class_id && !!subjectId,
    queryFn: async () => {
      if (!student?.class_id || !subjectId) return []

      // Find teaching assignments for this subject + student's class
      const { data: assignments, error: aErr } = await supabase
        .from('teaching_assignments')
        .select('id, batch_id')
        .eq('subject_id', subjectId)
        .eq('class_id', student.class_id)

      if (aErr) throw aErr
      if (!assignments || assignments.length === 0) return []

      // Filter for general class assignments (batch_id is null) or matching student's batch
      const relevantAssignments = assignments.filter(
        a => a.batch_id === null || a.batch_id === student.batch_id
      )
      const assignmentIds = relevantAssignments.map(a => a.id)
      if (assignmentIds.length === 0) return []

      // Fetch submitted sessions for this student's assignments
      const { data: sessions, error: sErr } = await supabase
        .from('sessions')
        .select('id, date, session_type, status')
        .in('teaching_assignment_id', assignmentIds)
        .eq('status', 'submitted')
        .order('date', { ascending: false })

      if (sErr) throw sErr
      if (!sessions || sessions.length === 0) return []

      // Fetch attendance records for these sessions
      const sessionIds = sessions.map(s => s.id)
      const { data: attendanceRows, error: arErr } = await supabase
        .from('attendance_records')
        .select('session_id, status')
        .eq('student_id', student.id)
        .in('session_id', sessionIds)

      if (arErr) throw arErr

      // Merge: annotate each session with the student's attendance status
      const recordMap = new Map(attendanceRows?.map(r => [r.session_id, r.status]) ?? [])
      return sessions.map(s => ({
        ...s,
        attendance: recordMap.get(s.id) ?? 'absent',
      }))
    },
  })

  // Fetch student's correction requests for this subject's sessions
  const sessionIdsKey = (records ?? []).map(r => r.id)
  const { data: myRequests = [] } = useQuery({
    queryKey: ['my-correction-requests', student?.id, sessionIdsKey],
    enabled: !!student?.id && sessionIdsKey.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('attendance_correction_requests')
        .select('id, session_id, status, reason, review_note, created_at')
        .eq('student_id', student!.id)
        .in('session_id', sessionIdsKey)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
  })

  const latestRequestBySession = new Map<number, (typeof myRequests)[number]>()
  for (const r of myRequests) {
    if (!latestRequestBySession.has(r.session_id)) {
      latestRequestBySession.set(r.session_id, r)
    }
  }

  const requestCorrectionMutation = useMutation({
    mutationFn: async () => {
      if (!flagSessionId) throw new Error('No session selected.')
      const clean = flagReason.trim()
      if (clean.length < 3) throw new Error('Please explain briefly why this entry is incorrect.')
      const { error } = await supabase.rpc('request_attendance_correction', {
        p_session_id: flagSessionId,
        p_reason: clean,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Correction request sent to your faculty!')
      setFlagSessionId(null)
      setFlagReason('')
      queryClient.invalidateQueries({ queryKey: ['my-correction-requests'] })
    },
    onError: (err: any) => toast.error(err.message || 'Could not submit request.'),
  })

  const hasError = isSubjectError || isStudentError || isPolicyError || isRecordsError
  const errorMessage =
    (subjectError as any)?.message ||
    (studentError as any)?.message ||
    (policyError as any)?.message ||
    (recordsError as any)?.message

  const held = records?.length ?? 0
  const attended = records?.filter(r => r.attendance === 'present').length ?? 0
  const percent = calcPercent(attended, held)
  const skippable = calcSkippable(attended, held, threshold)
  const needed = calcNeeded(attended, held, threshold)
  const isSafe = percent !== null && percent >= threshold
  const streak = calcAttendanceStreak((records ?? []).map(r => r.attendance))
  const clampedThreshold = Math.min(Math.max(threshold, 0), 100)

  return (
    <div>
      <TopBar title={subject?.name ?? 'Subject'} showBack />
      <div className="p-4 space-y-4">
        {/* Error State Banner */}
        {hasError && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center space-y-2">
            <AlertCircle size={24} className="text-red-500 mx-auto" />
            <p className="font-semibold text-red-900 text-sm">Failed to load subject attendance</p>
            <p className="text-xs text-red-600">
              {errorMessage || 'Unable to load attendance right now. Please try again.'}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                refetchSubject()
                refetchStudent()
                refetchPolicy()
                refetchRecords()
              }}
            >
              <RefreshCw size={14} className="mr-1.5" />
              Retry
            </Button>
          </div>
        )}

        {/* Not enrolled in class division banner */}
        {!hasError && !isStudentLoading && !student?.class_id && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-center">
            <p className="font-semibold text-amber-900 text-sm">Enrollment Pending</p>
            <p className="text-xs text-amber-700 mt-1">
              You are not assigned to a class division yet. Attendance tracking will appear once your class assignment is complete.
            </p>
          </div>
        )}

        {/* Summary card */}
        {!hasError && (
          <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2 mb-1">
              {subject ? (
                <p className="text-xs text-gray-500">{subject.code} · {subject.type}</p>
              ) : (
                <span />
              )}
              {held > 0 && (
                <div className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-100 shrink-0">
                  <Flame size={12} className={streak.currentStreak > 0 ? 'text-orange-500' : 'text-gray-400'} />
                  <span>
                    {streak.currentStreak > 0
                      ? `${streak.currentStreak}-class streak`
                      : `Best: ${streak.longestStreak}`}
                  </span>
                </div>
              )}
            </div>
            <div className="flex items-end gap-2 mb-3">
              <span className="text-4xl font-black text-gray-900">
                {percent !== null ? `${percent}%` : '--'}
              </span>
              <span className="text-sm text-gray-500 mb-1">{attended}/{held} classes</span>
            </div>

            {/* Progress bar */}
            <div
              className="h-3 rounded-full bg-gray-100 overflow-hidden relative mb-1"
              role="progressbar"
              aria-valuenow={percent ?? 0}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={subject?.name ? `${subject.name} attendance` : 'Subject attendance'}
            >
              <div
                className={`h-full rounded-full transition-[width] ${held === 0 ? 'bg-gray-300' : isSafe ? 'bg-green-500' : 'bg-red-500'}`}
                style={{ width: `${Math.min(percent ?? 0, 100)}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-gray-700/60"
                style={{ left: `${clampedThreshold}%` }}
                aria-hidden="true"
              />
            </div>
            <p className="text-xs text-gray-400">Threshold: {threshold}%</p>

            {/* Actionable insight */}
            <div className="mt-4 pt-4 border-t border-gray-100">
              {isStudentLoading || isRecordsLoading ? (
                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <Spinner className="h-4 w-4" />
                  <span>Calculating attendance metrics...</span>
                </div>
              ) : !student?.class_id ? (
                <p className="text-sm text-gray-500">
                  Attendance metrics will appear once your class assignment is complete.
                </p>
              ) : held === 0 ? (
                <p className="text-sm text-gray-500">
                  ℹ No classes have been submitted yet. Attendance metrics will calculate after your first lecture.
                </p>
              ) : isSafe ? (
                <p className="text-sm text-green-700">
                  {skippable === 0
                    ? `✅ You're right on the ${threshold}% threshold — don't miss the next class.`
                    : <>✅ You can skip <strong>{skippable}</strong> more class{skippable !== 1 ? 'es' : ''} and stay at or above {threshold}%.</>}
                </p>
              ) : !Number.isFinite(needed) ? (
                <p className="text-sm text-red-700">
                  ⚠ Reaching {threshold}% is no longer possible after missing a class.
                </p>
              ) : (
                <p className="text-sm text-red-700">
                  ⚠ You need to attend <strong>{needed}</strong> more consecutive class{needed !== 1 ? 'es' : ''} to reach {threshold}%.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Interactive What-If Simulator */}
        {!hasError && student?.class_id && (
          <WhatIfSimulatorCard
            key={subjectId}
            attended={attended}
            held={held}
            currentPercent={percent}
            threshold={threshold}
          />
        )}

        {/* Session log */}
        {!hasError && (isStudentLoading || !!student?.class_id) && (
          <div>
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Session History</h2>
            {isStudentLoading || isRecordsLoading ? (
              <div className="flex justify-center py-8">
                <Spinner className="h-8 w-8" />
              </div>
            ) : !records || records.length === 0 ? (
              <p className="text-center text-gray-400 py-8">No sessions recorded yet</p>
            ) : (
              <div className="space-y-2">
                {records.map(record => {
                  const req = latestRequestBySession.get(record.id)
                  return (
                    <div key={record.id} className="bg-white rounded-xl border border-gray-100 px-4 py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900">{formatDate(record.date)}</p>
                          <p className="text-xs text-gray-500 capitalize">{record.session_type}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Badge variant={record.attendance === 'present' ? 'green' : 'red'}>
                            {record.attendance === 'present' ? 'Present' : 'Absent'}
                          </Badge>
                          {record.attendance === 'absent' && req?.status !== 'pending' && (
                            <button
                              type="button"
                              onClick={() => {
                                setFlagSessionId(record.id)
                                setFlagReason('')
                              }}
                              aria-label="Flag incorrect attendance"
                              className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                            >
                              <Flag size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                      {req && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs pt-1 border-t border-gray-50">
                          <Badge
                            variant={
                              req.status === 'approved' ? 'green' : req.status === 'rejected' ? 'red' : 'yellow'
                            }
                          >
                            Request {req.status}
                          </Badge>
                          {req.review_note && (
                            <span className="text-gray-500">{req.review_note}</span>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Correction Request Modal */}
      {flagSessionId !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={e => {
            if (e.target === e.currentTarget) setFlagSessionId(null)
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-gray-900 text-base">Request Correction</h3>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setFlagSessionId(null)}
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-gray-400 hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-gray-500">
              Let your faculty know why this Absent entry should be marked Present. Approved updates are permanently recorded in the audit log.
            </p>
            <textarea
              rows={3}
              maxLength={500}
              placeholder="e.g. I was present in the front row during roll call..."
              value={flagReason}
              onChange={e => setFlagReason(e.target.value)}
              className="w-full rounded-xl border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setFlagSessionId(null)}>
                Cancel
              </Button>
              <Button
                className="flex-1"
                loading={requestCorrectionMutation.isPending}
                onClick={() => requestCorrectionMutation.mutate()}
              >
                Submit
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
