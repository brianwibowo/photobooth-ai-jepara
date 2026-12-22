import React from 'react'
import { OriginalDownload } from './ResultPhoto.jsx'
import { finalNotices } from './generation-client.js'

const messages = {
  connection: {
    title: <>Koneksi <em>terganggu.</em></>,
    detail: 'Kami sedang memeriksa status foto. Setelah koneksi pulih, petugas bisa mencoba lagi tanpa mengambil foto baru.',
  },
  missing: {
    title: <>Foto belum <em>terkirim.</em></>,
    detail: 'Server belum mencatat permintaan ini. Pilih Coba lagi untuk mengirim foto yang sama.',
  },
  limited: {
    title: <>Tunggu <em>sebentar.</em></>,
    detail: 'Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.',
  },
  slow: {
    title: <>Masih <em>diproses.</em></>,
    detail: 'Pembuatan foto lebih lama dari biasanya. Kami tetap memeriksa hasilnya. Kamu bisa menunggu atau menyimpan foto asli.',
  },
  failed: {
    title: <>Foto belum <em>berhasil.</em></>,
    detail: 'Pilih Coba lagi untuk memulai proses AI baru dengan foto yang sama.',
  },
  expired: {
    title: <>Waktu QR <em>sudah habis.</em></>,
    detail: 'Simpan foto asli jika diperlukan. Setelah selesai, periksa galeri untuk melihat hasil AI terbaru.',
  },
  interrupted: {
    title: <>Proses <em>terputus.</em></>,
    detail: 'Server dimulai ulang. Hasil sebelumnya belum bisa dipastikan. Silakan hubungi petugas.',
  },
  unconfirmed: {
    title: <>Hasil belum <em>terkonfirmasi.</em></>,
    detail: 'Koneksi ke layanan AI terputus. Untuk mencegah foto diproses dua kali, kami tidak mengirim ulang permintaan ini. Silakan hubungi petugas.',
  },
  conflict: {
    title: <>Sesi <em>tidak cocok.</em></>,
    detail: 'Permintaan sebelumnya memiliki foto atau pilihan berbeda. Silakan hubungi petugas.',
  },
}

export function RecoveryScreen({ photo, reason, error, checking, warning, onFinish, onRetry, onRetake }) {
  const message = messages[reason]
  const canRetry = !finalNotices.has(reason)
  return <main className={'screen-content generation-recovery ' + (onRetake ? 'confirm-screen' : 'generating')}>
    <section className="recovery-layout">
      {photo && <figure className="recovery-preview">
        <img src={photo} alt="Foto asli dari kamera" />
        <figcaption>Foto asli · Tanpa efek AI</figcaption>
      </figure>}
      <div className="recovery-copy">
        <p className="eyebrow">Museum R.A. Kartini · Rembang</p>
        <div role="status">
          <h1>{message.title}</h1>
          {error && <p className="error-message" role="alert">{error}</p>}
          <p>{!photo && canRetry ? 'Foto asli tidak tersedia di perangkat ini. Kami akan memeriksa apakah hasil AI sudah tersedia.' : message.detail}</p>
        </div>
        <div className="recovery-actions">
          {canRetry && <button className="button primary" onClick={onRetry} disabled={checking}>
            {checking ? 'Memeriksa…' : !photo || reason === 'slow' ? 'Periksa status' : 'Coba lagi'}
          </button>}
          <OriginalDownload photo={photo} />
        </div>
        {photo && <p className="recovery-hint">JPG yang diunduh tetap tersimpan di perangkat ini setelah sesi selesai.</p>}
        <div className="recovery-footer">
          {onRetake && <button className="text-button" onClick={onRetake}>Ambil ulang</button>}
          <button className="text-button" onClick={onFinish}>Selesai</button>
        </div>
        <p className="recovery-warning" role="status">
          {warning && <>Sesi berakhir dalam {warning} detik. Sentuh layar untuk melanjutkan.</>}
        </p>
      </div>
    </section>
  </main>
}
