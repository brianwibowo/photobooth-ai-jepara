import test from 'node:test'
import assert from 'node:assert/strict'
import { ATTRACT_IDLE_MS, createAttractIdleController } from '../src/attract-idle.js'
import { IDLE_MS } from '../src/session-store.js'

function fakeClock() {
  let time = 0
  let nextId = 0
  const timers = new Map()
  const cancelledCallbacks = []
  const clock = {
    now: () => time,
    setTimer(callback, delay) {
      const id = nextId++ // Includes zero, like browser timer APIs may do.
      timers.set(id, { callback, at: time + delay })
      return id
    },
    clearTimer(id) {
      if (timers.has(id)) cancelledCallbacks.push(timers.get(id).callback)
      timers.delete(id)
    },
    advance(ms) {
      const target = time + ms
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        time = due[1].at
        timers.delete(due[0])
        due[1].callback()
      }
      time = target
    },
    pending: () => timers.size,
    cancelledCallbacks,
    runEarly() { const first = timers.values().next().value; first.callback() },
  }
  return clock
}

function fixture(options = {}) {
  const clock = fakeClock()
  const activations = []
  const controller = createAttractIdleController({ ...clock, onIdle: () => activations.push(clock.now()), ...options })
  return { clock, controller, activations }
}

test('five-minute attract timeout stays independent of the two-minute privacy reset', () => {
  assert.equal(ATTRACT_IDLE_MS, 300000)
  assert.equal(IDLE_MS, 120000)
  const f = fixture({ initiallyBlocked: false })
  f.clock.advance(IDLE_MS)
  // An automatic session reset/navigation has no controller method to call.
  assert.deepEqual(f.activations, [])
  f.controller.setBlocked(false) // Re-rendering an already eligible screen.
  f.controller.setVisible(true)
  f.clock.advance(ATTRACT_IDLE_MS - IDLE_MS - 1)
  assert.deepEqual(f.activations, [])
  f.clock.advance(1)
  assert.deepEqual(f.activations, [300000])
})

test('starts blocked during hydration and fires once after a full eligible interval', () => {
  const f = fixture()
  assert.equal(f.clock.pending(), 0)
  f.clock.advance(600000)
  f.controller.setBlocked(false)
  f.clock.advance(299999)
  assert.deepEqual(f.activations, [])
  f.clock.advance(1)
  assert.deepEqual(f.activations, [900000])
  assert.equal(f.clock.pending(), 0)
  f.clock.advance(900000)
  assert.equal(f.activations.length, 1)
})

test('each human activity restarts five minutes and wakes the idle latch', () => {
  const f = fixture({ initiallyBlocked: false })
  f.clock.advance(299999)
  f.controller.activity()
  f.clock.advance(299999)
  assert.deepEqual(f.activations, [])
  f.clock.advance(1)
  assert.deepEqual(f.activations, [599999])
  f.controller.activity()
  f.clock.advance(300000)
  assert.deepEqual(f.activations, [599999, 899999])
})

test('generation and active-result protection cancel the timer and rearm on completion', () => {
  const f = fixture({ initiallyBlocked: false })
  f.clock.advance(299000)
  f.controller.setBlocked(true)
  f.clock.advance(900000)
  assert.deepEqual(f.activations, [])
  assert.equal(f.clock.pending(), 0)
  f.controller.activity() // Touches during a protected operation stay protected.
  assert.equal(f.clock.pending(), 0)
  f.controller.setBlocked(false)
  f.clock.advance(299999)
  assert.deepEqual(f.activations, [])
  f.clock.advance(1)
  assert.deepEqual(f.activations, [1499000])
})

test('hidden tabs never fire and returning starts a fresh five-minute interval', () => {
  const f = fixture({ initiallyBlocked: false })
  f.clock.advance(299999)
  f.controller.setVisible(false)
  f.clock.advance(900000)
  f.controller.activity()
  assert.equal(f.clock.pending(), 0)
  assert.deepEqual(f.activations, [])
  f.controller.setVisible(true)
  f.clock.advance(299999)
  assert.deepEqual(f.activations, [])
  f.clock.advance(1)
  assert.deepEqual(f.activations, [1499999])
})

test('visibility and blocking remain independent regardless of transition order', () => {
  const f = fixture({ initiallyVisible: false })
  f.controller.setBlocked(false)
  assert.equal(f.clock.pending(), 0)
  f.clock.advance(300000)
  f.controller.setVisible(true)
  assert.equal(f.clock.pending(), 1)
  f.controller.setBlocked(true)
  f.controller.setVisible(false)
  f.controller.setVisible(true)
  assert.equal(f.clock.pending(), 0)
  f.clock.advance(300000)
  f.controller.setBlocked(false)
  f.clock.advance(300000)
  assert.deepEqual(f.activations, [900000])
})

test('cancelled callbacks cannot reactivate an old deadline or consume the current timer', () => {
  const f = fixture({ initiallyBlocked: false })
  f.clock.advance(100000)
  f.controller.activity()
  assert.equal(f.clock.cancelledCallbacks.length, 1)
  f.clock.cancelledCallbacks[0]()
  assert.equal(f.clock.pending(), 1)
  assert.deepEqual(f.activations, [])
  f.clock.advance(300000)
  assert.deepEqual(f.activations, [400000])
})

test('an early timeout reschedules without premature activation', () => {
  const f = fixture({ initiallyBlocked: false })
  f.clock.advance(100000)
  f.clock.runEarly()
  assert.deepEqual(f.activations, [])
  f.clock.advance(200000)
  assert.deepEqual(f.activations, [300000])
})

test('idle callback may synchronously report activity without losing its next deadline', () => {
  const clock = fakeClock()
  let calls = 0
  let controller
  controller = createAttractIdleController({ ...clock, initiallyBlocked: false, onIdle() { calls += 1; controller.activity() } })
  clock.advance(600000)
  assert.equal(calls, 2)
  assert.equal(clock.pending(), 1)
  controller.dispose()
})

test('disposal cancels all future work and subsequent methods are harmless', () => {
  const f = fixture({ initiallyBlocked: false })
  f.controller.dispose()
  f.controller.dispose()
  f.controller.activity()
  f.controller.setBlocked(false)
  f.controller.setVisible(false)
  f.controller.setVisible(true)
  for (const callback of f.clock.cancelledCallbacks) callback()
  f.clock.advance(900000)
  assert.equal(f.clock.pending(), 0)
  assert.deepEqual(f.activations, [])
})

test('invalid clocks, callbacks, and unsafe durations are rejected', () => {
  for (const options of [{}, { onIdle: true }, { onIdle() {}, now: 1 }, { onIdle() {}, setTimer: null }, { onIdle() {}, clearTimer: false }]) assert.throws(() => createAttractIdleController(options), TypeError)
  for (const idleMs of [0, -1, 0.5, NaN, Infinity, 2 ** 31, '300000']) assert.throws(() => createAttractIdleController({ onIdle() {}, idleMs }), TypeError)
})
