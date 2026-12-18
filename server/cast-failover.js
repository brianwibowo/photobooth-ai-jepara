// A second opinion is only for an unavailable service. An uncertain, refused,
// malformed, or rejected assessment must never be sent to the next model.
function canSwitchModel(error) {
  if (error?.code !== 'OUTPUT_VALIDATION_UNAVAILABLE') return false
  const { reason, httpStatus } = error.validationDetails || {}
  if (['model_unavailable', 'network_error', 'timeout'].includes(reason)) return true
  return reason === 'http_error' && Number.isInteger(httpStatus)
    && ([404, 408, 410, 429].includes(httpStatus) || (httpStatus >= 500 && httpStatus <= 599))
}

function invalidConfiguration() {
  return Object.assign(new Error('Konfigurasi pemeriksa foto tidak valid.'), {
    code: 'OUTPUT_VALIDATION_UNAVAILABLE',
    validationDetails: { reason: 'invalid_configuration' },
  })
}

export function createCastFailover(validatorsByProvider) {
  // Selection belongs to one generation. Parallel requests can select different
  // models even when both use the same provider and share its metadata cache.
  async function prepare(provider, start = 0) {
    const validators = Object.hasOwn(validatorsByProvider, provider) ? validatorsByProvider[provider] : null
    if (!Array.isArray(validators) || !validators.length) throw invalidConfiguration()

    for (let index = start; index < validators.length; index++) {
      const validator = validators[index]
      const hasBackup = index + 1 < validators.length
      let receipt
      try {
        receipt = await validator.preflight({ provider })
      } catch (error) {
        if (hasBackup && canSwitchModel(error)) continue
        throw error
      }
      return {
        provider: receipt.provider,
        model: receipt.model,
        async validate(evidence) {
          if (evidence.provider !== undefined && evidence.provider !== provider) throw invalidConfiguration()
          const input = evidence.provider === provider ? evidence : { ...evidence, provider }
          try {
            return await validator(input)
          } catch (error) {
            if (!hasBackup || !canSwitchModel(error)) throw error
            const backup = await prepare(provider, index + 1)
            return backup.validate(input)
          }
        },
      }
    }
  }

  async function validate(evidence) {
    const plan = await prepare(evidence.provider)
    return plan.validate(evidence)
  }
  validate.preflight = ({ provider }) => prepare(provider)
  return validate
}
