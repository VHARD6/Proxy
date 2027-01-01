import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { formatDate } from '../../lib/utils'
import { canUseBrowserNotifications, requestNotificationPermission } from '../../lib/notifications'
import { Megaphone, Pin, Bell, ChevronDown, ChevronUp } from 'lucide-react'
import toast from 'react-hot-toast'

export default function AnnouncementsCard() {
  const [expanded, setExpanded] = useState(false)
  const [notifEnabled, setNotifEnabled] = useState(
    () => canUseBrowserNotifications() && Notification.permission === 'granted'
  )

  const { data: announcements = [], isLoading } = useQuery({
    queryKey: ['student-announcements'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('announcements')
        .select('id, title, body, is_pinned, created_at')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(10)
      if (error) throw error
      return data ?? []
    },
  })

  if (isLoading || announcements.length === 0) return null

  const visible = expanded ? announcements : announcements.slice(0, 2)

  const handleEnableAlerts = async () => {
    const result = await requestNotificationPermission()
    if (result === 'granted') {
      setNotifEnabled(true)
      toast.success('Browser alerts enabled!')
    } else if (result === 'denied') {
      toast.error('Notifications are blocked in browser settings.')
    } else {
      toast('Notifications are not supported on this device.')
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
          <Megaphone size={16} className="text-accent-dark text-amber-600 shrink-0" />
          <span>Announcements ({announcements.length})</span>
        </h2>
        {canUseBrowserNotifications() && !notifEnabled && (
          <button
            type="button"
            onClick={handleEnableAlerts}
            className="text-xs font-medium text-brand-600 hover:text-brand-800 inline-flex items-center gap-1 shrink-0 min-h-[36px] px-2 rounded-lg hover:bg-brand-50 transition-colors"
          >
            <Bell size={13} />
            <span>Alerts</span>
          </button>
        )}
      </div>

      <div className="space-y-2">
        {visible.map(item => (
          <div
            key={item.id}
            className={`rounded-xl border p-3 space-y-1 ${
              item.is_pinned ? 'border-amber-200 bg-amber-50/50' : 'border-gray-100 bg-gray-50/60'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
                {item.is_pinned && <Pin size={13} className="text-amber-600 shrink-0" />}
                <span>{item.title}</span>
              </p>
              <span className="text-xs text-gray-400 shrink-0 whitespace-nowrap">
                {formatDate(item.created_at.slice(0, 10))}
              </span>
            </div>
            <p className="text-xs text-gray-600 leading-relaxed whitespace-pre-wrap">{item.body}</p>
          </div>
        ))}
      </div>

      {announcements.length > 2 && (
        <button
          type="button"
          onClick={() => setExpanded(prev => !prev)}
          className="w-full min-h-[40px] flex items-center justify-center gap-1 text-xs font-semibold text-brand-600 hover:bg-brand-50 rounded-xl transition-colors"
        >
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          <span>{expanded ? 'Show fewer' : `View all ${announcements.length} announcements`}</span>
        </button>
      )}
    </div>
  )
}
