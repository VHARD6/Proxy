import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { extractSingleRelation } from '../../lib/adminUtils'
import { formatDate } from '../../lib/utils'
import TopBar from '../../components/ui/TopBar'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Spinner from '../../components/ui/Spinner'
import { AlertCircle, CheckCircle2, XCircle, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'

export default function ProfessorRequestsPage() {
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<'pending' | 'all'>('pending')
  const [notes, setNotes] = useState<Record<number, string>>({})

  const {
    data: requests = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['professor-correction-requests', filter],
    queryFn: async () => {
      let query = supabase
        .from('attendance_correction_requests')
        .select(`
          id,
          status,
          reason,
          review_note,
          requested_status,
          created_at,
          reviewed_at,
          students(roll_no, profiles(name)),
          sessions(
            date,
            session_type,
            teaching_assignments(subjects(name, code), classes(name), batches(name))
          )
        `)
        .order('created_at', { ascending: false })

      if (filter === 'pending') {
        query = query.eq('status', 'pending')
      }

      const { data, error } = await query
      if (error) throw error
      return data ?? []
    },
  })

  const resolveMutation = useMutation({
    mutationFn: async ({
      requestId,
      approve,
      reviewNote,
    }: {
      requestId: number
      approve: boolean
      reviewNote?: string
    }) => {
      const { error } = await supabase.rpc('resolve_attendance_correction', {
        p_request_id: requestId,
        p_approve: approve,
        p_review_note: reviewNote?.trim() || null,
      })
      if (error) throw error
    },
    onSuccess: (_data, vars) => {
      toast.success(vars.approve ? 'Approved & attendance updated!' : 'Request rejected')
      queryClient.invalidateQueries({ queryKey: ['professor-correction-requests'] })
      queryClient.invalidateQueries({ queryKey: ['report-detail'] })
      queryClient.invalidateQueries({ queryKey: ['subject-records'] })
      queryClient.invalidateQueries({ queryKey: ['student-attendance'] })
    },
    onError: (err: any) => toast.error(err.message || 'Failed to update request'),
  })

  return (
    <div>
      <TopBar title="Correction Requests" showBack />
      <div className="p-4 space-y-4 max-w-2xl mx-auto">
        <div className="flex bg-gray-200/80 p-1 rounded-xl max-w-xs">
          <button
            type="button"
            onClick={() => setFilter('pending')}
            className={`flex-1 min-h-[44px] rounded-lg text-xs font-bold transition-colors ${
              filter === 'pending' ? 'bg-white text-brand-600 shadow-sm' : 'text-gray-600'
            }`}
          >
            Pending
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`flex-1 min-h-[44px] rounded-lg text-xs font-bold transition-colors ${
              filter === 'all' ? 'bg-white text-brand-600 shadow-sm' : 'text-gray-600'
            }`}
          >
            All History
          </button>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12"><Spinner className="h-8 w-8" /></div>
        ) : isError ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center space-y-2">
            <AlertCircle size={24} className="text-red-500 mx-auto" />
            <p className="text-sm font-semibold text-red-900">Failed to load correction requests</p>
            <p className="text-xs text-red-600">{(error as any)?.message || 'Please try again.'}</p>
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              <RefreshCw size={14} className="mr-1.5" /> Retry
            </Button>
          </div>
        ) : requests.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center">
            <p className="text-sm font-medium text-gray-700">
              {filter === 'pending' ? 'No pending correction requests' : 'No correction requests yet'}
            </p>
            <p className="text-xs text-gray-400 mt-1">
              Student-flagged attendance entries will appear here for review.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {requests.map(req => {
              const student = extractSingleRelation(req.students as any)
              const studentProfile = extractSingleRelation(student?.profiles)
              const session = extractSingleRelation(req.sessions as any)
              const ta = extractSingleRelation(session?.teaching_assignments)
              const subject = extractSingleRelation(ta?.subjects)
              const cls = extractSingleRelation(ta?.classes)
              const batch = extractSingleRelation(ta?.batches)
              const isPending = req.status === 'pending'
              const badgeVariant =
                req.status === 'approved' ? 'green' : req.status === 'rejected' ? 'red' : 'yellow'

              return (
                <div
                  key={req.id}
                  className="bg-white rounded-2xl border border-gray-200 p-4 shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-900 truncate">
                        {studentProfile?.name ?? 'Student'}{' '}
                        <span className="text-xs font-mono text-gray-500">({student?.roll_no ?? '--'})</span>
                      </p>
                      <p className="text-xs text-gray-600 mt-0.5">
                        {subject?.name ?? 'Subject'} · {cls?.name}{batch ? ` (${batch.name})` : ''}
                      </p>
                      <p className="text-xs text-gray-400">
                        {session?.date ? formatDate(session.date) : '--'} · <span className="capitalize">{session?.session_type}</span>
                      </p>
                    </div>
                    <div className="shrink-0">
                      <Badge variant={badgeVariant}>
                        {req.status.charAt(0).toUpperCase() + req.status.slice(1)}
                      </Badge>
                    </div>
                  </div>

                  <div className="bg-gray-50 border border-gray-100 rounded-xl p-2.5 text-xs text-gray-700">
                    <span className="font-semibold text-gray-900">Student reason: </span>
                    {req.reason}
                  </div>

                  {req.review_note && (
                    <p className="text-xs text-gray-500">
                      <span className="font-semibold">Review note:</span> {req.review_note}
                    </p>
                  )}

                  {isPending && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        placeholder="Optional review note..."
                        value={notes[req.id] ?? ''}
                        onChange={e => setNotes(prev => ({ ...prev, [req.id]: e.target.value }))}
                        className="w-full min-h-[44px] rounded-xl border border-gray-200 px-3 text-sm bg-gray-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <Button
                          size="sm"
                          loading={resolveMutation.isPending}
                          onClick={() =>
                            resolveMutation.mutate({
                              requestId: req.id,
                              approve: true,
                              reviewNote: notes[req.id],
                            })
                          }
                        >
                          <CheckCircle2 size={14} className="mr-1.5" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={resolveMutation.isPending}
                          onClick={() =>
                            resolveMutation.mutate({
                              requestId: req.id,
                              approve: false,
                              reviewNote: notes[req.id],
                            })
                          }
                        >
                          <XCircle size={14} className="mr-1.5" />
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
