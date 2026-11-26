// Explicit opt-in smoke check. Sends only the synthetic template below, no DB/SMS access.
import 'dotenv/config'
import { createVariationService } from '../src/services/message-variations.service.ts'

if (!process.env.GEMINI_API_KEY?.trim()) {
  console.error('GEMINI_API_KEY is missing from the backend environment.')
  process.exitCode = 1
} else {
  const result = await createVariationService()('smoke-check', 'Hello {{lead.name}}, your appointment is today at 3 PM. Please bring your ID. Thank you.')
  console.log(JSON.stringify({ source: result.source, reason: result.reason, alternativeCount: result.alternatives.length }))
  if (result.source !== 'ai') process.exitCode = 1
}
