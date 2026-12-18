import { resolveCastModel } from './cast-models.js'

const DEFAULT_TIMEOUT_MS = 10000
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000
const providers = new Set(['openrouter', 'gemini'])

class CastAvailabilityError extends Error {
  constructor(details) {
    super('Layanan pemeriksaan hasil foto belum tersedia. Silakan hubungi petugas sebelum mencoba lagi.')
    this.code = 'OUTPUT_VALIDATION_UNAVAILABLE'
    this.retryable = true
    // Keep only local categories, model IDs and HTTP status. Never preserve a
    // provider response body, transport exception, credential or request URL.
    this.validationDetails = Object.freeze({ ...details })
  }
}

const usableKey = (key) => typeof key === 'string' && key.trim().length > 0
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// Metadata probes are not inference requests. This guard catches retired or
// unreachable validation models before the app spends on image generation.
// A successful probe is only a configuration/reachability check, not a promise
// that a later inference will succeed or that the account has enough credit.
export function createCastAvailabilityCheck({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  now = Date.now,
  openRouterApiKey = process.env.OPENROUTER_API_KEY,
  geminiApiKey = process.env.GEMINI_API_KEY,
  openRouterModel,
  geminiModel,
} = {}) {
  const cache = new Map()
  const inflight = new Map()

  return async function checkAvailability({ provider } = {}) {
    const safeProvider = providers.has(provider) ? provider : 'unknown'
    let model = null
    const unavailable = (reason, httpStatus) => new CastAvailabilityError({
      provider: safeProvider,
      model,
      reason,
      ...(Number.isInteger(httpStatus) ? { httpStatus } : {}),
    })
    try {
      if (safeProvider === 'unknown') throw unavailable('invalid_configuration')
      model = resolveCastModel(provider, provider === 'openrouter' ? openRouterModel : geminiModel)
    } catch (error) {
      if (error instanceof CastAvailabilityError) throw error
      throw unavailable('invalid_configuration')
    }
    if (typeof fetchImpl !== 'function' || typeof now !== 'function'
      || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1
      || !Number.isInteger(cacheTtlMs) || cacheTtlMs < 0 || cacheTtlMs > 2 ** 31 - 1) throw unavailable('invalid_configuration')
    let current
    try { current = now() } catch { throw unavailable('invalid_configuration') }
    if (!Number.isFinite(current)) throw unavailable('invalid_configuration')
    const apiKey = provider === 'openrouter' ? openRouterApiKey : geminiApiKey
    if (!usableKey(apiKey)) throw unavailable('missing_api_key')
    const cacheKey = `${provider}:${model}`
    const cached = cache.get(cacheKey)
    if (cached && current < cached.expiresAt) return cached.receipt
    if (inflight.has(cacheKey)) return inflight.get(cacheKey)

    const probe = async () => {
      const controller = new AbortController()
      let timer
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(unavailable('timeout')) }, timeoutMs)
      })
      const request = async () => {
        let response
        try {
          const url = provider === 'openrouter'
            ? `https://openrouter.ai/api/v1/models/${model.split('/').map(encodeURIComponent).join('/')}/endpoints`
            : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`
          response = await fetchImpl(url, {
            method: 'GET',
            redirect: 'error',
            signal: controller.signal,
            headers: provider === 'openrouter'
              ? { Authorization: `Bearer ${apiKey.trim()}` }
              : { 'x-goog-api-key': apiKey.trim() },
          })
        } catch { throw unavailable(controller.signal.aborted ? 'timeout' : 'network_error') }
        if (!response || typeof response.ok !== 'boolean' || !Number.isInteger(response.status)) throw unavailable('invalid_response')
        if (!response.ok) throw unavailable('http_error', response.status)
        let payload
        try { payload = await response.json() } catch { throw unavailable('invalid_response') }
        if (provider === 'openrouter') {
          const data = payload?.data
          if (!isRecord(data) || data.id !== model || !Array.isArray(data.endpoints)
            || !data.endpoints.every(isRecord)) throw unavailable('invalid_response')
          if (data.endpoints.length === 0) throw unavailable('model_unavailable')
        } else {
          if (!isRecord(payload) || payload.name !== `models/${model}` || !Array.isArray(payload.supportedGenerationMethods)
            || !payload.supportedGenerationMethods.every((method) => typeof method === 'string')) throw unavailable('invalid_response')
          if (!payload.supportedGenerationMethods.includes('generateContent')) throw unavailable('model_unavailable')
        }
        return Object.freeze({ provider, model })
      }
      let receipt
      try { receipt = await Promise.race([request(), deadline]) } catch (error) {
        if (error instanceof CastAvailabilityError) throw error
        throw unavailable('network_error')
      } finally { clearTimeout(timer) }
      let checkedAt
      try { checkedAt = now() } catch { throw unavailable('invalid_configuration') }
      if (!Number.isFinite(checkedAt)) throw unavailable('invalid_configuration')
      cache.set(cacheKey, { receipt, expiresAt: checkedAt + cacheTtlMs })
      return receipt
    }
    const pending = probe()
    inflight.set(cacheKey, pending)
    try { return await pending } finally { inflight.delete(cacheKey) }
  }
}
