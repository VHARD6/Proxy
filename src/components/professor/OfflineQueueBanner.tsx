import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { flushOfflineDraftQueue, getQueuedDrafts } from '../../lib/offlineAttendanceQueue'
import { CloudOff, RefreshCw } from 'lucide-react'
import Button from '../ui/Button'
import toast from 'react-hot-toast'

interface Props {
  onSynced?: () => void
}

export default function OfflineQueueBanner({ onSynced }: Props) {
  const [count, setCount] = useState(() => getQueuedDrafts().length)
  const [syncing, setSyncing] = useState(false)
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )

  const syncNow = useCallback(async () => {
    if (syncing || getQueuedDrafts().length === 0) return
    setSyncing(true)
    try {
      const res = await flushOfflineDraftQueue(async item => {
        const { error } = await supabase.rpc('save_draft_session', {
          p_session_id: item.sessionId,
          p_teaching_assignment_id: item.teachingAssignmentId,
          p_date: item.date,
          p_session_type: item.sessionType,
          p_records: item.records,
        })
        return { error }
      })
      setCount(res.remaining)
      if (res.synced > 0) {
        toast.success(`Synced ${res.synced} offline draft${res.synced > 1 ? 's' : ''}!`)
        onSynced?.()
      }
      if (res.failed > 0) {
        toast.error(`${res.failed} offline draft${res.failed > 1 ? 's' : ''} still pending sync.`)
      }
    } finally {
      setSyncing(false)
    }
  }, [onSynced, syncing])

  useEffect(() => {
    const refresh = () => setCount(getQueuedDrafts().length)
    const handleOnline = () => {
      setIsOnline(true)
      refresh()
      syncNow()
    }
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('proxy-offline-queue-updated', refresh)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('proxy-offline-queue-updated', refresh)
    }
  }, [syncNow])

  if (isOnline && count === 0) return null

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 flex items-center justify-between gap-2 shadow-sm">
      <div className="flex items-center gap-2 min-w-0">
        <CloudOff size={18} className="text-amber-600 shrink-0" />
        <p className="text-xs text-amber-900 font-medium">
          {!isOnline
            ? `Offline mode — drafts saved locally${count > 0 ? ` (${count} queued)` : ''}.`
            : `${count} offline draft${count > 1 ? 's' : ''} waiting to sync.`}
        </p>
      </div>
      {count > 0 && isOnline && (
        <Button size="sm" variant="outline" loading={syncing} onClick={syncNow} className="shrink-0">
          <RefreshCw size={13} className="mr-1" />
          Sync
        </Button>
      )}
    </div>
  )
}
