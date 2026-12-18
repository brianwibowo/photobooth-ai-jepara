import 'dotenv/config'
import { createCastAvailabilityCheck } from './cast-availability.js'

// Read-only metadata checks. Never generates an image, uploads a visitor photo,
// or spends inference tokens. Run inside the VPS container to test its route.
const provider = process.env.OPENROUTER_API_KEY ? 'openrouter' : 'gemini'
const check = createCastAvailabilityCheck({
  openRouterApiKey: process.env.OPENROUTER_API_KEY,
  geminiApiKey: process.env.GEMINI_API_KEY,
  openRouterModel: process.env.OPENROUTER_CAST_MODEL,
  geminiModel: process.env.GEMINI_CAST_MODEL,
})
try {
  const receipt = await check({ provider })
  console.log(JSON.stringify({ ok: true, ...receipt, check: 'metadata-only' }))
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: 'OUTPUT_VALIDATION_UNAVAILABLE', ...error.validationDetails }))
  process.exitCode = 1
}
