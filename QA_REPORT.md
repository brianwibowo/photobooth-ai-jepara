# QA report — Photobooth AI Museum R.A. Kartini

## 18 December 2026 — retired cast verifier blocked AI results

The production homepage and `/api/health` returned HTTP 200. Health still
reported `google/gemini-2.5-flash` / `gemini-2.5-flash` as the verifier models.
Safari and the user's screenshot showed the exact post-generation
`OUTPUT_VALIDATION_UNAVAILABLE` message. In this code path, an image had already
been returned and decoded before the required cast assessment failed.

Primary provider evidence: OpenRouter states no provider has served Gemini 2.5
Flash since December 1, 2026; Google's deprecation table names
`gemini-3.5-flash-lite` as the replacement. The image generator
`openai/gpt-image-2.5-flare` still has active endpoint metadata and was not
changed. Biznet GIO's official outage page separately reports international
traffic restrictions; no VPS outbound trace was available to assign that as
the cause of this particular failure. SSH rejected the local public key.

The verifier now defaults to Gemini 3.5 Flash-Lite on both transports. Exact
retired IDs pinned in an old VPS environment migrate through a shared resolver;
other custom IDs stay selected. Health reports the effective model. Deprecated
temperature parameters were removed from both verifier payloads. The count,
identity, exhibit and strict-JSON quality checks remain required.

A metadata-only preflight now runs before paid image generation and before
Gemini fallback. It has a ten-second deadline, success-only five-minute cache,
shared concurrent probes and no retries. Missing/retired models or unreachable
metadata stop before a new image is requested. Metadata does not prove enough
credit or guarantee later inference success. Failure logs contain only local
reason categories, provider/model and HTTP status, never raw responses/keys.
`server/verify-ai.js` provides the same diagnostic inside the VPS container
without visitor photos, inference, or a generation charge.

Verification:

- `npm test`: 94/94 tests passed, covering existing provider reference routing,
  closed-cast rejection, retired pinned configuration migration, current-model
  payloads without sampling parameters, metadata cache/expiry, malformed and
  failed probes, timeout bounds, no credential leakage, and zero image calls
  when preflight fails (including receipt replay).
- `npm run check`: production image/video assets and Vite build passed.
- `npm run ai:verify`: actual OpenRouter metadata check returned `ok:true`,
  `provider:openrouter`, `model:google/gemini-3.5-flash-lite` from this machine.
  This does not establish the VPS's outbound route.
- No paid generation, vision inference, real email, or visitor upload was
  performed during diagnosis and tests.

