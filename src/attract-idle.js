// Independent from the shorter privacy/session timeout. Only the caller's
// human-activity handler should call activity(); navigation is not activity.
export const ATTRACT_IDLE_MS = 5 * 60 * 1000

export function createAttractIdleController({
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onIdle,
  idleMs = ATTRACT_IDLE_MS,
  initiallyBlocked = true,
  initiallyVisible = true,
} = {}) {
  if (typeof now !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function' || typeof onIdle !== 'function') throw new TypeError('Idle controller requires clock, timer and callback functions')
  if (!Number.isInteger(idleMs) || idleMs < 1 || idleMs > 2 ** 31 - 1) throw new TypeError('Idle duration must be a positive timer-safe integer')

  let blocked = Boolean(initiallyBlocked)
  let visible = Boolean(initiallyVisible)
  let disposed = false
  let fired = false
  let timer = null
  let revision = 0
  let deadline = now() + idleMs

  function cancel() {
    revision += 1
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  function schedule() {
    cancel()
    if (disposed || blocked || !visible || fired) return
    const scheduledRevision = revision
    timer = setTimer(() => {
      if (disposed || scheduledRevision !== revision || blocked || !visible || fired) return
      timer = null
      // A timer may run early, or after a clock adjustment. Never activate
      // before the actual inactivity deadline.
      if (now() < deadline) { schedule(); return }
      fired = true
      onIdle()
    }, Math.max(0, deadline - now()))
  }

  function restart() {
    fired = false
    deadline = now() + idleMs
    schedule()
  }

  schedule()
  return {
    activity() {
      if (!disposed) restart()
    },
    setBlocked(next) {
      if (disposed || blocked === Boolean(next)) return
      blocked = Boolean(next)
      // A completed generation/QR gets a full quiet period; it must not be
      // covered immediately because its protected operation took five minutes.
      if (blocked) cancel()
      else restart()
    },
    setVisible(next) {
      if (disposed || visible === Boolean(next)) return
      visible = Boolean(next)
      // Background-tab time cannot trigger an immediate video on return.
      if (!visible) cancel()
      else restart()
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancel()
    },
  }
}
