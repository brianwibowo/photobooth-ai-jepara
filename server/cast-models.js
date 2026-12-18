export const DEFAULT_CAST_MODELS = Object.freeze({
  openrouter: 'google/gemini-3.5-flash-lite',
  gemini: 'gemini-3.5-flash-lite',
})
export const DEFAULT_BACKUP_CAST_MODEL = 'openai/gpt-4.1-mini'

export function resolveBackupCastModel(configured) {
  return resolveCastModel('openrouter', configured?.trim() || DEFAULT_BACKUP_CAST_MODEL)
}

// Gemini 2.5 Flash retired on 2026-12-01. Migrate pinned VPS .env values too,
// while preserving explicitly selected models that are not these exact aliases.
// https://aistudio.google.com/docs/deprecations#gemini-2.5-flash-models
const retiredAliases = new Set(['google/gemini-2.5-flash', 'gemini-2.5-flash'])

export function resolveCastModel(provider, configured) {
  if (typeof provider !== 'string' || !Object.hasOwn(DEFAULT_CAST_MODELS, provider)) throw new TypeError('Unsupported cast-validation provider')
  if (configured === undefined || configured === null) return DEFAULT_CAST_MODELS[provider]
  if (typeof configured !== 'string') throw new TypeError('Cast-validation model must be a string')
  const model = configured.trim()
  return !model || retiredAliases.has(model) ? DEFAULT_CAST_MODELS[provider] : model
}
