import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import TopBar from '../../components/ui/TopBar'
import Card from '../../components/ui/Card'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Spinner from '../../components/ui/Spinner'
import toast from 'react-hot-toast'
import { ExternalLink, AlertCircle, RefreshCw, Shield, Lock } from 'lucide-react'

export default function AdminSettingsPage() {
  const queryClient = useQueryClient()
  const [thresholdDraft, setThresholdDraft] = useState<string | null>(null)
  const [correctionDraft, setCorrectionDraft] = useState<string | null>(null)

  const {
    data: policy,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['policy'],
    queryFn: async () => {
      const { data, error } = await supabase.from('attendance_policy').select('*').single()
      if (error) throw error
      return data
    },
  })

  const thresholdValue = thresholdDraft ?? (policy ? String(policy.threshold_percent) : '')
  const correctionValue = correctionDraft ?? (policy ? String(policy.correction_window_hrs) : '')

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!policy) {
        throw new Error('Attendance policy has not loaded yet.')
      }

      if (thresholdValue.trim() === '' || correctionValue.trim() === '') {
        throw new Error('Please enter both threshold and correction window values.')
      }

      const numThreshold = Number(thresholdValue)
      const numCorrection = Number(correctionValue)

      if (isNaN(numThreshold) || numThreshold < 1 || numThreshold > 100) {
        throw new Error('Minimum Attendance Threshold must be between 1% and 100%.')
      }

      if (isNaN(numCorrection) || numCorrection < 1 || numCorrection > 720) {
        throw new Error('Correction window must be between 1 and 720 hours (30 days).')
      }

      const { error } = await supabase
        .from('attendance_policy')
        .update({
          threshold_percent: Math.floor(numThreshold),
          correction_window_hrs: Math.floor(numCorrection),
        })
        .eq('id', policy.id)
      if (error) throw error
    },
    onSuccess: () => {
      setThresholdDraft(null)
      setCorrectionDraft(null)
      queryClient.invalidateQueries({ queryKey: ['policy'] })
      toast.success('Policy updated!')
    },
    onError: (err: any) => toast.error(err.message),
  })

  return (
    <div>
      <TopBar title="Settings" showBack />
      <div className="p-4 space-y-4">
        {isLoading ? (
          <div className="flex justify-center py-12"><Spinner className="h-8 w-8" /></div>
        ) : isError ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center space-y-2">
            <AlertCircle size={24} className="text-red-500 mx-auto" />
            <p className="font-semibold text-red-900 text-sm">Failed to load attendance policy</p>
            <p className="text-xs text-red-600">
              {(error as any)?.message || 'Unable to load settings right now. Please try again.'}
            </p>
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              <RefreshCw size={14} className="mr-1.5" />
              Retry
            </Button>
          </div>
        ) : (
          <Card>
            <h2 className="font-semibold text-gray-900 mb-4">Attendance Policy</h2>
            <div className="space-y-4">
              <Input
                label="Minimum Attendance Threshold (%)"
                type="number"
                min={1}
                max={100}
                value={thresholdValue}
                onChange={e => setThresholdDraft(e.target.value)}
              />
              <Input
                label="Correction Window (hours)"
                type="number"
                min={1}
                max={720}
                value={correctionValue}
                onChange={e => setCorrectionDraft(e.target.value)}
              />
              <Button
                className="w-full"
                onClick={() => updateMutation.mutate()}
                loading={updateMutation.isPending}
                disabled={!policy}
              >
                Save Changes
              </Button>
            </div>
          </Card>
        )}

        {/* Academic structure link */}
        <StructureSummary />

        {/* Data Protection & Privacy Governance (Locked during prototype) */}
        <Card className="opacity-70 bg-gray-50 border-gray-200">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <Shield className="text-gray-400 shrink-0" size={18} />
              <h2 className="font-semibold text-gray-600 text-sm truncate">Data Protection &amp; Privacy Governance</h2>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-200 text-gray-700 shrink-0">
              <Lock size={11} />
              Locked
            </span>
          </div>
          <p className="text-xs text-gray-500 mb-3 leading-relaxed">
            Privacy governance controls and the public policy page are disabled while the app is in prototype mode.
          </p>
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="inline-flex items-center justify-center gap-1.5 w-full min-h-[44px] px-3 rounded-xl border border-gray-200 bg-gray-100 text-xs font-medium text-gray-400 cursor-not-allowed"
          >
            <Lock size={13} />
            <span>Locked</span>
          </button>
        </Card>
      </div>
    </div>
  )
}

function StructureSummary() {
  const navigate = useNavigate()
  const { data, isError } = useQuery({
    queryKey: ['admin-structure-summary'],
    queryFn: async () => {
      const [
        { count: deptCount, error: dErr },
        { count: classCount, error: cErr },
        { count: subjectCount, error: sErr },
      ] = await Promise.all([
        supabase.from('departments').select('id', { count: 'exact', head: true }),
        supabase.from('classes').select('id', { count: 'exact', head: true }),
        supabase.from('subjects').select('id', { count: 'exact', head: true }),
      ])
      const firstErr = dErr || cErr || sErr
      if (firstErr) throw firstErr
      return { departments: deptCount ?? 0, classes: classCount ?? 0, subjects: subjectCount ?? 0 }
    },
  })

  return (
    <Card onClick={() => navigate('/admin/structure')} className="hover:shadow-md cursor-pointer transition-shadow">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold text-gray-900">Academic Structure Summary</h2>
        <span className="text-xs text-brand-600 font-medium hover:underline inline-flex items-center gap-1">
          Manage <ExternalLink size={12} />
        </span>
      </div>
      {isError ? (
        <p className="text-xs text-red-600 text-center py-2">Unable to load summary counts right now.</p>
      ) : (
        <div className="grid grid-cols-3 gap-4 text-center">
          <div>
            <p className="text-2xl font-bold text-brand-600">{data?.departments ?? '--'}</p>
            <p className="text-xs text-gray-500">Departments</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-brand-600">{data?.classes ?? '--'}</p>
            <p className="text-xs text-gray-500">Classes</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-brand-600">{data?.subjects ?? '--'}</p>
            <p className="text-xs text-gray-500">Subjects</p>
          </div>
        </div>
      )}
    </Card>
  )
}
