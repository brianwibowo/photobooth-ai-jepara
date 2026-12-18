import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_CAST_MODELS, resolveCastModel } from '../server/cast-models.js'

test('cast model defaults are immutable and use active provider-specific IDs', () => {
  assert.deepEqual(DEFAULT_CAST_MODELS, {
    openrouter: 'google/gemini-3.5-flash-lite',
    gemini: 'gemini-3.5-flash-lite',
  })
  assert.ok(Object.isFrozen(DEFAULT_CAST_MODELS))
  assert.throws(() => { DEFAULT_CAST_MODELS.openrouter = 'different/model' }, TypeError)
})

test('an omitted or blank model resolves to the matching provider default', () => {
  for (const provider of ['openrouter', 'gemini']) {
    for (const configured of [undefined, null, '', ' ', '\t\n']) {
      assert.equal(resolveCastModel(provider, configured), DEFAULT_CAST_MODELS[provider])
    }
  }
})

test('retired models pinned in an existing environment migrate to the active model', () => {
  for (const provider of ['openrouter', 'gemini']) {
    for (const retired of ['google/gemini-2.5-flash', 'gemini-2.5-flash']) {
      assert.equal(resolveCastModel(provider, retired), DEFAULT_CAST_MODELS[provider])
      assert.equal(resolveCastModel(provider, ` ${retired}\n`), DEFAULT_CAST_MODELS[provider])
    }
  }
})

test('explicit custom models and nonmatching legacy IDs are preserved', () => {
  for (const provider of ['openrouter', 'gemini']) {
    for (const configured of [
      DEFAULT_CAST_MODELS[provider],
      'google/gemini-3.8-flash',
      'gemini-3.8-flash',
      'custom/vision-model',
      'google/gemini-2.5-flash-lite',
      'gemini-2.5-flash-lite',
      'google/gemini-2.5-flash-preview',
      'google/gemini-2.5-flash:custom-variant',
    ]) {
      assert.equal(resolveCastModel(provider, configured), configured)
      assert.equal(resolveCastModel(provider, `  ${configured}  `), configured)
    }
  }
})

test('unsupported providers and invalid model types fail explicitly', () => {
  for (const provider of [undefined, null, '', 'fallback', 'constructor', '__proto__', {}, [], ['openrouter'], 0]) {
    assert.throws(() => resolveCastModel(provider), TypeError)
  }
  for (const provider of ['openrouter', 'gemini']) {
    for (const configured of [0, 42, true, {}, [], new String('custom/vision-model')]) {
      assert.throws(() => resolveCastModel(provider, configured), TypeError)
    }
  }
})
