import React, { useEffect, useRef, useState } from 'react'
import { ATTRACT_VIDEO } from './attract-video.js'
import { homeBackground } from './data.js'

const PLAYBACK_WAIT_MS = 12000

export function AttractScreen({ waking = false, onPlaybackChange }) {
  const videoRef = useRef(null)
  const returnRef = useRef(null)
  const [fallback, setFallback] = useState(false)

  useEffect(() => { returnRef.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    if (fallback || waking) return undefined
    const video = videoRef.current
    if (!video) return undefined
    let cancelled = false
    let watchdog = null
    let lastTime = video.currentTime
    let lastProgressAt = Date.now()
    const fail = () => { if (!cancelled) setFallback(true) }
    const progress = () => {
      if (Math.abs(video.currentTime - lastTime) > .05) {
        lastTime = video.currentTime
        lastProgressAt = Date.now()
      }
    }
    const checkProgress = () => {
      watchdog = null
      progress()
      const remaining = PLAYBACK_WAIT_MS - (Date.now() - lastProgressAt)
      if (remaining <= 0) fail()
      else watchdog = window.setTimeout(checkProgress, remaining)
    }
    const wait = () => {
      // Repeated network events cannot defer fallback indefinitely. Buffered
      // frames still advancing are healthy even if downloading has stalled.
      if (watchdog !== null) return
      lastTime = video.currentTime
      lastProgressAt = Date.now()
      watchdog = window.setTimeout(checkProgress, PLAYBACK_WAIT_MS)
    }
    const playing = () => { onPlaybackChange(true); window.clearTimeout(watchdog); watchdog = null; progress() }
    const quiet = () => onPlaybackChange(false)
    video.addEventListener('error', fail)
    video.addEventListener('playing', playing)
    video.addEventListener('pause', quiet)
    video.addEventListener('waiting', quiet)
    video.addEventListener('waiting', wait)
    video.addEventListener('stalled', wait)
    video.addEventListener('timeupdate', progress)
    // Muted is also set as a property before play(), for kiosk/Safari autoplay.
    video.muted = true
    wait()
    try { video.play()?.catch(fail) } catch { fail() }
    return () => {
      cancelled = true
      window.clearTimeout(watchdog)
      video.removeEventListener('error', fail)
      video.removeEventListener('playing', playing)
      video.removeEventListener('pause', quiet)
      video.removeEventListener('waiting', quiet)
      quiet()
      video.removeEventListener('waiting', wait)
      video.removeEventListener('stalled', wait)
      video.removeEventListener('timeupdate', progress)
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [fallback, waking, onPlaybackChange])

  // Keep this div/button mounted through the wake gesture. Later touchend and
  // pointerup events target the ORIGINAL element, even after the film stops.
  return <div className={waking ? 'attract-wake-shield' : 'attract-screen'} role={waking ? undefined : 'dialog'} aria-modal={waking ? undefined : true} aria-label={waking ? undefined : 'Video Museum R.A. Kartini'}>
    {!waking && (fallback
      ? <div className="attract-fallback" role="status"><img src={homeBackground} alt="Gerbang Museum R.A. Kartini Rembang" /><div><img className="attract-logo" src="/assets/logo/logo-museum.webp" alt="" /><p>Museum R.A. Kartini</p><h1>Hadir dalam<br /><em>Kisah Kartini</em></h1></div></div>
      : <video ref={videoRef} src={ATTRACT_VIDEO.src} poster={homeBackground} autoPlay muted playsInline loop preload="auto" aria-label="Video pengantar Museum R.A. Kartini Rembang" tabIndex={-1} disablePictureInPicture disableRemotePlayback />)}
    <button ref={returnRef} type="button" className="attract-return" aria-label="Kembali ke beranda"><span>Sentuh layar untuk mulai foto <b aria-hidden="true">↗</b></span></button>
  </div>
}
