import test from 'node:test'
import assert from 'node:assert/strict'
import { createCastAvailabilityCheck } from '../server/cast-availability.js'
import { DEFAULT_CAST_MODELS } from '../server/cast-models.js'

function metadata(provider, model = DEFAULT_CAST_MODELS[provider]) {
  return provider === 'openrouter'
    ? { data: { id: model, endpoints: [{ name: 'Google | test-model', provider_name: 'Google', status: 0 }] } }
    : { name: `models/${model}`, supportedGenerationMethods: ['generateContent', 'countTokens'] }
}

function fixture(options = {}) {
  const calls = []
  let time = 1000
  const check = createCastAvailabilityCheck({
    openRouterApiKey: 'test-openrouter-key', geminiApiKey: 'test-gemini-key',
    now: () => time,
    fetchImpl: async (url, request) => {
      calls.push({ url, request })
      const provider = url.startsWith('https://openrouter.ai/') ? 'openrouter' : 'gemini'
      return Response.json(metadata(provider))
    },
    ...options,
  })
  return { check, calls, advance: (ms) => { time += ms } }
}

function hasFailure(provider, reason, { model = DEFAULT_CAST_MODELS[provider], httpStatus } = {}) {
  return (error) => {
    assert.equal(error.code, 'OUTPUT_VALIDATION_UNAVAILABLE')
    assert.equal(error.retryable, true)
    assert.deepEqual(error.validationDetails, { provider, model, reason, ...(httpStatus === undefined ? {} : { httpStatus }) })
    assert.equal(error.cause, undefined)
    return true
  }
}

test('OpenRouter probes model metadata with GET before any inference and exposes only a compact receipt', async () => {
  const f = fixture()
  const receipt = await f.check({ provider: 'openrouter' })
  assert.deepEqual(receipt, { provider: 'openrouter', model: DEFAULT_CAST_MODELS.openrouter })
  assert.equal(Object.isFrozen(receipt), true)
  assert.equal(f.calls.length, 1)
  const { url, request } = f.calls[0]
  assert.equal(url, 'https://openrouter.ai/api/v1/models/google/gemini-3.5-flash-lite/endpoints')
  assert.equal(request.method, 'GET')
  assert.equal(request.headers.Authorization, 'Bearer test-openrouter-key')
  assert.equal(request.body, undefined)
  assert.equal(request.redirect, 'error', 'A metadata redirect must not forward provider credentials elsewhere')
  assert.ok(request.signal instanceof AbortSignal)
})

test('Gemini probes supported generateContent metadata with its existing server-side key', async () => {
  const f = fixture()
  assert.deepEqual(await f.check({ provider: 'gemini' }), { provider: 'gemini', model: DEFAULT_CAST_MODELS.gemini })
  assert.equal(f.calls.length, 1)
  const { url, request } = f.calls[0]
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite')
  assert.equal(request.method, 'GET')
  assert.equal(request.headers['x-goog-api-key'], 'test-gemini-key')
  assert.equal(url.includes('test-gemini-key'), false)
  assert.equal(request.body, undefined)
})

test('successful probes are cached for five minutes independently for each provider and expire at the boundary', async () => {
  const f = fixture()
  await f.check({ provider: 'openrouter' })
  f.advance(299999)
  await f.check({ provider: 'openrouter' })
  assert.equal(f.calls.length, 1)
  await f.check({ provider: 'gemini' })
  assert.equal(f.calls.length, 2, 'One provider must not satisfy the other provider metadata check')
  f.advance(1)
  await f.check({ provider: 'openrouter' })
  assert.equal(f.calls.length, 3, 'The expired OpenRouter entry is refreshed exactly at its deadline')
  await f.check({ provider: 'gemini' })
  assert.equal(f.calls.length, 3, 'The newer Gemini cache entry is still valid')
})

test('concurrent callers share one metadata request instead of probing twice', async () => {
  let calls = 0, release
  const pending = new Promise((resolve) => { release = resolve })
  const f = fixture({ fetchImpl: async () => { calls += 1; return pending } })
  const first = f.check({ provider: 'openrouter' })
  const second = f.check({ provider: 'openrouter' })
  assert.equal(calls, 1)
  release(Response.json(metadata('openrouter')))
  assert.deepEqual(await first, await second)
  await f.check({ provider: 'openrouter' })
  assert.equal(calls, 1)
})

