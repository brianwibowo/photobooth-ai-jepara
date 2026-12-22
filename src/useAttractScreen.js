import { useEffect, useRef, useState } from 'react'
import { createAttractIdleController } from './attract-idle.js'

// Ignore scroll events: the home carousel generates them without a visitor.
const activityEvents = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'keydown', 'keyup', 'wheel', 'input', 'click', 'dblclick', 'contextmenu']
const wakeEvents = new Set(['pointerup', 'pointercancel', 'touchend', 'touchcancel', 'keyup', 'wheel', 'click', 'contextmenu'])
const WAKE_CLICK_GUARD_MS = 450

export function useAttractScreen({ blocked, onEnter, onWake }) {
  const [active, setActive] = useState(false)
  const [waking, setWaking] = useState(false)
  const activeRef = useRef(false)
  const controllerRef = useRef(null)
  const callbacks = useRef({ blocked, onEnter, onWake })
  callbacks.current = { blocked, onEnter, onWake }

  useEffect(() => {
    let wakeTimer
    let guarded = false
    const pointers = new Set()
    const keys = new Set()
    let touches = 0
    const clearGuard = () => {
      window.clearTimeout(wakeTimer)
      guarded = false; pointers.clear(); keys.clear(); touches = 0
      setWaking(false)
    }
    const releaseGuard = () => {
      window.clearTimeout(wakeTimer)
      // Retain the shield through a held gesture and its compatibility click.
      if (pointers.size || keys.size || touches) return
      wakeTimer = window.setTimeout(() => {
        clearGuard()
        window.requestAnimationFrame(() => {
          if (!activeRef.current && !document.hidden) document.querySelector('.home-start')?.focus({ preventScroll: true })
        })
      }, WAKE_CLICK_GUARD_MS)
    }
    const controller = createAttractIdleController({
      initiallyBlocked: callbacks.current.blocked,
      initiallyVisible: !document.hidden,
      onIdle: () => {
        if (callbacks.current.blocked || document.hidden || activeRef.current) return
        clearGuard()
        callbacks.current.onEnter()
        activeRef.current = true
        setActive(true)
      },
    })
    controllerRef.current = controller
    const handleActivity = (event) => {
      if (!event.isTrusted) return
      // A drifting kiosk mouse is not visitor activity. Dragging still is.
      if (event.type === 'pointermove' && !event.buttons) return
      if (!activeRef.current && !guarded) {
        // Key/pointer releases and click follow an already-recorded action.
        if (!['pointerup', 'pointercancel', 'touchend', 'touchcancel', 'keyup', 'dblclick', 'contextmenu'].includes(event.type)) controller.activity()
        return
      }
      if (event.cancelable) event.preventDefault()
      event.stopImmediatePropagation()
      controller.activity()
      // Record all held inputs while the video is still visible, including a
      // second finger/key that may remain down after the first one wakes it.
      if (event.type === 'pointerdown') pointers.add(event.pointerId)
      if (event.type === 'pointerup' || event.type === 'pointercancel') pointers.delete(event.pointerId)
      if (event.type === 'keydown') keys.add(event.code || event.key)
      if (event.type === 'keyup') keys.delete(event.code || event.key)
      if (event.type.startsWith('touch')) touches = event.touches?.length || 0
      if (activeRef.current && !wakeEvents.has(event.type)) return
      if (activeRef.current) {
        activeRef.current = false
        setActive(false)
        guarded = true
        setWaking(true)
      }
      // Safari may grant audio playback on touchend or click after pointerup.
      if (wakeEvents.has(event.type) && !event.type.endsWith('cancel')) callbacks.current.onWake(event)
      releaseGuard()
    }
    const visibilityChanged = () => {
      controller.setVisible(!document.hidden)
      if (document.hidden) {
        activeRef.current = false
        setActive(false)
        clearGuard()
      }
    }
    const pageHidden = () => {
      controller.setVisible(false)
      activeRef.current = false; setActive(false); clearGuard()
    }
    // A cancelled gesture must not leave the transparent shield stuck.
    const blurred = () => { pointers.clear(); keys.clear(); touches = 0; if (guarded) releaseGuard() }
    activityEvents.forEach((name) => window.addEventListener(name, handleActivity, { capture: true, passive: false }))
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('pagehide', pageHidden)
    window.addEventListener('pageshow', visibilityChanged)
    window.addEventListener('blur', blurred)
    return () => {
      controller.dispose(); controllerRef.current = null
      window.clearTimeout(wakeTimer)
      activityEvents.forEach((name) => window.removeEventListener(name, handleActivity, true))
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('pagehide', pageHidden)
      window.removeEventListener('pageshow', visibilityChanged)
      window.removeEventListener('blur', blurred)
    }
  }, [])

  useEffect(() => { controllerRef.current?.setBlocked(blocked) }, [blocked])

  return { active, waking }
}
