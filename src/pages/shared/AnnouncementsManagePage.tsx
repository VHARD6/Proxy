import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { formatDate } from '../../lib/utils'
import TopBar from '../../components/ui/TopBar'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Select from '../../components/ui/Select'
import Spinner from '../../components/ui/Spinner'
import { Megaphone, Pin, Trash2, AlertCircle, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'

export default function AnnouncementsManagePage() {
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [classId, setClassId] = useState('')
  const [isPinned, setIsPinned] = useState(false)

  const { data: departments = [] } = useQuery({
    queryKey: ['departments-list'],
    queryFn: async () => {
      const { data, error } = await supabase.from('departments').select('id, name').order('name')
      if (error) throw error
      return data ?? []
    },
  })

  const { data: classes = [] } = useQuery({
    queryKey: ['classes-list'],
    queryFn: async () => {
      const { data, error } = await supabase.from('classes').select('id, name, semester, department_id').order('name')
      if (error) throw error
      return data ?? []
    },
  })

  const {
    data: announcements = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['manage-announcements'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('announcements')
        .select('id, title, body, created_by, department_id, class_id, is_pinned, created_at')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
  })

  const createMutation = useMutation({
    mutationFn: async () => {
      const t = title.trim()
      const b = body.trim()
      if (t.length < 2) throw new Error('Title must be at least 2 characters.')
      if (b.length < 2) throw new Error('Message body must be at least 2 characters.')
      if (!profile) throw new Error('Not signed in.')

      const { error } = await supabase.from('announcements').insert({
        title: t,
        body: b,
        created_by: profile.id,
        department_id: departmentId ? Number(departmentId) : null,
        class_id: classId ? Number(classId) : null,
        is_pinned: isPinned,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Announcement published!')
      setTitle('')
      setBody('')
      setDepartmentId('')
      setClassId('')
      setIsPinned(false)
      queryClient.invalidateQueries({ queryKey: ['manage-announcements'] })
      queryClient.invalidateQueries({ queryKey: ['student-announcements'] })
    },
    onError: (err: any) => toast.error(err.message || 'Failed to publish announcement'),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from('announcements').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Announcement removed')
      queryClient.invalidateQueries({ queryKey: ['manage-announcements'] })
      queryClient.invalidateQueries({ queryKey: ['student-announcements'] })
    },
    onError: (err: any) => toast.error(err.message || 'Failed to remove announcement'),
  })

  const filteredClasses = departmentId
    ? classes.filter(c => String(c.department_id) === departmentId)
    : classes

  const deptMap = new Map(departments.map(d => [d.id, d.name]))
  const classMap = new Map(classes.map(c => [c.id, `${c.name} (Sem ${c.semester})`]))

  return (
    <div>
      <TopBar title="Announcements" showBack />
      <div className="p-4 space-y-4 max-w-2xl mx-auto">
        <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-sm space-y-3">
          <h2 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
            <Megaphone size={16} className="text-brand-600" />
            <span>Post Announcement</span>
          </h2>
          <Input
            label="Title"
            placeholder="e.g. Lab shifted to Room 302"
            value={title}
            maxLength={140}
            onChange={e => setTitle(e.target.value)}
          />
          <label className="block space-y-1">
            <span className="block text-sm font-medium text-gray-700">Message</span>
            <textarea
              rows={3}
              maxLength={2000}
              placeholder="Write details for students..."
              value={body}
              onChange={e => setBody(e.target.value)}
              className="w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Target Department (Optional)"
              placeholder="All Departments"
              value={departmentId}
              onChange={e => {
                setDepartmentId(e.target.value)
                setClassId('')
              }}
              options={departments.map(d => ({ value: d.id, label: d.name }))}
            />
            <Select
              label="Target Class (Optional)"
              placeholder="All Classes"
              value={classId}
              onChange={e => setClassId(e.target.value)}
              options={filteredClasses.map(c => ({ value: c.id, label: `${c.name} (Sem ${c.semester})` }))}
            />
          </div>

          <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={isPinned}
              onChange={e => setIsPinned(e.target.checked)}
              className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
            />
            <span>Pin to top of student home</span>
          </label>

          <Button
            className="w-full"
            loading={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            Publish Announcement
          </Button>
        </div>

        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
            Published ({announcements.length})
          </h3>
          {isLoading ? (
            <div className="flex justify-center py-8"><Spinner className="h-8 w-8" /></div>
          ) : isError ? (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center space-y-2">
              <AlertCircle size={22} className="text-red-500 mx-auto" />
              <p className="text-xs text-red-700">{(error as any)?.message || 'Failed to load announcements.'}</p>
              <Button size="sm" variant="outline" onClick={() => refetch()}>
                <RefreshCw size={13} className="mr-1" /> Retry
              </Button>
            </div>
          ) : announcements.length === 0 ? (
            <p className="text-center text-sm text-gray-400 py-8">No announcements posted yet.</p>
          ) : (
            announcements.map(a => {
              const canDelete = profile?.role === 'admin' || a.created_by === profile?.id
              const audience = a.class_id
                ? classMap.get(a.class_id) ?? 'Specific Class'
                : a.department_id
                ? deptMap.get(a.department_id) ?? 'Specific Dept'
                : 'All Students'
              return (
                <div key={a.id} className="bg-white rounded-2xl border border-gray-200 p-4 shadow-sm space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
                        {a.is_pinned && <Pin size={13} className="text-amber-600 shrink-0" />}
                        <span className="truncate">{a.title}</span>
                      </p>
                      <p className="text-xs text-gray-500">
                        {audience} · {formatDate(a.created_at.slice(0, 10))}
                      </p>
                    </div>
                    {canDelete && (
                      <button
                        type="button"
                        aria-label="Delete announcement"
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-gray-400 hover:text-red-600 shrink-0"
                        onClick={() => {
                          if (window.confirm('Delete this announcement?')) {
                            deleteMutation.mutate(a.id)
                          }
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-gray-700 leading-relaxed whitespace-pre-wrap">{a.body}</p>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
