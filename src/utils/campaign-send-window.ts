import { z } from 'zod'

export const CAMPAIGN_TIME_ZONE = 'Asia/Manila'
export const DEFAULT_SEND_WINDOW = { start: '07:00', end: '21:00' }

const sendWindowTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a valid 24-hour time, such as 07:00.')

export function resolveCampaignSendWindow(input: Record<string, unknown>, current: { sendWindowEnabled?: boolean | null; sendWindowStart?: string | null; sendWindowEnd?: string | null } = {}) {
  const enabled = input.sendWindowEnabled === undefined ? current.sendWindowEnabled ?? false : z.boolean().parse(input.sendWindowEnabled)
  const start = input.sendWindowStart === undefined ? current.sendWindowStart || DEFAULT_SEND_WINDOW.start : sendWindowTime.parse(input.sendWindowStart)
  const end = input.sendWindowEnd === undefined ? current.sendWindowEnd || DEFAULT_SEND_WINDOW.end : sendWindowTime.parse(input.sendWindowEnd)
  if (start === end) throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ['sendWindowEnd'], message: 'The send window must be longer than zero minutes.' }])
  return { sendWindowEnabled: enabled, sendWindowStart: start, sendWindowEnd: end }
}

function minuteOfDay(value: string) { const [hour, minute] = value.split(':').map(Number); return hour * 60 + minute }

/** Returns the input time if allowed, otherwise the next start time in Manila. */
export function nextCampaignSendTime(value: Date, start: string, end: string, enabled = true) {
  if (!enabled) return value
  const offset = 8 * 60 * 60 * 1000
  const local = new Date(value.getTime() + offset)
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes()
  const startMinute = minuteOfDay(start)
  const endMinute = minuteOfDay(end)
  const inWindow = startMinute < endMinute
    ? minute >= startMinute && minute < endMinute
    : minute >= startMinute || minute < endMinute
  if (inWindow) return value
  const todayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), Math.floor(startMinute / 60) - 8, startMinute % 60)
  return new Date(value.getTime() < todayStart ? todayStart : todayStart + 24 * 60 * 60 * 1000)
}

