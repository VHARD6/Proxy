import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { showLocalNotification } from '../lib/notifications'
import type { Role } from '../types'
import toast from 'react-hot-toast'

/**
 * Subscribes to Supabase Realtime events for announcements and correction requests
 * so students and faculty receive instant in-app toasts & browser notifications
 * without requiring external FCM credentials during prototype.
 */
export function useRealtimeNotifications(role: Role, userId: string | undefined) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!userId) return

    const channel = supabase
      .channel(`proxy-realtime-${role}-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'announcements' },
        payload => {
          queryClient.invalidateQueries({ queryKey: ['student-announcements'] })
          queryClient.invalidateQueries({ queryKey: ['manage-announcements'] })
          if (role === 'student') {
            const title = (payload.new as any)?.title || 'New announcement'
            toast(`📢 ${title}`)
            showLocalNotification('Proxy Announcement', title)
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance_correction_requests' },
        payload => {
          queryClient.invalidateQueries({ queryKey: ['professor-correction-requests'] })
          queryClient.invalidateQueries({ queryKey: ['professor-pending-requests-count'] })
          queryClient.invalidateQueries({ queryKey: ['my-correction-requests'] })
          if (role === 'professor' && payload.eventType === 'INSERT') {
            toast('New attendance correction request received')
            showLocalNotification('Proxy Correction Request', 'A student flagged an attendance entry for review.')
          }
          if (role === 'student' && payload.eventType === 'UPDATE') {
            const status = (payload.new as any)?.status
            if (status === 'approved' || status === 'rejected') {
              const msg = `Your correction request was ${status}.`
              toast(status === 'approved' ? `✅ ${msg}` : `❌ ${msg}`)
              showLocalNotification('Proxy Attendance Update', msg)
              queryClient.invalidateQueries({ queryKey: ['student-attendance'] })
              queryClient.invalidateQueries({ queryKey: ['subject-records'] })
            }
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [role, userId, queryClient])
}