test('pinned retired aliases migrate before metadata lookup while custom model IDs stay selected', async () => {
  for (const provider of ['openrouter', 'gemini']) {
    for (const retired of ['google/gemini-2.5-flash', 'gemini-2.5-flash']) {
      const option = provider === 'openrouter' ? 'openRouterModel' : 'geminiModel'
      const f = fixture({ [option]: retired })
      assert.equal((await f.check({ provider })).model, DEFAULT_CAST_MODELS[provider])
      assert.equal(f.calls[0].url.includes('2.5-flash'), false)
    }
    const model = provider === 'openrouter' ? 'configured/vision-model:custom' : 'configured-vision-model'
    const option = provider === 'openrouter' ? 'openRouterModel' : 'geminiModel'
    const calls = []
    const f = fixture({ [option]: model, fetchImpl: async (url) => { calls.push(url); return Response.json(metadata(provider, model)) } })
    assert.equal((await f.check({ provider })).model, model)
    assert.equal(calls.length, 1)
    assert.ok(calls[0].includes(provider === 'openrouter' ? 'configured/vision-model%3Acustom' : model))
  }
})

test('a 404, auth failure or provider rate limit fails closed and does not cache or retry the failure', async () => {
  for (const provider of ['openrouter', 'gemini']) for (const status of [401, 404, 429, 503]) {
    let calls = 0
    const f = fixture({ fetchImpl: async () => { calls += 1; return Response.json({ error: { message: 'private provider response' } }, { status }) } })
    await assert.rejects(f.check({ provider }), hasFailure(provider, 'http_error', { httpStatus: status }))
    assert.equal(calls, 1, 'A failed check is never automatically retried')
    await assert.rejects(f.check({ provider }), hasFailure(provider, 'http_error', { httpStatus: status }))
    assert.equal(calls, 2, 'A later deliberate call checks again instead of using a failed cache entry')
  }
})

test('empty OpenRouter endpoints and unsupported Gemini generation methods fail before generation', async () => {
  for (const provider of ['openrouter', 'gemini']) {
    const payload = metadata(provider)
    if (provider === 'openrouter') payload.data.endpoints = []
    else payload.supportedGenerationMethods = ['countTokens']
    let calls = 0
    const f = fixture({ fetchImpl: async () => { calls += 1; return Response.json(payload) } })
    await assert.rejects(f.check({ provider }), hasFailure(provider, 'model_unavailable'))
    assert.equal(calls, 1)
  }
})

test('wrong-model, corrupt or incomplete metadata is unavailable rather than trusted', async () => {
  const payloads = {
    openrouter: [null, [], {}, { data: { id: 'wrong/model', endpoints: [{}] } }, { data: { id: DEFAULT_CAST_MODELS.openrouter, endpoints: 'not an array' } }, { data: { id: DEFAULT_CAST_MODELS.openrouter, endpoints: [null] } }],
    gemini: [null, [], {}, { name: 'models/wrong-model', supportedGenerationMethods: ['generateContent'] }, { name: `models/${DEFAULT_CAST_MODELS.gemini}`, supportedGenerationMethods: 'generateContent' }, { name: `models/${DEFAULT_CAST_MODELS.gemini}`, supportedGenerationMethods: [12, 'generateContent'] }],
  }
  for (const provider of ['openrouter', 'gemini']) {
    for (const payload of payloads[provider]) {
      const f = fixture({ fetchImpl: async () => Response.json(payload) })
      await assert.rejects(f.check({ provider }), hasFailure(provider, 'invalid_response'))
    }
    const f = fixture({ fetchImpl: async () => new Response('invalid-json', { status: 200 }) })
    await assert.rejects(f.check({ provider }), hasFailure(provider, 'invalid_response'))
  }
})

