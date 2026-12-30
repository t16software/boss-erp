/**
 * Bell notifications without reloading the page. While the app is open it asks the server every
 * 15 seconds — and as soon as the tab is shown again — for In-App notifications newer than the newest
 * it has (a new website lead, a chatbot hand-off, a billing alert), hands them to `onArrive` (toasts,
 * the bell) and tells open pages through NOTIFICATIONS_ARRIVED so they can re-read their data.
 *
 * Unread = In-App notifications newer than the newest one this user has seen in the Notification
 * Centre, remembered in this browser.
 */
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useLatest } from './useLatest'
import type { Notification } from '../types'

/** window event, detail: the new notifications (newest first) */
export const NOTIFICATIONS_ARRIVED = 'boss:notifications-arrived'
export const FEED_EVERY_MS = 15_000

const newest = (list: Notification[]) => list.reduce((m, n) => Math.max(m, n.id), 0)

export function useNotificationFeed({ enabled, notifications, onArrive }: {
  enabled: boolean
  notifications: Notification[]
  onArrive: (fresh: Notification[]) => void
}) {
  const after = useRef(0)
  after.current = Math.max(after.current, newest(notifications))
  const onArriveRef = useLatest(onArrive)

  useEffect(() => {
    if (!enabled) return
    let busy = false
    const poll = async () => {
      if (busy || document.visibilityState !== 'visible') return
      busy = true
      try {
        const fresh = (await api.get<Notification[]>(`/notifications/feed?after=${after.current}`)).filter(n => n.id > after.current)
        if (!fresh.length) return
        after.current = newest(fresh)
        onArriveRef.current(fresh)
        window.dispatchEvent(new CustomEvent<Notification[]>(NOTIFICATIONS_ARRIVED, { detail: fresh }))
      } catch { /* offline for a moment — the next check catches up */ }
      finally { busy = false }
    }
    const timer = window.setInterval(() => void poll(), FEED_EVERY_MS)
    const onShow = () => void poll()
    document.addEventListener('visibilitychange', onShow)
    window.addEventListener('focus', onShow)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onShow)
      window.removeEventListener('focus', onShow)
    }
  }, [enabled, onArriveRef])
}

const readSeen = (key: string): number | null => {
  try { const v = localStorage.getItem(key); return v === null ? null : Number(v) || 0 } catch { return null }
}

/** Unread In-App notifications for the bell. `viewing`: the Notification Centre is open (marks all seen). */
export function useUnreadNotifications(notifications: Notification[], { userKey, ready, viewing }: { userKey: string; ready: boolean; viewing: boolean }) {
  const key = `boss.notif.seen.${userKey}`
  const [state, setState] = useState(() => ({ key, seen: readSeen(key) }))
  const seen = state.key === key ? state.seen : readSeen(key)
  const top = newest(notifications)
  // First time in this browser: what is already there counts as seen, so the bell starts quiet.
  // Adjusted while rendering (no effect round-trip); the browser copy is written below.
  if (ready && (seen === null || (viewing && top > seen))) setState({ key, seen: top })
  useEffect(() => {
    if (state.seen === null) return
    try { localStorage.setItem(state.key, String(state.seen)) } catch { /* private mode: unread resets on reload */ }
  }, [state])
  if (!ready || seen === null) return 0
  return notifications.filter(n => n.channel === 'In-App' && n.id > seen).length
}
