import React, { useCallback, useEffect, useState } from 'react'
import './result-photo.css'

export function OriginalDownload({ photo }) {
  if (!photo?.startsWith('blob:')) return null
  return <a className="button secondary original-download" href={photo} download="foto-asli-kartini.jpg">Simpan foto asli (JPG)</a>
}

export function ResultPhoto({ src, original, onReadyChange }) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState('loading')
  const retryable = status === 'failed' || status === 'slow'

  // Only GET the existing result again. Never resubmit a generation here.
  const retry = useCallback(() => {
    setStatus('loading')
    setAttempt((value) => value + 1)
  }, [])

  useEffect(() => {
    if (status === 'loading') {
      // Keep the image mounted so a slow response can still succeed.
      const timeout = window.setTimeout(() => setStatus((current) => current === 'loading' ? 'slow' : current), 10000)
      return () => window.clearTimeout(timeout)
    }
    if (retryable) {
      window.addEventListener('online', retry)
      return () => window.removeEventListener('online', retry)
    }
  }, [status, retryable, retry])

  return <>
    <img key={attempt} src={src} alt="Hasil foto kenangan" hidden={status !== 'ready'}
      onLoad={() => { setStatus('ready'); onReadyChange?.(true) }}
      onError={() => { setStatus('failed'); onReadyChange?.(false) }} />
    {status !== 'ready' && <div className="result-photo-status">
      <p role="status">{retryable ? 'Foto sudah jadi, tetapi belum tampil. Periksa koneksi dan muat ulang hasilnya.' : 'Memuat hasil foto…'}</p>
      {retryable && <button className="button primary" onClick={retry}>Muat ulang hasil</button>}
      {(retryable || attempt > 0) && original?.startsWith('blob:') && <>
        <OriginalDownload photo={original} />
        <small>Jika diunduh, foto asli tetap tersimpan di perangkat ini setelah sesi selesai.</small>
      </>}
    </div>}
  </>
}