test('transport failure details and provider bodies cannot leak API credentials or raw messages', async () => {
  const secret = 'private-test-api-key-do-not-return'
  for (const provider of ['openrouter', 'gemini']) {
    for (const mode of ['transport', 'http', 'json']) {
      const f = fixture({
        openRouterApiKey: secret, geminiApiKey: secret,
        fetchImpl: async () => {
          if (mode === 'transport') throw new Error(`Transport failed with ${secret}`)
          if (mode === 'http') return Response.json({ error: { message: secret } }, { status: 403 })
          return { ok: true, status: 200, json: async () => { throw new Error(secret) } }
        },
      })
      await assert.rejects(f.check({ provider }), (error) => {
        assert.equal(error.code, 'OUTPUT_VALIDATION_UNAVAILABLE')
        assert.equal(error.message.includes(secret), false)
        assert.equal(JSON.stringify(error).includes(secret), false)
        assert.equal(error.cause, undefined)
        return true
      })
    }
  }
})

test('timeouts abort the sole request even when fetch ignores cancellation, then allow a later fresh check', async () => {
  let calls = 0, signal
  const f = fixture({ timeoutMs: 5, fetchImpl: async (_url, request) => { calls += 1; signal = request.signal; return new Promise(() => {}) } })
  await assert.rejects(f.check({ provider: 'openrouter' }), hasFailure('openrouter', 'timeout'))
  assert.equal(signal.aborted, true)
  assert.equal(calls, 1)
  await assert.rejects(f.check({ provider: 'openrouter' }), hasFailure('openrouter', 'timeout'))
  assert.equal(calls, 2)
})

test('the same deadline bounds response-body parsing after the HTTP headers arrive', async () => {
  const f = fixture({ timeoutMs: 5, fetchImpl: async () => ({ ok: true, status: 200, json: async () => new Promise(() => {}) }) })
  await assert.rejects(f.check({ provider: 'gemini' }), hasFailure('gemini', 'timeout'))
})

test('failed in-flight checks are shared only until settlement and never become successful cache entries', async () => {
  let calls = 0, release
  const pending = new Promise((resolve) => { release = resolve })
  const f = fixture({ fetchImpl: async () => { calls += 1; return calls === 1 ? pending : Response.json(metadata('openrouter')) } })
  const first = f.check({ provider: 'openrouter' })
  const second = f.check({ provider: 'openrouter' })
  release(Response.json({ error: 'temporary' }, { status: 503 }))
  const errors = await Promise.allSettled([first, second])
  assert.ok(errors.every((result) => result.status === 'rejected' && result.reason.validationDetails.httpStatus === 503))
  assert.equal(calls, 1)
  assert.equal((await f.check({ provider: 'openrouter' })).model, DEFAULT_CAST_MODELS.openrouter)
  assert.equal(calls, 2)
})

test('missing keys and invalid configuration never send a network request', async () => {
  for (const provider of ['openrouter', 'gemini']) {
    const f = fixture({ openRouterApiKey: '', geminiApiKey: '  ' })
    await assert.rejects(f.check({ provider }), hasFailure(provider, 'missing_api_key'))
    assert.equal(f.calls.length, 0)
  }
  for (const overrides of [{ fetchImpl: null }, { now: null }, { now: () => NaN }, { now: () => { throw new Error('clock') } }, { timeoutMs: 0 }, { timeoutMs: 2 ** 31 }, { timeoutMs: 1.5 }, { cacheTtlMs: -1 }, { openRouterModel: 12 }]) {
    let calls = 0
    const f = fixture({ fetchImpl: async () => { calls += 1; return Response.json(metadata('openrouter')) }, ...overrides })
    await assert.rejects(f.check({ provider: 'openrouter' }), (error) => error.code === 'OUTPUT_VALIDATION_UNAVAILABLE' && error.validationDetails.reason === 'invalid_configuration')
    assert.equal(calls, 0)
  }
  const f = fixture()
  await assert.rejects(f.check({ provider: 'other' }), hasFailure('unknown', 'invalid_configuration', { model: null }))
  assert.equal(f.calls.length, 0)
})

test('zero TTL explicitly disables positive caching without changing request behavior', async () => {
  const f = fixture({ cacheTtlMs: 0 })
  await f.check({ provider: 'openrouter' })
  await f.check({ provider: 'openrouter' })
  assert.equal(f.calls.length, 2)
})
