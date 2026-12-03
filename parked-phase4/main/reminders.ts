/**
 * Daily goal reminder: at the time the student sets (default 18:00, on), a Windows notification says how
 * many minutes are left to today's goal (default 90 min). Nothing is shown once the goal is met. With the
 * tray on, this works while the window is closed.
 */
import { Notification } from 'electron'
import * as db from './db'
import { localDay } from './util'

export function todayMinutes(): number {
  return db.getStats().days.find((d) => d.day === localDay())?.minutes ?? 0
}

export function initReminders(open: () => void): void {
  const tick = (): void => {
    const s = db.getSettings()
    if ((s.reminderOn ?? 'on') === 'off') return
    const [h, m] = (s.reminderTime || '18:00').split(':').map(Number)
    const now = new Date()
    const today = localDay(now)
    if (s.reminderLastDay === today) return
    if (now.getHours() * 60 + now.getMinutes() < h * 60 + (m || 0)) return
    db.setSetting('reminderLastDay', today)
    const goal = Number(s.dailyGoal ?? 90) || 90
    const done = todayMinutes()
    if (done >= goal || !Notification.isSupported()) return
    const n = new Notification({
      title: done ? `Study: ${goal - done} min left today` : 'Study: time for today’s session',
      body: done ? `You've done ${done} of your ${goal} minutes. A short session keeps the streak going.` : `Your goal is ${goal} minutes a day. Even 20 minutes counts.`
    })
    n.on('click', open)
    n.show()
  }
  setTimeout(tick, 20_000)
  setInterval(tick, 60_000)
}
