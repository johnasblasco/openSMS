import { z } from 'zod'

const pacingFields = z.object({
  throttleEnabled: z.literal(true, { errorMap: () => ({ message: 'Message spacing is required for every campaign.' }) }),
  throttleCount: z.number().int().min(1).max(1000000),
  throttleInterval: z.number().int().min(1).max(604800), // batch interval in seconds
  suggestedGapSeconds: z.number().int().min(1).max(3600), // enforced contact gap in seconds
  restAfterContacts: z.number().int().min(0).max(1000000),
  restDuration: z.number().int().min(0).max(604800),
})

export type CampaignPacing = z.infer<typeof pacingFields>
type SavedPacing = { [K in keyof Omit<CampaignPacing, 'throttleEnabled'>]?: CampaignPacing[K] | null } & { throttleEnabled?: boolean | null }

export function resolveCampaignPacing(input: unknown, current: SavedPacing = {}): CampaignPacing {
  const updates = pacingFields.partial().parse(input)
  const count = updates.throttleCount ?? current.throttleCount ?? 10
  const suggestion = updates.suggestedGapSeconds ?? current.suggestedGapSeconds ?? 20
  const settings = pacingFields.parse({
    throttleEnabled: current.throttleEnabled ?? true,
    throttleCount: count,
    throttleInterval: current.throttleInterval ?? count * suggestion,
    suggestedGapSeconds: suggestion,
    restAfterContacts: current.restAfterContacts ?? 100,
    restDuration: current.restDuration ?? 1200,
    ...updates,
  })
  if (settings.throttleInterval < settings.throttleCount * settings.suggestedGapSeconds) {
    throw new z.ZodError([{
      code: z.ZodIssueCode.custom,
      path: ['throttleInterval'],
      message: `The interval is ${settings.throttleInterval} seconds, but ${settings.throttleCount} contacts at ${settings.suggestedGapSeconds} seconds each need at least ${settings.throttleCount * settings.suggestedGapSeconds} seconds. Increase the interval or reduce the contacts or gap.`,
    }])
  }
  if (settings.restAfterContacts > 0 && settings.restDuration > 0 && settings.restDuration < 60) {
    throw new z.ZodError([{
      code: z.ZodIssueCode.custom,
      path: ['restDuration'],
      message: 'A recurring rest must last at least 1 minute.',
    }])
  }
  return settings
}

// The configured suggested gap controls contacts within a group. The interval
// controls the minimum time between group starts.
export function getCampaignGap(pacing: { suggestedGapSeconds?: number | null }): number {
  return pacing.suggestedGapSeconds && pacing.suggestedGapSeconds > 0 ? pacing.suggestedGapSeconds : 20
}

// Keep the countdown consistent with the claim gate and generated schedule.
export function getCampaignWaitAfter(completed: number, pacing: SavedPacing): number {
  if (completed <= 0) return 0
  const gap = getCampaignGap(pacing)
  const count = Math.max(1, pacing.throttleCount || 10)
  let wait = gap
  if (completed % count === 0) {
    wait = Math.max(wait, (pacing.throttleInterval || 200) - (count - 1) * gap)
  }
  const restAfter = pacing.restAfterContacts ?? 100
  const restDuration = pacing.restDuration ?? 1200
  if (restAfter > 0 && restDuration > 0 && completed % restAfter === 0) {
    wait = Math.max(wait, restDuration)
  }
  return wait
}

// Minimum schedule only: the gateway also waits after actual send completion.
export function getRecipientSendTime(index: number, start: Date, pacing: CampaignPacing): Date {
  const gap = getCampaignGap(pacing)
  const batchWait = Math.max(gap, pacing.throttleInterval - pacing.throttleCount * gap + gap)
  const batchExtra = batchWait - gap
  const batches = Math.floor(index / pacing.throttleCount)
  const restsEnabled = pacing.restAfterContacts > 0 && pacing.restDuration > 0
  const rests = restsEnabled ? Math.floor(index / pacing.restAfterContacts) : 0
  const commonBoundary = restsEnabled ? pacing.throttleCount / gcd(pacing.throttleCount, pacing.restAfterContacts) * pacing.restAfterContacts : 1
  const overlapping = restsEnabled ? Math.floor(index / commonBoundary) : 0
  const restExtra = restsEnabled
    ? (rests - overlapping) * Math.max(0, pacing.restDuration - gap)
      + overlapping * Math.max(0, pacing.restDuration - batchWait)
    : 0
  return new Date(start.getTime() + (index * gap + batches * batchExtra + restExtra) * 1000)
}
function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a }
