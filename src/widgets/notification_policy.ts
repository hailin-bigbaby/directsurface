import type { NotificationStoreEntry } from './notification_store'

const MAX_WAITING_ACTIONS = 20

function priority(entry: NotificationStoreEntry): number {
  if (entry.state === 'closing') return -1
  if (entry.pendingAction) return 4
  if (entry.action) return 3
  if (entry.type === 'error') return 2
  return entry.type === 'warning' ? 1 : 0
}

/** Stable sorting preserves the latest activity first within each priority. */
export function planNotifications(newest: readonly NotificationStoreEntry[], capacity: number,
  reserve: (entry: NotificationStoreEntry) => boolean) {
  const visible = new Set<NotificationStoreEntry>()
  const waiting = new Set<NotificationStoreEntry>()
  let slots = MAX_WAITING_ACTIONS
  for (const entry of [...newest].sort((a, b) => priority(b) - priority(a))) {
    if (visible.size < capacity && reserve(entry)) {
      visible.add(entry)
    } else if (entry.state !== 'closing' && entry.pendingAction) {
      waiting.add(entry)
    } else if (entry.state !== 'closing' && entry.action && slots > 0) {
      waiting.add(entry)
      slots--
    }
  }
  return { visible, waiting }
}
