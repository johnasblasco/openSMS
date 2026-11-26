import { randomInt } from 'node:crypto'
import { z } from 'zod'
import { fallbackPhraseCandidates } from './fallbackPhrases.js'

export const MAX_VARIATION_MESSAGE_LENGTH = 2000
export const variationMessageSchema = z.string().trim().min(1, 'Enter a message first.').max(MAX_VARIATION_MESSAGE_LENGTH)
export const reviewedVariationsSchema = z.object({
  originalMessage: variationMessageSchema,
  alternatives: z.array(variationMessageSchema).length(2),
  reviewed: z.literal(true),
}).strict()

const protectedPatterns = [
  /\{\{[^{}]*\}\}|\{[^{}]*\}|\[[^\]\r\n]*\]/g,
  /(?:https?:\/\/|www\.)[^\s<>{}]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,
  /\d+(?:[.,:/-]\d+)*/g,
  /\b(?:today|tomorrow|yesterday|tonight|now|before|after|until|within|am|pm|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|ngayon|bukas|kahapon|mamaya|hindi|huwag|wag|not|never|no|cannot|can't|don't|won't|must|only|stop)\b/gi,
  /[$€£₱%]|\b(?:PHP|USD|EUR|GBP)\b/g,
]

function protectedDetails(text: string): string {
  return JSON.stringify(protectedPatterns.map((pattern, index) => (text.match(pattern) || [])
    .map(value => index === 1 ? value.replace(/[.,!?;:)]+$/, '') : index === 3 ? value.toLowerCase() : value)
    .sort()))
}

// Semantic equivalence still needs human review; these checks protect literal details.
export function getVariationIssue(original: string, alternative: string): string | null {
  if (!alternative.trim()) return 'Each variation must contain a message.'
  if (alternative.length > MAX_VARIATION_MESSAGE_LENGTH || alternative.length > original.length * 1.5 + 40) {
    return 'Keep variations close to the original message length.'
  }
  if (protectedDetails(original) !== protectedDetails(alternative)) {
    return 'Keep placeholders, links, numbers, dates, times, amounts and protected wording unchanged.'
  }
  return null
}

export function basicMessageVariations(original: string): string[] {
  const candidates: string[] = []
  for (const candidate of fallbackPhraseCandidates(original)) {
    if (candidate !== original && !getVariationIssue(original, candidate) && !candidates.includes(candidate)) candidates.push(candidate)
    if (candidates.length === 2) break
  }
  return candidates
}

export function approvedMessageVersions(original: string, value: unknown): string[] {
  if (value === undefined) return [original]
  const parsed = reviewedVariationsSchema.parse(value)
  if (parsed.originalMessage !== original.trim()) throw new Error('The original message changed. Generate and review its variations again.')
  const versions = [original.trim(), ...parsed.alternatives]
  if (new Set(versions.map(text => text.toLowerCase())).size !== versions.length) throw new Error('Use distinct message versions, or turn off variations.')
  for (const alternative of parsed.alternatives) {
    const issue = getVariationIssue(original, alternative)
    if (issue) throw new Error(issue)
  }
  return versions
}

function shuffle<T>(items: T[], random: (max: number) => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

// Randomize within each device, while keeping per-device AND global counts within one.
// Persist the result in messages/jobs; gateways and retries must not regenerate it.
export function assignMessageVersions(versions: string[], assignments: { assignedDeviceId: string }[], random = randomInt): string[] {
  const groups = new Map<string, number[]>()
  assignments.forEach((assignment, index) => {
    const indices = groups.get(assignment.assignedDeviceId) || []
    indices.push(index)
    groups.set(assignment.assignedDeviceId, indices)
  })
  const order = shuffle([...versions], random)
  const result: string[] = new Array(assignments.length)
  let cursor = 0
  for (const indices of shuffle([...groups.values()], random)) {
    for (const index of shuffle(indices, random)) result[index] = order[cursor++ % order.length]
  }
  return result
}