Sources: [retired model](https://openrouter.ai/google/gemini-2.5-flash),
[Google retirement](https://aistudio.google.com/docs/deprecations#gemini-2.5-flash-models),
[parameter migration](https://aistudio.google.com/docs/whats-new-gemini-3.6#api-changes-and-parameter-updates),
[Biznet GIO incident](https://www.biznetgio.com/).

Production recovery requires pull/rebuild, then
`docker compose exec -T app node server/verify-ai.js` from the VPS, a browser
reload, and one deliberate live photo acceptance test.

## 30 November 2026 — five-minute museum video

Added an independent attract-screen controller: five minutes of trusted human
interaction inactivity starts the supplied museum film, muted, inline, looping,
and without cropping. Pointer drift, the running home carousel, programmatic
navigation, and session cleanup do not count as visitor activity.

The existing two-minute private-session reset still clears the capture/selections
and stops the camera. Generation/validation and the entire result/QR session
(including grace) block the video; completion or failure starts a fresh five
minutes. Hiding the page stops playback and returning starts a fresh interval.
Wake consumes the full pointer/touch/key gesture and subsequent compatibility
click, with an inert underlying page and a short trailing shield. The home
carousel is paused while the video/shield is active.

The source film was moved from the delivery filename in the root to
`assets/sources/videos/photobooth-ai-museum-kartini-rembang.mp4`, with its SHA-256
verified. Production is `public/assets/videos/museum-kartini-rembang-v1.mp4`: a
lossless fast-start remux, 11,407,960 bytes, 60.242676 seconds, 1280×720, H.264
30 fps and AAC stereo. Both elementary stream hashes match the source; complete
video/audio decoding passed. `src/attract-video.js` records production/source
hashes and dimensions. Docker already includes production public assets.

A media error, blocked autoplay, or a twelve-second startup/stall timeout shows
a usable static museum fallback. No repeated media reload or paid generation is
triggered. The player defaults to muted; no YouTube embed/network dependency
or OS/browser fullscreen request is introduced. OS sleep remains a kiosk-device
setting. The browser checks use Chrome and simulated touch, not physical museum
hardware or Safari; those device checks remain deployment acceptance work.

Verification:

- `npm run check`: production video hash plus 36 image assets valid; Vite build passed.
- `npm test`: 73/73 tests passed, including eleven deterministic idle-controller cases.
- `npm run audit:attract`: 15/15 browser scenarios passed with the actual MP4,
  including advancing playback time and the end-to-start loop, exact five-minute
  boundary, trusted wheel/key reset, no carousel/mouse-drift reset, two-minute
  privacy/camera shutdown, a held ten-minute generation, active QR protection,
  failed generation recovery, visibility rearming, portrait/mobile touch wake,
  missing-file fallback, and blocked-autoplay fallback. Four further cases
  verify mixed pointer/key holds, real two-finger CDP touch, repeated stall
  events without frame progress, and continued buffered playback during network
  stalls. The original wake target stays mounted until all gestures release.
- Real Express video HEAD returns 200/video/mp4; byte ranges return 206 with
  correct Content-Range. Invalid ranges return 416.
- Five screenshots were visually inspected, including 1920×1080, 1080×1920,
  390×844, and static fallback. They and `results.json` are ignored under
  `output/playwright/attract/`.

The audit used a temporary database and two synthetic generations, without
paid API calls or real emails. Production activation requires the usual server
pull/rebuild and a kiosk browser reload.

## 13 November 2026 — duplicate-character correction

A client-supplied thumbnail shows one male visitor and two similar Kartini
figures. The original capture and production request receipt are unavailable
locally, so the precise incident cause has not been established. The audit
confirmed that five revised characters sent two human-bearing views (portrait
and body), and that valid image output was published without a visual cast check.

All seven characters now send exactly three images: visitors, one primary
character reference, and the chosen background. Body assets remain for UI/source
provenance. A mandatory, separate vision assessment checks count, duplicate or
missing visitors, exactly one selected avatar, and extra people before any result
file or public row is created. Original museum exhibits are explicitly excluded
from living cast. Rejection or uncertainty returns 422; unavailable/malformed
validation returns 502. Neither path publishes QR/download/gallery/email access,
regenerates automatically, or falls back to another image generator. Failed
request receipts replay the failure. Generation-provider fallback on an initial
provider error remains unchanged.

Validation adds one text/vision API request using the same provider key. Default
models are `google/gemini-2.5-flash` through OpenRouter and `gemini-2.5-flash`
direct. Models/timeouts are configurable through Compose and environment files.
New manifests record only the references actually sent and the passed cast
receipt. Existing results and source/production images were not deleted.

Verification: 62/62 Node tests passed across the reference suite (3), API/vision/
gallery/email/result/runtime suites (37), and publication/catalog/domain/receipt/
session suites (22). `npm run check` passed: 36 production assets, hashes and
ratios valid; Vite build successful. The tests include all seven characters,
both styles, all three generation transports, default validator wiring with
simulated responses, duplicate-avatar rejection, timeout/malformed fail-closed
behavior, no publication during pending validation, and idempotent replay.

No paid generation/vision request or real email was sent. These tests establish
input routing and publication behavior, not real visual accuracy or historical
likeness. Model validation can miss errors or reject valid results. Live
acceptance with one to four visitors is still required after deployment.
This correction is in the local working tree and has not been deployed to VPS.

Tanggal pemeriksaan awal: 22 Oktober 2026.

## Tombol Mulai Foto dan variasi foto berjalan — 9 November 2026

- Tombol utama beranda memakai teks **Mulai Foto**.
- Strip berjalan memakai thumbnail galeri publik terbaru dan dilengkapi
  referensi tujuh tokoh bila foto galeri masih sedikit, diselingi kesembilan
  lokasi vintage. Seluruh frame ikut putaran, bukan hanya gambar pertama
  dari tiga kelompok. Foto orang ditampilkan utuh tanpa crop wajah.
- URL galeri beranda hanya menerima endpoint thumbnail publik; token PNG
  privat tidak dirender. Galeri kosong/gagal tetap menampilkan tokoh dan latar.
  Preferensi reduced motion menghentikan animasi.
- Cek aset dan build produksi lulus. Audit beranda lulus pada 1366×768,
  1080×1920 dan 390×844: tombol, galeri terisi/kosong, tujuh portrait, sembilan
  latar, putaran melewati tiga kartu, reduced motion, semua gambar termuat,
  tanpa overflow/error browser, serta tidak menampilkan token unduh privat.
  Sembilan screenshot dan JSON tersimpan di `output/playwright/home/`.

## Sembilan lokasi dengan nuansa Vintage/Warna — 9 November 2026

- Delapan belas JPG latar terbaru dipindahkan ke
  `assets/sources/backgrounds/{vintage,warna}/{id}.jpg`. SHA-256 sebelum/sesudah
  pemindahan identik. Empat dokumen panduan asli disimpan tanpa perubahan byte
  di [docs/asset-guidance](docs/asset-guidance/README.md), bersama catatan nama
  sumber dan hash. Aplikasi tidak bergantung pada folder kiriman.
- Kesembilan lokasi tersedia dalam dua nuansa di manifest `src/backgrounds.js`:
  gerbang utama, pendopo, aula berkolom, ruang utama, ruang Kartini mengajar,
  ruang keluarga, ruang makan keluarga, Taman Sari, dan dapur 1900-an. Katalog
  memetakan 16 aktivitas ke lokasi tersebut, dengan preview dan input provider
  berasal dari aset nuansa yang sama. Set aktif berisi 36 berkas produksi.
- Vintage menjadi default sesi baru. Kontrol Vintage/Warna berada di layar
  tempat; pilihan dipertahankan saat refresh dan ditampilkan pada konfirmasi
  serta hasil. Lima pasangan wajah/tubuh terpilih tetap dipakai; Adhiningrat
  dan Soesalit tetap memakai empat WebP sebelumnya.
- Rebuild mempertahankan sumber JPG, tidak mengedit patung/diorama, serta
  menghasilkan WebP maksimal lebar 1920 tanpa crop, stretch atau upscale.
  Semua Vintage berukuran sumber 2752×1536; empat sumber Warna 1376×768 dan
  lima lainnya 2752×1536. Manifest merekam hash sumber dan produksi. Sepuluh
  WebP referensi tokoh hasil rebuild identik byte dengan versi sebelumnya.
- `backgroundStyle` divalidasi API: `vintage` atau `warna`, default `vintage`;
  nilai lain ditolak dengan `400 BACKGROUND_STYLE_INVALID` sebelum provider.
  Nuansa masuk fingerprint retry. SQLite menyimpan nuansa serta snapshot tokoh,
  lokasi, ID/hash aset dan jumlah opsional bersama hasil.
- Prompt meminta mempertahankan arsitektur, furnitur, tulisan dan koleksi;
  patung, diorama dan foto pajangan tetap benda mati. Warna memakai warna alami,
  Vintage memakai warna hangat ringan tanpa menggelapkan wajah. Provider
  diminta 16:9 sesuai sumber lebar sekitar 1,79:1; output A5 tetap 1240×874 dari
  panduan belum diterapkan.
- Rebuild, pemeriksaan hash sumber/produksi, dimensi/rasio, kesamaan sepuluh
  WebP tokoh, build, dan **42 tes Node lulus**. Pemeriksaan API/akhir sesi
  diulang setelah perbaikan metadata hasil lama: **11 tes lulus**. Hasil lama
  tanpa manifest tetap dapat diunduh, dengan label netral tanpa menebak ID
  background terbaru. Hash input latar diperiksa sebelum panggilan provider.
- Audit browser lulus pada 1366×768, 1080×1920, dan 390×844: **96 pemilihan
  adegan** (16 aktivitas × dua nuansa × tiga ukuran), 42 pemeriksaan tokoh/nuansa,
  refresh/back, pembatalan receipt lama saat mengganti nuansa, semua gambar
  termuat, dan nol error browser. Dua alur foto lengkap memakai API/provider
  simulasi (Vintage/1 pengunjung dan Warna/4 pengunjung); caption, nuansa serta
  ID aset tetap benar setelah refresh hasil. Ada 28 screenshot dan JSON di
  `output/playwright/revisions/`. Layout juga diperiksa visual.
- Folder kiriman `revisi_baru` sudah dihapus setelah 18 JPG dan empat DOCX
  dipindahkan dengan verifikasi hash. Delapan WebP lama, delapan PNG sumber
  lama dan satu prompt cleanup yang tergantikan ikut dihapus. Sumber baru,
  referensi tokoh, dokumen panduan, dan hasil pengunjung tetap tersedia.
- Batas implementasi: jalur aktif masih generasi/edit seluruh adegan.
  Segmentasi, mask, komposit deterministik, deteksi jumlah otomatis, persetujuan
  kurator, kontrol consent/penghapusan khusus dan efek pinggir kertas belum
  dibuat. Hash sumber tidak membuktikan piksel background atau wajah hasil AI
  tetap identik. Thumbnail galeri tetap publik; token PNG tetap privat dan
  singkat sesuai perilaku aplikasi saat ini.
- Belum ada uji AI nyata 1–4 pengunjung untuk menilai kemiripan, jumlah orang,
  busana, proporsi, arsitektur, diorama dan hasil kedua nuansa. Pemeriksaan
  simulasi tidak dapat dianggap memenuhi acceptance test visual tersebut.

## Referensi wajah dan latar vintage awal — 9 November 2026 (historis)

Bagian ini mencatat paket delapan latar awal sebelum penggantian oleh sembilan
pasangan Vintage/Warna di atas. Path, dimensi dan hasil tes di bagian historis
ini bukan kontrak atau bukti validasi paket latar terbaru.

Pembersihan sesudah revisi menghapus 214 berkas aset publik yang tidak dirujuk
serta 19 gambar alternatif revisi dan enam berkas metadata `.DS_Store` dari
`0_Revisi` (sekitar 381 MiB). Katalog tetap memiliki 26 aset produksi; sepuluh
JPG dan tujuh PNG sumber revisi beserta PNG ruang mengajar bersih tetap cukup
untuk rebuild. Script preview lama ikut dihapus. Hasil pengunjung/galeri dan
konfigurasi server tidak menjadi sasaran pembersihan ini.

- Lima tokoh (Kartini, Sosrokartono, Kardinah, Roekmini, Sosroningrat) memakai
  masing-masing satu acuan wajah utama dan satu acuan tubuh terpilih; referensi
  Adhiningrat dan Soesalit tetap. Sepuluh sumber JPG berada di
  `assets/sources/characters/{id}/face.jpg` dan `body.jpg`. WebP produksinya
  terintegrasi di folder masing-masing tokoh sebagai `reference-2026-11.webp`
  dan `body-2026-11.webp`.
- Delapan latar vintage teroptimasi menggantikan input lingkungan dan preview
  tempat. Ruang mengajar dibersihkan dari patung manusia memakai built-in
  `image_gen`. Delapan PNG sumber dan prompt edit ruang mengajar berada di
  `assets/sources/backgrounds/vintage/`; WebP yang dipakai aplikasi berada di
  `public/assets/backgrounds/vintage/`. Rebuild tidak bergantung pada folder
  kiriman revisi atau output sementara, dan tidak menyimpan salinan produksi
  paralel di folder revisi.
- Gemini dan kedua jalur OpenRouter mengirim foto pengunjung, wajah utama,
  tubuh tokoh yang sama bila tersedia, lalu lingkungan. Tes membandingkan byte
  input, urutan, label, dan kegagalan aman saat salah satu aset hilang.
- Prompt menegaskan prioritas wajah utama, hanya satu tokoh, lingkungan sesuai
  referensi, dan vintage hangat tanpa mengaburkan wajah. Rasio sumber dipertahankan;
  output tetap 3:2 dengan penyesuaian tepi, bukan peregangan.
- Pemilihan tempat tidak lagi membaca `characterIds` yang tidak ada pada adegan
  khusus. Kembali dari kamera menuju tempat dengan pilihan tersimpan. Beranda
  portrait/mobile diperbaiki agar gambar tidak menutupi judul/tombol.
- Validasi sesudah penataan ke direktori utama: `npm run assets:revisions`,
  `npm run check`, dan
  **37 tes Node lulus**. Audit revisi lulus pada
  1366×768, 1080×1920, dan 390×844: **48 pemilihan tempat**, ketujuh tokoh di
  setiap ukuran, refresh/back, semua gambar termuat, nol error browser, dan satu
  alur kamera hingga hasil simulasi. Ada 17 screenshot serta JSON di
  `output/playwright/revisions/`; ulangi dengan `npm run audit:revisions`.
- Seluruh 37 berkas sumber/produksi/prompt yang dipindahkan memiliki hash
  identik dengan sebelum pemindahan, termasuk sesudah rebuild. Folder kiriman
  revisi lama, folder produksi revisi terpisah, dan folder sumber output
  sementara telah dihapus setelah kosong. Server lokal dimulai ulang memakai
  path utama; 26 aset katalog dan favicon berhasil dimuat melalui HTTP.
- Batas verifikasi: kamera, AI, dan SMTP pada tes memakai simulasi. Belum ada
  generasi AI nyata untuk menilai peningkatan kemiripan dan belum deploy ke VPS.
  Referensi aset dan prompt lengkap: [docs/reference-backgrounds.md](docs/reference-backgrounds.md).

## Beranda, urutan pilihan, dan batas grup — 27 Oktober 2026

- Beranda dirapikan menjadi dua kolom: teks, empat logo dengan urutan yang sama,
  dan ilustrasi gerbang di kiri; galeri hasil terbaru di kanan.
- Galeri beranda menampilkan maksimal delapan foto dan bergulir otomatis secara
  looping. Reduced motion menghentikan pengguliran otomatis.
- Alur kiosk sekarang **Tokoh → Tempat → Foto → Cek foto → Hasil QR**. Pilihan
  tempat memakai metadata `sceneIds` dari tokoh yang dipilih, dan tidak ada
  pilihan otomatis pada sesi baru.
- Jumlah pengunjung bersifat opsional, tidak menghitung tokoh, dan dibatasi
  maksimal empat pilihan manual: 1, 2, 3, atau 4. Opsi `Ikuti foto` tetap
  tersedia untuk menyerahkan acuan jumlah kepada model.
- Validasi terakhir: build produksi lulus, 29 tes Node lulus, serta 18 skenario
  browser lulus dengan 22 screenshot pada desktop dan perangkat portrait.

## Setup domain dengan perintah pendek — 23 Oktober 2026

`bash deploy/domain.sh` memasang `fotokartinirembang.com` melalui gateway Caddy
yang sudah memiliki host port 443. DNS harus mengarah ke VPS. Setup menemukan
mount/jaringan secara otomatis, mempertahankan site lama, membuat override
Compose persisten untuk jaringan dan URL QR, memvalidasi Caddy sebelum perubahan,
menunggu app healthy, reload, serta memverifikasi HTTPS utama/www. Kegagalan
memicu percobaan rollback. Backup lokal tidak masuk Git.

Sepuluh unit test Python lulus, termasuk idempotensi dan kegagalan validasi,
app, reload, serta HTTPS; dipanggil sebagai satu tes dalam suite Node.
Total **29 tes Node lulus**. Docker Compose CLI memverifikasi hasil merge
override dengan konfigurasi dummy tanpa kredensial. Caddy nyata dan penerbitan
sertifikat belum dijalankan dari Mac; hasil VPS menunggu eksekusi pengguna.

## Perbaikan startup Docker — 23 Oktober 2026

Commit audit sebelumnya menambah import `src/config.js` pada server, tetapi
Docker runtime hanya menyalin `src/data.js`. Build berhasil sementara startup
gagal karena modul hilang. Dockerfile kini menyalin kedua modul dan menjalankan
import server sebagai user `node` pada final image; build gagal bila dependency
runtime belum lengkap. Tes regresi menyusun direktori terisolasi berdasarkan
daftar COPY Dockerfile, memverifikasi import berhasil, lalu mereproduksi
`ERR_MODULE_NOT_FOUND` saat config dihapus. Total **28 tes otomatis lulus**.
Docker daemon lokal tidak berjalan, sehingga build/container Linux dan health
VPS setelah deploy belum diverifikasi. Audit browser sebelumnya tetap terpisah
dari pemeriksaan packaging runtime ini.

## Audit menyeluruh, pemulihan refresh, dan grup besar — 23 Oktober 2026

Laporan lengkap: [docs/AUDIT_2026-10-23.md](docs/AUDIT_2026-10-23.md).
Ringkasan browser: `docs/audit-2026-10-23-results.json`.

- Refresh memulihkan langkah, pilihan, jumlah, foto konfirmasi, proses generasi,
  hasil QR, serta galeri/detail pada tab yang sama. Countdown kamera tidak
  mengambil foto otomatis setelah refresh. Deadline QR/grace tidak dimulai ulang.
- Perpanjangan QR hanya sekali, 15 detik lalu langsung home tanpa pop-up ulang;
  status tersimpan di server dan tetap berlaku setelah refresh. Keterangan hasil
  mengikuti tokoh/tempat terpilih. Unduhan PNG dan lampiran JPG memakai nama
  `photobooth_kartini_{nomor_unik}` yang sama, tanpa token QR.

- Metadata per tab memakai sessionStorage dan foto sumber memakai IndexedDB.
  Sesi baru/timeout membersihkan metadata; cache foto mempunyai cutoff 20 menit.
  Cache hilang/diblokir kembali ke kamera, sedangkan sessionStorage diblokir
  memulai home. Tab baru tidak mengambil alih sesi tab lain.
- Status SQLite + ID/fingerprint generasi memungkinkan recovery tanpa mengulang
  provider pada retry/refresh request yang sama. Restart tidak auto-regenerate.
- Pada audit historis, pilihan manual sempat diperluas dari 1–4 menjadi 1–20.
  Implementasi aktif sekarang dibatasi kembali ke 1–4 sesuai batas konsistensi
  wajah. Semua 21
  kombinasi tokoh/tempat diuji. Konkurensi saat cooldown dan token admin Unicode
  juga diperbaiki. Status email yang sudah antre/sent dipulihkan setelah refresh.
- `npm run check`, syntax server/session/runner, `git diff --check`, dan **27 tes
  otomatis** lulus. Termasuk matriks jumlah, validasi negatif, input provider,
  idempotensi, restart, rate limit, persistence, galeri, QR, email, dan admin.
- **19 skenario browser** lulus, dengan **25 screenshot** pada empat ukuran.
  Grup 1/3/4/6/8 masing-masing diuji manual dan tanpa jumlah; refresh pada setiap
  langkah; hash foto konfirmasi sebelum/sesudah refresh sama. Negatif mencakup
  kamera ditolak/hilang/tidak dijawab/terputus, storage diblokir/rusak, cache
  hilang, provider gagal, respons generasi hilang, jaringan status gagal,
  galeri gagal/JSON invalid/retry, dan penanganan batas waktu.
- VPS dicek read-only: health 200/ok dan galeri maksimal delapan. Patch refresh
  belum dideploy oleh agen. SMTP produksi belum aktif.

**Batas verifikasi:** kamera, provider AI, dan SMTP memakai simulasi. Tidak
menjalankan generasi AI berbayar/email nyata. Belum ada face detector atau
validator jumlah/identitas pada hasil. Foto gelap, wajah tertutup/terpotong,
wajah kecil pada grup besar, dan ketepatan jumlah AI tetap merupakan P1 terbuka
untuk uji generasi nyata, bukan skenario yang dinyatakan lulus di audit ini.

## Galeri delapan foto, detail foto, dan loading persegi panjang — 23 Oktober 2026

Galeri dibatasi delapan hasil terbaru di API dan UI. Thumbnail dapat disentuh
untuk membuka foto utuh pada pop-up detail dengan tombol ×. Detail tetap memakai
thumbnail publik tanpa membocorkan token unduh master PNG. Fokus keyboard kembali
ke thumbnail saat detail ditutup; galeri di belakangnya tidak dapat diinteraksi.
Loading memakai bingkai persegi panjang dengan `object-fit: contain`, tanpa
lingkaran, dan mempertahankan seluruh foto pengunjung.

Verifikasi:

- `npm run check`, syntax server, `git diff --check`, dan enam belas tes otomatis
  lulus. Tes baru membuktikan batas delapan hasil terbaru yang memenuhi syarat,
  permintaan melebihi batas, nilai limit invalid/pecahan, serta pengecualian
  foto privat, fallback, dan kedaluwarsa.
- Dua puluh empat tampilan pada 1920×1080, 1366×768, 1080×1920, dan 390×844 lulus
  memakai kamera/provider simulasi: maksimum delapan meskipun payload berisi
  dua belas, foto detail yang tepat dan utuh, tombol ×, Escape bertahap,
  pemulihan fokus/scroll, foto empat orang pada loading persegi panjang, dan
  akhir sesi QR ketika detail galeri sedang terbuka.
- Tidak ada gambar rusak atau overflow horizontal; kiosk muat tanpa scroll.
  Tidak menjalankan generasi berbayar atau mengirim email nyata.

## Referensi tanpa orang, foto grup pada loading, dan akhir sesi QR — 23 Oktober 2026

Latar generasi membatik dan ruang gagasan kini memakai plate tanpa orang hasil
edit built-in imagegen. Aset asli dan ilustrasi kartu tetap menjadi pustaka;
asal aset dan prompt tersimpan di `docs/reference-backgrounds.md`. Prompt bersama
untuk Gemini/OpenRouter membatasi semua orang pada pengunjung di foto sumber
ditambah tepat satu tokoh yang dipilih. Jumlah kosong tidak diubah menjadi satu.
Referensi wajib yang hilang ditolak tanpa mengganti dengan gambar promosi.

Loading mempertahankan lingkaran, tetapi seluruh foto ditampilkan dengan ukuran
yang mengikuti rasio asli sehingga orang di ujung foto grup tidak terpotong.
Saat QR habis, pop-up memberikan sepuluh detik untuk lanjut atau keluar.
Lanjutkan mengaktifkan token lagi selama lima belas detik lewat server;
permintaan berulang tidak menambah waktu berlipat. Retensi tidak diperpanjang.

Verifikasi:

- Lima belas tes otomatis lulus, termasuk urutan tiga input dan prompt semua
  latar pada Gemini, OpenRouter images, serta OpenRouter chat; referensi wajib
  hilang; masa aktif/grace QR, klik ganda, sesi lama, retensi, dan email setelah
  perpanjangan. Provider generasi dan SMTP memakai simulasi.
- Enam belas tampilan pada 1920×1080, 1366×768, 1080×1920, dan 390×844 lulus:
  foto empat pengunjung utuh pada lingkaran, countdown tujuh detik, pop-up
  sepuluh detik, perpanjangan lima belas detik dengan unduh HTTP kembali 200,
  auto-reset, keluar langsung, fokus keyboard, dan reset pilihan manual.
- Uji tambahan 1366×768 lulus untuk koneksi perpanjangan gagal lalu retry,
  pembatalan request saat keluar, dan pemulihan scroll setelah pop-up ditutup.
- `npm run check`, syntax server, dan `git diff --check` lulus.

Latar kosong telah diperiksa visual. Tidak menjalankan generasi pengunjung
berbayar atau mengirim email nyata. Tidak ada detektor wajah atau validator
jumlah hasil otomatis; konsistensi wajah/jumlah tetap perlu diuji lewat sesi
generasi baru di VPS setelah deploy.

## Hitung mundur kamera tujuh detik — 23 Oktober 2026

Browser dengan kamera simulasi memverifikasi angka awal 7, masih berada di
kamera pada detik ketiga dan keenam, lalu mengambil foto pada detik ketujuh.
Ambil ulang memulai dari 7 dan kembali ke tokoh membatalkan pengambilan.
`npm run check` dan `git diff --check` lulus. Deteksi wajah otomatis belum
ditambahkan pada revisi ini.

## Beranda slideshow, konfirmasi, loading, QR, dan galeri — 23 Oktober 2026

- Beranda landscape terbagi dua sama lebar, gambar penuh tinggi layar di kanan,
  berganti di antara tujuh ilustrasi setiap enam detik. Caption dihapus.
- Foto tokoh di konfirmasi memakai posisi crop atas agar wajah terlihat; gambar
  tidak menyusut dan nama panjang boleh membungkus tanpa overflow.
- Enam variasi judul dan teks loading berganti setiap lima detik, tanpa persentase
  atau klaim tahap internal provider. Hitung mundur QR hijau dan bold.
- Tombol galeri diperjelas pada beranda/hasil. Backend kini memasukkan Gemini
  dan OpenRouter; migrasi sekali memperbaiki penandaan hasil OpenRouter lama.

Verifikasi: 32 tampilan pada 1920×1080, 1366×768, 1080×1920, dan 390×844 dengan
kamera/API simulasi lulus, termasuk slideshow, enam teks loading, nama panjang,
crop Sosrokartono, warna QR, galeri terisi/kosong/gagal/retry dari beranda dan
hasil, serta reset pilihan manual. Tidak ada gambar rusak atau overflow
horizontal; kiosk tetap muat tanpa scroll. Sebelas tes `npm test`,
`npm run check`, syntax server, dan `git diff --check` lulus. Tes backend
mencakup thumbnail kedua provider, hasil OpenRouter baru, pemulihan hasil lama,
retensi, fallback tersembunyi, dan visibilitas setelah restart. Tidak ada
generasi berbayar atau pengiriman email nyata.

## Preview tempat dan pilihan manual — 23 Oktober 2026

Kartu tempat memakai WebP dari PNG sumber utuh di `scene-previews`, sehingga
bagian blur pada referensi AI tidak muncul di pratinjau. Referensi generasi
tetap terpisah. Tempat dan tokoh kosong pada setiap sesi baru; tombol lanjut
nonaktif sampai pengunjung memilih. Kembali ke langkah sebelumnya tetap
mempertahankan pilihan yang dibuat pengunjung.

Verifikasi dengan kamera/provider simulasi:

- 40 tampilan pada 1920×1080, 1440×900, 1366×768, 1080×1920, dan 390×844:
  gambar termuat, tanpa overflow horizontal, kiosk muat tanpa scroll.
- Pilihan awal kosong, status tombol lanjut, pilihan saat kembali, payload
  ID yang dipilih, alur hasil/QR, retry, dan reset sesi lulus.
- `npm run check`, sembilan tes `npm test`, dan `git diff --check` lulus.
- Tidak menjalankan generasi AI berbayar atau mengirim email nyata.

## Email foto opsional dari VPS — 23 Oktober 2026

Halaman hasil/QR menyediakan formulir satu alamat email secara opsional.
Permintaan yang diterima masuk antrean SQLite, diproses worker di VPS, dan
mengirim JPG sebagai lampiran. PNG asli tetap tersedia lewat QR. Ketersediaan
email mengikuti konfigurasi SMTP; jika belum diisi, QR/unduh tetap berfungsi.
Contoh `.env`, environment Compose, dan perintah `npm run email:verify` tersedia.

Verifikasi:

- Sembilan tes otomatis (`npm test`) lulus: format email/header injection,
  validasi token aktif, MIME/JPEG attachment, idempotensi, satu alamat per foto,
  job setelah QR berakhir, pemulihan restart, retry maksimal tiga percobaan,
  status belum pasti setelah timeout, kuota, SMTP nonaktif, dan API privat.
- Browser dengan kamera/API simulasi: formulir dan status sukses dicek pada
  1920×1080, 1440×900, 1366×768, 1080×1920, dan 390×844. Kiosk muat tanpa scroll;
  mobile scroll alami, tanpa overflow horizontal. Opsi nonaktif juga diperiksa.
- `npm run check`, syntax server, `git diff --check`, dan validasi Compose dengan
  `.env.docker.example` lulus.
- Tidak ada email nyata yang dikirim. Autentikasi SMTP, izin alamat From,
  penerimaan inbox/spam, dan lampiran pada email nyata masih memerlukan akun
  SMTP yang diisi operator di VPS dan satu uji kirim ke alamat operator.

Email penerima tidak masuk galeri/buku tamu, tidak dicetak di log SMTP, dan ikut
terhapus saat retensi foto berakhir. Status `sent` berarti SMTP menerima pesan,
bukan bukti inbox delivery. SMTP timeout ambigu tidak otomatis diulang.

## Pilihan jumlah opsional — 23 Oktober 2026

Layar kamera menyediakan pilihan "Ikuti foto", 1, 2, atau 3 pengunjung. Default
"Ikuti foto" tidak mengirim angka dan bukan deteksi wajah otomatis. Jumlah yang
dipilih tidak termasuk tokoh, ditampilkan di konfirmasi, dipertahankan saat
ambil ulang/retry, dan direset pada sesi baru. Nama/gender tetap tidak diminta.
Backend menerima `people` tanpa `guests`; angka menjadi batasan prompt AI dan
tidak menghasilkan row buku tamu.

Verifikasi dengan kamera/provider simulasi:

- Browser 1366×768 dan mobile 390×844: pemilihan jumlah atau melewatinya,
  konfirmasi, ambil ulang, payload multipart, hasil QR, dan reset lulus.
- Kamera desktop muat tanpa scroll; kedua ukuran tanpa overflow horizontal.
- API menerima tanpa jumlah maupun 1–4; menolak 0, 5, negatif, pecahan, teks,
  string kosong, serta data tamu legacy yang tidak cocok.
- Prompt provider sesuai jumlah yang dipilih. Tidak ada record tamu palsu.
- `npm run check`, syntax server, dan `git diff --check` lulus.

Belum dilakukan pengujian generasi AI berbayar/perangkat fisik pada revisi ini.

## Revisi alur tanpa formulir — 23 Oktober 2026

Alur historis: **Tempat → Tokoh → Foto → Cek foto → Hasil QR**. Implementasi aktif
sekarang memakai **Tokoh → Tempat → Foto → Cek foto → Hasil QR**. Pemilihan tempat dan
tokoh berada di layar terpisah. Form nama, jumlah pengunjung, dan jenis kelamin
dihapus, termasuk state dan field multipart dari kiosk. Prompt meminta model
mempertahankan seluruh orang dalam foto sumber beserta jumlah dan urutannya.
API menerima request tanpa metadata pengunjung dan tidak membuat data buku tamu
palsu; validasi payload lama tetap berlaku bila client lama mengirim metadata.

Verifikasi dengan kamera/provider simulasi:

- 30 tampilan pada 1920×1080, 1440×900, 1366×768, 1080×1920, dan 390×844: tidak
  ada gambar rusak atau overflow horizontal; layar kiosk muat tanpa scroll.
- Pemilihan tempat → tokoh → kamera → konfirmasi → hasil berjalan tanpa input.
- Payload browser hanya membawa foto, ID tempat, dan ID tokoh; pilihan tetap
  benar setelah berpindah layar. Retry generasi dan reset sesi berhasil.
- Seluruh 21 kombinasi tokoh/latar diterima backend tanpa metadata tamu;
  provider menerima tiga reference yang sesuai, prompt tanpa jumlah palsu, dan
  database mencatat nol row buku tamu.
- `npm run check`, `node --check server/index.js`, dan `git diff --check` lulus.

Pengiriman email masih berupa rancangan di README, belum menjadi fitur aktif.
Belum dilakukan generasi AI berbayar atau tes perangkat fisik pada revisi ini.
Bagian berikut merekam revisi sebelumnya.

## Revisi UI/UX kiosk — 23 Oktober 2026

- Header dihapus; empat logo digabung ke area pembuka. Lebar konten maksimum
  1760 px, tombol utama 60–78 px, teks utama dan area kamera diperbesar.
- Adegan dan tokoh digabung dalam satu layar. Jumlah orang dan data tamu
  digabung dalam satu layar. Konfirmasi/ambil ulang tetap ada sebelum generasi.
- Indikator menunjukkan empat langkah dengan nama, bukan enam titik tanpa label.
- Tujuh tokoh tersedia, termasuk Adipati Ario. Path thumbnail, reference AI,
  background, dan logo mengikuti folder baru. Prompt Soesalit mengikuti
  referensi anak. PNG dan pustaka referensi asli tidak dihapus oleh revisi ini.
- Nama, lokasi, dan prompt adegan mengikuti gambar baru: Membatik Bersama
  di halaman museum dan Ruang Gagasan di ruang belajar. ID adegan lama tetap
  dipakai agar metadata arsip tetap konsisten.
- Tombol ambil foto diberi label. Countdown menggunakan tiga detik penuh.
  Tombol aktivasi kamera tampil ketika kamera belum siap.
- QR diperbesar menjadi 160–220 px sesuai viewport. Screen baru kembali ke
  posisi scroll paling atas. Portrait dan mobile memakai susunan responsif.

Verifikasi revisi:

| Pemeriksaan | Hasil |
| --- | --- |
| `npm run check` | Lulus: validasi 21 file katalog, relasi tokoh/adegan, dan production build. |
| Browser 1920×1080, 1440×900, 1366×768 | Enam tampilan pada setiap ukuran muat tanpa scroll; tidak ada gambar rusak/overflow horizontal. |
| Browser portrait 1080×1920 | Enam tampilan muat; pilihan tokoh disusun empat kolom dan flow satu kolom. |
| Browser mobile 390×844 | Enam tampilan tanpa overflow horizontal; konten panjang dapat di-scroll. |
| Alur kamera simulasi | Lulus dari mulai, memilih tokoh/latar, validasi data kosong, tiga pengunjung, countdown, ambil ulang, sampai hasil QR dan reset. |
| Retry API simulasi | Galeri gagal → retry berhasil; generasi gagal → data/foto tetap ada → retry berhasil. |
| Reset sesi | Nama dibersihkan, jumlah kembali satu, dan tokoh kembali Kartini. |
| Backend dengan provider simulasi | Seluruh 21 kombinasi dari tujuh tokoh × tiga latar diterima; payload mengandung foto pengunjung, reference tokoh yang dipilih, dan background yang dipilih. |

Pemeriksaan browser memakai kamera dan respons generasi simulasi. Revisi ini
belum diuji dengan kamera/printer fisik atau generasi AI berbayar.

Catatan di bawah merekam pemeriksaan versi sebelumnya; alur dan lokasi aset
saat ini mengikuti revisi di atas.


## Kesimpulan

Alur pengunjung, validasi input, kamera wajib aktif, privasi hasil, layout kiosk,
dan OpenRouter image generation sudah melewati smoke test. Penerimaan akhir tetap
membutuhkan satu tes kamera dan QR dari perangkat nyata setelah deploy.

## Skenario utama yang diuji

| ID | Skenario | Hasil |
| --- | --- | --- |
| HP-01 | Beranda → pilih adegan → pilih tokoh → jumlah orang → data tamu | Lulus. State berpindah sesuai urutan PRD. |
| HP-02 | Satu, dua, dan tiga tamu dengan nama serta gender masing-masing | Lulus. Form dibuat sesuai jumlah dan payload divalidasi server. |
| HP-03 | Masuk ke kamera | Lulus secara UI. `getUserMedia()` dipanggil saat layar kamera mount; stream dihentikan saat keluar. |
| HP-04 | Izin kamera tidak tersedia, ditolak, atau prompt menggantung | Lulus secara UI. Pesan ramah muncul setelah 8 detik; kamera wajib aktif dan pengunjung diarahkan mengaktifkan ulang kamera. |
| HP-05 | Capture kamera → konfirmasi | Lulus. Hasil capture JPEG sementara, preview, adegan, tokoh, dan data tamu tetap tampil; tidak ada jalur upload file di kiosk. |
| HP-06 | Generate gagal | Lulus. Foto dan form dipertahankan, layar kembali ke konfirmasi, tombol berubah menjadi “Coba lagi”. |
| HP-07 | Mulai sesi baru setelah gagal/selesai | Lulus. State, kamera, request generate, dan object URL foto dibersihkan. |
| HP-08 | Galeri berhasil/gagal | Lulus. Modal dapat dibuka/tutup; error API ditampilkan sebagai pesan lokal dengan retry. |
| HP-09 | Desktop 1440×900 dan 1920×1080 | Lulus. Tinggi dokumen sama dengan viewport sehingga tidak ada scroll antar layar. |
| HP-10 | Mobile 390×844 | Lulus. Layout tetap responsif dan scroll natural saat konten lebih tinggi dari viewport. |

## Negative scenario

| ID | Kondisi | Respons yang diverifikasi |
| --- | --- | --- |
| NG-01 | Nama atau gender tamu kosong | UI menahan perpindahan dan menampilkan pesan validasi. |
| NG-02 | Jumlah tamu tidak sama dengan array tamu | API `400 GUESTS_INVALID`. |
| NG-03 | Payload foto tidak valid atau MIME bukan gambar | API `415 UPLOAD_INVALID`/`400 PHOTO_INVALID`; UI kiosk tidak menyediakan upload file. |
| NG-04 | Foto tidak ada/rusak/resolusi melewati batas | API menolak dengan error yang aman dan tidak menyimpan hasil. |
| NG-05 | Adegan atau tokoh tidak cocok | API `400 CONFIG_INVALID`. |
| NG-06 | OpenRouter saldo/rate limit bermasalah | API `402 OPENROUTER_PAYMENT_REQUIRED` atau `429 OPENROUTER_RATE_LIMITED`, retryable. |
| NG-07 | Provider gagal selain quota | API `502 GEMINI_GENERATION_FAILED`; UI kembali ke konfirmasi. |
| NG-08 | Galeri/API mengembalikan HTML atau JSON invalid | Modal menampilkan “Galeri tidak dapat dimuat. Coba lagi.”, bukan error browser mentah. |
| NG-09 | Token download tidak ada atau kedaluwarsa | API `404`/`410`; token berhenti bekerja setelah 60 detik, sementara master PNG, thumbnail, dan record tetap tersimpan sampai masa retensi. |
| NG-10 | Hasil database gagal disimpan setelah file ditulis | File master/thumbnail sementara dibersihkan untuk mencegah orphan disk. |

## Bukti pemeriksaan

- `node --check server/index.js` berhasil.
- `npm run build` berhasil dengan Vite.
- Smoke test HTTP dengan generator mock menghasilkan `200`, `provider: gemini`,
  URL download PNG private, token TTL 60 detik, dan item galeri hanya berisi `thumbnailUrl`.
- Uji OpenRouter nyata dengan `openai/gpt-image-2.5-flare` menghasilkan PNG valid
  1536×1024 setelah prompt identity-lock dan parameter `quality: high`,
  `background: opaque`, serta `n: 1` diterapkan.
- Smoke test invalid MIME menghasilkan `415 UPLOAD_INVALID`.
- Smoke test jumlah tamu tidak sesuai menghasilkan `400 GUESTS_INVALID`.
- Smoke test quota menghasilkan `429` dengan pesan retry `30 detik` yang benar.
- SQLite sementara diuji untuk cleanup hasil kedaluwarsa dan cleanup file saat
  persistence gagal.
- Pada versi awal, asset aktif memakai WebP. Pada revisi 23 Oktober, katalog
  memakai folder baru dan PNG/JPG sumber yang ditambahkan pengguna tetap disimpan.
- Browser lokal diuji dari beranda sampai konfirmasi, penanganan kamera wajib, modal
  galeri, retry, dan reset sesi.

## Temuan yang masih terbuka

1. **P0 — Kamera fisik dan biaya provider.** OpenRouter `openai/gpt-image-2.5-flare`
   sudah berhasil diuji end-to-end dengan output PNG 1536×1024. Uji kamera fisik,
   saldo, rate limit, dan konsistensi wajah tetap perlu dilakukan di VPS.
2. **P1 — Buku tamu.** SQLite dan export CSV ber-token tersedia. Integrasi
   Google Sheets dan panel admin penuh belum dibuat.
3. **P1 — Reference library.** Referensi tokoh kini memakai crop portrait terpisah
   di `public/assets/tokoh_pahlawan/<folder>/reference.webp`, sementara background memakai asset terpisah di
   `public/assets/backgrounds`. Ini mengurangi orang sampingan ikut terbaca sebagai
   identitas, tetapi model generatif tetap tidak dapat menjamin kemiripan pixel-perfect.
4. **P2 — Print.** Tombol dan print CSS tersedia, tetapi printer fisik museum
   belum diuji.

## Verifikasi akhir di VPS

```bash
cd ~/photobooth-ai-jepara
git pull --ff-only
docker compose config --quiet
docker compose up -d --build
docker compose ps
curl -fsS https://photobooth-jepara.duckdns.org:8443/api/health
curl -sSI http://photobooth-jepara.duckdns.org:8080/api/health | grep -i '^location:'
docker compose logs --tail=100 app caddy
```

`Location` HTTP harus menunjuk ke
`https://photobooth-jepara.duckdns.org:8443/`. Setelah itu lakukan satu sesi
nyata dari kamera sampai QR dibuka dari ponsel, lalu uji lagi dengan kuota
Gemini habis untuk memastikan pesan retry tetap ramah pengguna.

## 18 December 2026 — live verifier proof and staged deployment tools

Following the user's request to use a model proven to respond, one small real
OpenRouter vision request was made with empty 96×96 synthetic frames. Gemini
3.5 Flash-Lite returned HTTP 200 and a valid strict assessment. The application's
quality gate correctly rejected the empty scene with OUTPUT_CAST_REJECTED.
Reported token usage was 5,597 input / 128 output, cost $0.0019991. This proves
the transport/schema path, not visitor likeness. No visitor photo was sent.

Added a readonly generation-ledger CLI for a definitive active-job snapshot
without createApp's startup recovery. Five tests verify zero/active exit codes,
unchanged running receipts, no missing database creation, no schema creation,
and a stable default path. A separate explicit `--live` smoke helper performs
one paid end-to-end run using a public synthetic museum avatar and an isolated
temporary database. It checks the closed-cast receipt, PNG QR download, and
thumbnail without publishing to the production gallery. The helper rejects
invocation without its paid-test opt-in flag.
