import 'dotenv/config'
import { createCastAvailabilityCheck } from './cast-availability.js'
import { resolveBackupCastModel } from './cast-models.js'
import { createConfiguredCastValidator } from './cast-validation.js'

// Read-only metadata checks. Never generates an image, uploads a visitor photo,
// or spends inference tokens. Run inside the VPS container to test its route.
const provider = process.env.OPENROUTER_API_KEY ? 'openrouter' : 'gemini'
try {
  const receipt = process.argv.includes('--backup')
    ? await createCastAvailabilityCheck({
      openRouterModel: resolveBackupCastModel(process.env.OPENROUTER_CAST_BACKUP_MODEL),
    })({ provider: 'openrouter' })
    : await createConfiguredCastValidator().preflight({ provider })
  console.log(JSON.stringify({ ok: true, provider: receipt.provider, model: receipt.model, check: 'metadata-only' }))
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: 'OUTPUT_VALIDATION_UNAVAILABLE', ...error.validationDetails }))
  process.exitCode = 1
}
