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

export function useSoundtrack({ hydrated, screen, galleryOpen, filmPlaying }) {
  const ref = useRef(null)
  const camera = screen === 'camera'
  const volume = camera ? SOUNDTRACK.camera
    : filmPlaying ? SOUNDTRACK.film
    : screen === 'home' && !galleryOpen ? 0
    : SOUNDTRACK.session

  // Start synchronously inside the visitor's click for browsers that require it.
  function onClickCapture(event) {
    if (volume) play(ref.current)
    else if (event.target.closest('.home-actions button')) play(ref.current, true)
  }

  useEffect(() => {
    const audio = ref.current
    if (!hydrated || !audio) return
    // Do not let the usual fade overlap even the first countdown cue.
    if (camera && !volume) {
      audio.pause()
      try { audio.volume = 0 } catch { /* Hardware-only volume. Playback is paused. */ }
      return
    }
    let frame
    const stop = () => {
      cancelAnimationFrame(frame)
      audio.pause()
    }
    const sync = () => {
      if (document.hidden) return stop()
      if (volume) play(audio, filmPlaying)
      if (audio.paused) return
      cancelAnimationFrame(frame)
      const from = audio.volume
      const start = performance.now()
      const fade = () => {
        const progress = Math.min(1, (performance.now() - start) / FADE_MS)
        audio.volume = from + (volume - from) * progress
        if (progress < 1) frame = requestAnimationFrame(fade)
        else if (!volume) audio.pause()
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
  }, [hydrated, volume, filmPlaying, camera])

  return { ref, onClickCapture }
}
