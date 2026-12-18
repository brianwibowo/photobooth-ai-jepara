import test from 'node:test'
import assert from 'node:assert/strict'
import { createCastFailover } from '../server/cast-failover.js'

const provider = 'openrouter'
const evidence = { provider, outputBuffer: Buffer.from('one candidate'), references: ['visitor', 'figure', 'scene'] }
function unavailable(reason, httpStatus) {
  return Object.assign(new Error(reason), { code: 'OUTPUT_VALIDATION_UNAVAILABLE', validationDetails: { reason, httpStatus } })
}

function model(name, trace, { probe, inspect } = {}) {
  const receipt = { provider, model: name }
  async function validate(input) {
    trace.push(name + '-vision')
    if (inspect) await inspect(input)
    return receipt
  }
  validate.preflight = async () => {
    trace.push(name + '-metadata')
    if (probe) await probe()
    return receipt
  }
  return validate
}

test('a healthy primary is the only model contacted', async () => {
  const trace = []
  const validate = createCastFailover({ [provider]: [model('first', trace), model('backup', trace)] })
  assert.deepEqual(await validate(evidence), { provider, model: 'first' })
  assert.deepEqual(trace, ['first-metadata', 'first-vision'])
})

test('a retired primary is skipped, and concurrent requests retain separate choices', async () => {
  const trace = []
  let attempts = 0
  const primary = model('first', trace, { probe: () => {
    if (++attempts === 1) throw unavailable('model_unavailable')
  } })
  const validate = createCastFailover({ [provider]: [primary, model('backup', trace)] })
  const [one, two] = await Promise.all([validate.preflight({ provider }), validate.preflight({ provider })])
  assert.equal(one.model, 'backup')
  assert.equal(two.model, 'first')
  assert.equal((await two.validate(evidence)).model, 'first')
  assert.equal((await one.validate(evidence)).model, 'backup')
  assert.deepEqual(trace.slice(-2), ['first-vision', 'backup-vision'])
})

test('a mid-request outage passes identical evidence to the backup and returns its receipt', async () => {
  for (const failure of [
    unavailable('network_error'), unavailable('timeout'),
    ...[404, 408, 410, 429, 502, 503].map(status => unavailable('http_error', status)),
  ]) {
    const trace = []
    const primary = model('first', trace, { inspect: (input) => { assert.strictEqual(input, evidence); throw failure } })
    const backup = model('backup', trace, { inspect: (input) => assert.strictEqual(input, evidence) })
    const validate = createCastFailover({ [provider]: [primary, backup] })
    const result = await validate(evidence)
    assert.equal(result.model, 'backup')
    assert.deepEqual(trace, ['first-metadata', 'first-vision', 'backup-metadata', 'backup-vision'])
  }
})

test('a cast mismatch, refusal, invalid assessment or unspecified failure never asks for a second opinion', async () => {
  const rejected = Object.assign(new Error(), { code: 'OUTPUT_CAST_REJECTED', retryable: true })
  for (const failure of [rejected, unavailable('policy_blocked'), unavailable('invalid_response'),
    unavailable('http_error', 403), unavailable('http_error', 400), unavailable('http_error', 402),
    unavailable('missing_api_key'), new Error('Unexpected error')]) {
    const trace = []
    const primary = model('first', trace, { inspect: () => { throw failure } })
    const validate = createCastFailover({ [provider]: [primary, model('backup', trace)] })
    await assert.rejects(validate(evidence), error => error === failure)
    assert.deepEqual(trace, ['first-metadata', 'first-vision'])
  }
})

test('if all preflights fail the caller receives no plan and no model runs inference', async () => {
  const trace = []
  const finalError = unavailable('http_error', 503)
  const primary = model('first', trace, { probe: () => { throw unavailable('http_error', 404) } })
  const backup = model('backup', trace, { probe: () => { throw finalError } })
  const validate = createCastFailover({ [provider]: [primary, backup] })
  await assert.rejects(validate.preflight({ provider }), error => error === finalError)
  assert.deepEqual(trace, ['first-metadata', 'backup-metadata'])
})

test('an unavailable backup never loops back to the primary', async () => {
  const trace = []
  const finalError = unavailable('timeout')
  const primary = model('first', trace, { inspect: () => { throw unavailable('http_error', 503) } })
  const backup = model('backup', trace, { inspect: () => { throw finalError } })
  const validate = createCastFailover({ [provider]: [primary, backup] })
  await assert.rejects(validate(evidence), error => error === finalError)
  assert.deepEqual(trace, ['first-metadata', 'first-vision', 'backup-metadata', 'backup-vision'])
})
