import { useEffect, useRef } from 'react'
import { SOUNDTRACK } from './soundtrack.js'

const FADE_MS = 600

function play(audio, retry = false) {
  if (!audio?.paused || document.hidden || (audio.error && !retry)) return
  try {
    audio.volume = 0
    // Some devices only allow hardware volume. Never start at full volume.
    if (audio.volume !== 0) return
    if (audio.error) audio.load()
    audio.play()?.catch(() => {}) // A blocked soundtrack must never block the kiosk.
  } catch { /* Audio is optional. */ }
}

function silence(audio) {
  if (!audio) return
  audio.pause()
  try { audio.volume = 0 } catch { /* Hardware-only volume. Playback is paused. */ }
}

export function useSoundtrack({ hydrated, screen }) {
  const ref = useRef(null)
  const waitingForVisitor = useRef(false)
  const volume = screen === 'camera' ? SOUNDTRACK.camera : SOUNDTRACK.session

  // Pause before the film starts, including buffering and the static fallback.
  // Switching tabs can dismiss the film, but must not count as a visitor.
  function pauseForIdle() {
    waitingForVisitor.current = true
    silence(ref.current)
  }

  // Run inside the original gesture, including a tap consumed by the wake shield.
  function resume(event) {
    if (!volume || document.hidden) return
    waitingForVisitor.current = false
    const retry = event.type === 'click' && event.target.closest?.('.home-actions button')
    play(ref.current, retry)
  }

  useEffect(() => {
    const audio = ref.current
    if (!hydrated || !audio) return
    // Do not let the usual fade overlap even the first countdown cue.
    if (!volume) return silence(audio)
    let frame
    const stop = () => {
      cancelAnimationFrame(frame)
      silence(audio)
    }
    const sync = () => {
      if (document.hidden || waitingForVisitor.current) return stop()
      play(audio)
      if (audio.paused) return
      cancelAnimationFrame(frame)
      const from = audio.volume
      const start = performance.now()
      const fade = () => {
        if (audio.paused || waitingForVisitor.current) return
        const progress = Math.min(1, (performance.now() - start) / FADE_MS)
        audio.volume = from + (volume - from) * progress
        if (progress < 1) frame = requestAnimationFrame(fade)
      }
      frame = requestAnimationFrame(fade)
    }
    sync()
    audio.addEventListener('playing', sync)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', sync)
    return () => {
      cancelAnimationFrame(frame)
      audio.removeEventListener('playing', sync)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('pageshow', sync)
    }
  }, [hydrated, volume])

  return { ref, pauseForIdle, resume }
}
