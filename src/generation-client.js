// A receipt belongs to one camera file and one set of choices. Only a visitor
// action can upload a file. Polling, reconnecting and reloading are read-only.
const CHECK_INTERVAL_MS = 2000
const SLOW_CONNECTION_MS = 10000
const SLOW_JOB_MS = 6 * 60 * 1000
export const finalNotices = new Set(['conflict', 'expired', 'interrupted', 'unconfirmed'])

export function validResult(payload) {
  return payload && /^\/api\/download\/[A-Za-z0-9_-]+$/.test(payload.imageUrl)
    && typeof payload.qrUrl === 'string' && Number.isFinite(Date.parse(payload.downloadExpiresAt))
}

export function createGenerationClient({ id, body, startedAt, onResult, onFailure, onNotice, onChecking }) {
  let stopped = false
  let accepted = false
  let timer, upload, check, slowUpload
  let uploadStarted = 0
  let limited = false
  let retrying = false

  function stop() {
    stopped = true
    clearTimeout(timer)
    clearTimeout(slowUpload)
    check?.abort()
    upload?.abort()
  }

  function schedule(delay = CHECK_INTERVAL_MS) {
    clearTimeout(timer)
    if (!stopped) timer = setTimeout(() => checkStatus(), delay)
  }

  function resolve(response, data, isUpload) {
    const result = isUpload ? data : data?.status === 'complete' && data.result
    if (response.status === 200 && validResult(result)) {
      stop()
      onResult(result)
    } else if (response.status === 202 && data?.status === 'running' && data.requestId === id) {
      accepted = true
      onNotice(Date.now() - startedAt >= SLOW_JOB_MS ? 'slow' : '')
    } else if (data?.status === 'failed' && data.code && typeof data.error === 'string') {
      stop()
      if (data.code === 'GENERATION_INTERRUPTED') onNotice('interrupted')
      else if (data.code === 'GENERATION_UNCONFIRMED') onNotice('unconfirmed')
      else onFailure(data)
    } else if (response.status === 410 && data?.code === 'RESULT_EXPIRED') {
      stop()
      onNotice('expired')
    } else if (response.status === 409 && data?.code === 'GENERATION_CONFLICT') {
      stop()
      onNotice('conflict')
    } else if (isUpload && data?.code === 'GENERATION_RATE_LIMITED') {
      limited = true
      onNotice('limited')
    } else if (isUpload && response.status >= 400 && response.status < 500 && data?.retryable === false) {
      stop()
      onFailure(data)
    } else {
      onNotice('connection')
    }
  }

  async function send() {
    if (stopped || upload || accepted || !body) return
    const controller = new AbortController()
    upload = controller
    limited = false
    uploadStarted = Date.now()
    clearTimeout(slowUpload)
    slowUpload = setTimeout(() => {
      if (!accepted && upload === controller) onNotice('connection')
    }, SLOW_CONNECTION_MS)
    onNotice('')
    schedule(1000)
    try {
      const response = await fetch('/api/generate', {
        method: 'POST', headers: { 'x-generation-id': id }, body, signal: controller.signal,
      })
      const data = await response.json()
      if (!controller.signal.aborted) resolve(response, data, true)
    } catch {
      if (!controller.signal.aborted && !accepted) onNotice('connection')
    } finally {
      if (upload === controller) {
        clearTimeout(slowUpload)
        upload = null
      }
    }
  }

  async function checkStatus(manual = false) {
    if (stopped || retrying || (check && !manual)) return
    clearTimeout(timer)
    // A tap may replace a stalled automatic GET. Never run two retries.
    check?.abort()
    const controller = new AbortController()
    check = controller
    if (manual) { retrying = true; onChecking(true) }
    const timeout = setTimeout(() => controller.abort(), SLOW_CONNECTION_MS)
    try {
      const response = await fetch('/api/generations/' + id, {
        cache: 'no-store', signal: controller.signal,
      })
      const data = await response.json()
      if (stopped || check !== controller) return
      if (response.status === 404 && data?.code === 'GENERATION_NOT_FOUND') {
        // The server reserves an ID only after the multipart upload finishes.
        // A plain proxy 404 or a timeout is never proof of a missing job.
        if (accepted) return onNotice('connection')
        if (upload && Date.now() - uploadStarted < SLOW_CONNECTION_MS) return
        if (!manual && limited) return onNotice('limited')
        if (!manual || !body) return onNotice('missing')
        upload?.abort()
        upload = null
        void send()
      } else {
        resolve(response, data, false)
      }
    } catch {
      if (!stopped && check === controller) onNotice('connection')
    } finally {
      clearTimeout(timeout)
      if (check === controller) {
        check = null
        if (manual && !stopped) { retrying = false; onChecking(false) }
        if (!stopped) schedule()
      }
    }
  }

  return {
    start: (submit) => submit ? send() : checkStatus(),
    reconnect: () => checkStatus(),
    retry: () => checkStatus(true),
    stop,
  }
}
