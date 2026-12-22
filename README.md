# Photobooth AI Museum R.A. Kartini

A lightweight, museum-first photobooth web app for a 2 GB VPS. Visitors choose a historical figure, then an activity/place on separate screens, capture and confirm a photo, and receive an AI-generated PNG result with a private QR download link. Visitor count can optionally be selected on the camera screen; names and gender are not requested.

## Stack

- React + Vite: responsive single-page experience with no heavy UI framework.
- Express: small server/API layer that keeps provider secrets off the client.
- SQLite: local metadata and guest book storage, suitable for a single museum kiosk/VPS.
- Sharp: validates photos, keeps generated masters as PNG, and creates lightweight WebP gallery thumbnails.
- OpenRouter image generation: configured with `OPENROUTER_API_KEY` and `AI_INFOGRAPHIC_MODEL`/`OPENROUTER_MODEL`; the Docker default is `openai/gpt-image-2.5-flare`. Gemini remains available as a fallback when configured. Production local fallback is disabled so a branded overlay can never be mistaken for an AI result.

## Run locally

```bash
cp .env.example .env
# Add OPENROUTER_API_KEY in .env (server-side only)
npm install
npm run dev
```

Open `http://localhost:5173`.

## Video layar tunggu museum

Setelah **5 menit tanpa interaksi pengunjung**, aplikasi menampilkan video
museum memenuhi layar dan berulang. Sentuhan, klik, ketikan, geser sentuh, dan
roda scroll memperbarui timer. Gerak mouse biasa dan animasi galeri tidak
dianggap aktivitas. Satu sentuhan atau penekanan tombol menutup video dan
mengembalikan beranda; gestur penutup tidak menekan tombol di belakangnya.

Reset sesi pribadi **2 menit** tetap terpisah: pilihan/foto sesi ditinggalkan
dibersihkan dan kamera dimatikan lebih dulu. Reset otomatis ini tidak menunda
batas video lima menit. Proses generasi, pemeriksaan hasil, dan seluruh sesi
hasil/QR (termasuk grace) dilindungi; setelah proses tersebut berakhir, timer
video memperoleh lima menit baru. Video berhenti ketika tab disembunyikan,
dan kembali ke tab memulai lima menit baru.

Audio bawaan video dimatikan agar musik terpisah bisa mengiringinya. Video diputar dengan rasio
utuh (`contain`), tanpa crop atau permintaan fullscreen browser. Jika media
gagal, autoplay ditolak, atau pemutaran menunggu lebih dari 12 detik, layar
menampilkan gerbang/logo museum dan tetap dapat ditutup dengan satu sentuhan.
Komputer kiosk tetap perlu diatur agar tidak tidur/mematikan layar otomatis;
web tidak membangunkan perangkat yang sudah tidur.

- Produksi: `public/assets/videos/museum-kartini-rembang-v1.mp4` (11.4 MB,
  60.243 detik, H.264/AAC, 1280×720, 30 fps).
- Sumber asli: `assets/sources/videos/photobooth-ai-museum-kartini-rembang.mp4`.
  File kiriman di root dipindahkan ke direktori ini setelah verifikasi hash.
- Manifest: `src/attract-video.js`; `npm run check` memeriksa hash MP4 produksi.
  Video hanya di-remux secara lossless dengan metadata di depan agar bisa
  diputar progresif; stream gambar dan audio tidak dikompresi ulang.

File diputar dari aplikasi, tanpa embed atau permintaan YouTube. Sumber asli
tidak ikut Docker; video produksi ikut `public`/build, dengan dukungan HTTP
byte range. Saat mengganti video, gunakan nama versi baru dan perbarui manifest
hash agar cache browser tetap sesuai.

## Musik photobooth

Berkas `public/assets/audio/soundtrack-photobooth-v1.mp3` diputar berulang oleh
satu pemutar. Musik masuk dan mereda selama 0,6 detik, kecuali saat masuk
kamera, ketika musik langsung berhenti. Beranda senyap sampai
pengunjung memilih **Mulai Foto** atau **Lihat Galeri**. Musik berlanjut
dari posisi terakhir supaya pengunjung berikutnya mendapat bagian lagu yang berbeda.

| Layar | Volume aplikasi |
| --- | --- |
| Pilih tokoh, pilih tempat, cek foto, proses AI, hasil dan galeri | 0,20 |
| Kamera dan hitung mundur | 0,00 (hanya bip dan klik) |
| Video layar tunggu saat diputar | 0,12 |
| Beranda, gambar pengganti video atau tab tersembunyi | Senyap |

Sesuaikan speaker museum agar percakapan biasa tetap terdengar di depan kamera.
Setelah membuka ulang browser, petugas bisa mengetuk **Lihat Galeri** lalu
menutupnya untuk mengaktifkan audio sebelum video pertama. Jika browser menolak
pemutaran atau perangkat tidak mendukung pengaturan volume, aplikasi tetap
bisa dipakai tanpa musik. Pengaturan volume dan hash MP3 ada di `src/soundtrack.js`.

## Deploy Docker ke VPS 2 GB

Domain: **https://photobooth-jepara.duckdns.org**. IP VPS yang dituju: **139.190.100.249**.

Panduan lengkap instalasi Docker, deploy, update, backup, dan troubleshooting:
[deploy/README.md](deploy/README.md).

Jika Docker Engine dan plugin Compose sudah terpasang, jalankan di VPS:

```bash
git clone https://github.com/brianwibowo/photobooth-ai-jepara.git
cd photobooth-ai-jepara
cp .env.docker.example .env
chmod 600 .env
nano .env  # Isi GEMINI_API_KEY
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail=50 caddy
```

Port 80 dan 443 VPS sudah dipakai layanan lain. Stack ini memakai HTTP `8080` dan
HTTPS `8443` dengan DNS-01 DuckDNS. URL publik default menjadi
`https://photobooth-jepara.duckdns.org:8443`; QR memakai `PUBLIC_BASE_URL` tersebut.
Isi `DUCKDNS_API_TOKEN` di `.env` agar Caddy dapat menerbitkan sertifikat valid
tanpa membutuhkan port 80/443. Jika service lama bisa menjadi reverse proxy untuk
domain ini, `PUBLIC_BASE_URL` dapat diubah menjadi URL HTTPS standar tanpa `:8443`.
Database dan foto berada di named volume `photobooth-jepara_photobooth_data`,
sehingga tetap ada saat container diperbarui. Jangan jalankan `docker compose down -v`
jika ingin mempertahankan data.

For production on a VPS:

```bash
npm install
npm run build
NODE_ENV=production PORT=8787 PUBLIC_BASE_URL=https://your-domain.example npm start
```

Put Nginx/Caddy in front for HTTPS. The API stores generated files in `data/generated` and SQLite metadata in `data/photobooth.db`. Back up that directory or move the storage adapter to object storage when running multiple instances.

## Kiosk UI dan aset

Alur utama: **Tokoh → Tempat → Foto → Cek foto → Hasil QR**.
Tempat dan tokoh dipilih pada layar terpisah. Nama dan jenis kelamin tidak
diminta. Jumlah pengunjung dapat dipilih secara opsional (1–4) pada layar kamera,
tanpa menghitung tokoh pilihan. Default "Ikuti foto" menyerahkan acuan jumlah ke
model berdasarkan foto. Bila jumlah dipilih, API mengirim angka tersebut sebagai
batasan tanpa membutuhkan data tamu. Hasil AI kemudian diperiksa dengan model
vision sebelum diterbitkan; ini bukan penghitungan wajah deterministik. Konfirmasi foto tetap
tersedia sebelum generasi, termasuk opsi ambil ulang. Header terpisah dihapus;
logo ditempatkan di konten utama. Layout mendukung kiosk landscape dan portrait.
Saat pengunjung menekan **Ambil foto**, angka 7 hingga 1 masing-masing
diiringi satu bip pendek. Bip terakhir sedikit lebih tinggi. Begitu kamera
menghasilkan gambar JPEG, terdengar satu klik dan musik kembali pada layar
cek foto. **Ambil ulang** mengulang urutan ini. Keluar dari kamera, pindah
tab, atau kamera terputus membatalkan hitung mundur. Jika browser memblokir
Web Audio, angka dan pengambilan foto tetap berfungsi. Penghitung QR tetap
visual. Efek kamera dibuat di perangkat oleh `src/camera-sounds.js`.

Pada beranda landscape, teks dan gerbang vintage museum mengisi sisi kiri,
sedangkan foto berjalan mengisi sisi kanan. Foto hasil galeri publik terbaru
diselingi kesembilan lokasi vintage. Foto ketujuh tokoh pilihan melengkapi
galeri yang masih sedikit atau kosong. Pratinjau galeri hanya memakai
thumbnail publik, tanpa token unduh privat. Putaran menampilkan semua gambar
dan berhenti pada preferensi reduced motion. Tombol utama bertuliskan **Mulai Foto**.
Tombol **Lihat galeri** tetap tersedia di beranda dan hasil untuk membuka
delapan hasil AI terbaru.
Teks loading berganti setiap lima detik selama permintaan AI masih berjalan,
tanpa mengklaim persentase atau tahap internal provider. Hitung mundur QR
ditampilkan dengan hijau tebal.

Katalog di `src/data.js` memakai folder berikut di `public/assets`:

- `tokoh_pahlawan`: acuan lima tokoh revisi berada dalam folder tokoh masing-masing
  sebagai `reference-2026-11.webp` (wajah) dan `body-2026-11.webp` (tubuh/pakaian).
  Kartini, Sosrokartono, Kardinah, Roekmini, dan Sosroningrat masing-masing memakai
  satu wajah utama untuk AI serta satu foto tubuh terpilih untuk kartu UI. Adhiningrat dan Soesalit tetap
  memakai `display.webp` dan `reference.webp` sebelumnya.
- `backgrounds/vintage` dan `backgrounds/warna`: sembilan lokasi dengan dua
  varian masing-masing. Kartu tempat memakai varian yang sama dengan input AI.
  Foto ruangan terbaru dipakai utuh, termasuk patung/diorama sebagai koleksi
  museum; figur koleksi tidak diminta menjadi orang tambahan.
- `logo`: logo Jawa Tengah, Rembang, museum, dan Museum di Hatiku.

Set produksi aktif berisi 36 berkas: sepuluh acuan wajah/tubuh baru, 18 varian
latar, empat logo, dan empat gambar dua tokoh yang tidak direvisi. `src/backgrounds.js`
menyimpan ID lokasi, ID aset, dimensi sumber, dan SHA-256 sumber/produksi;
`src/data.js` memetakan aktivitas ke lokasi. Thumbnail lama, PNG adegan lama,
dan versi tokoh yang sudah diganti tidak digunakan.

Pada layar tempat, pilihan **Nuansa foto** menyediakan **Vintage** (default)
dan **Warna**. Mengubah nuansa mengganti preview serta referensi generasi tanpa
mengubah tokoh atau aktivitas terpilih. Nuansa tersimpan saat refresh dan
ditampilkan di konfirmasi serta hasil. Beranda memakai sembilan lokasi versi
Vintage sebagai ilustrasi statis.

Tempat dan tokoh tidak dipilih otomatis pada sesi baru. Tombol lanjut aktif
setelah pengunjung memilih sendiri. Pilihan yang sudah dibuat tetap tersimpan
ketika kembali ke langkah sebelumnya.

Turunan revisi dapat dibangun ulang dengan `npm run assets:revisions` dari
`assets/sources/characters/{id}/face.jpg` dan `body.jpg`, serta 18 JPG di
`assets/sources/backgrounds/{vintage,warna}/{id}.jpg`. Sumber JPG tidak diubah;
WebP latar dibatasi lebar 1920 tanpa memperbesar, memotong, atau meregangkan
gambar. Script tidak meregenerasi wajah atau mengedit diorama. Rebuild juga
memperbarui manifest hash `src/backgrounds.js`. Seluruh sumber berada di direktori
utama; aplikasi tidak bergantung pada folder kiriman atau output sementara.
File WebP produksi ikut di `public/assets`, sehingga Docker tidak membawa sumber
atau menjalankan generasi gambar saat build.

Empat dokumen panduan asli dipertahankan di
[docs/asset-guidance](docs/asset-guidance/README.md), dengan hash provenance.
Implementasi saat ini memakai manifest, prioritas referensi wajah, pemilihan
nuansa, dan instruksi menjaga koleksi museum. Pemrosesan foto masih berupa
generasi/edit seluruh adegan; segmentasi per orang, mask, komposit deterministik,
detektor jumlah pengunjung, validasi kurator, kontrol consent/penghapusan khusus,
dan efek pinggir kertas belum diterapkan. Hash aset membuktikan file referensi
yang dipilih, bukan jaminan piksel background atau wajah hasil AI identik.

Kartu tempat memakai katalog aktivitas per tokoh, sehingga urutan interaksi
selalu tokoh lalu tempat. Ada 16 aktivitas dengan 1–3 pilihan per tokoh;
tiga ID tempat versi lama tetap dikenali untuk sesi/hasil tersimpan.
Mengganti tokoh mengosongkan tempat sebelumnya.
Soesalit mengikuti referensi anak, termasuk pada prompt generasi.
Jalankan `npm run check` untuk mengecek keberadaan aset, relasi katalog, dan build.

Referensi generasi selalu berurutan: foto pengunjung, satu acuan utama tokoh
pilihan, lalu latar dengan nuansa terpilih. Semua tujuh tokoh memakai tepat tiga
gambar. Foto tubuh lima tokoh revisi tetap untuk kartu UI/arsip saja; busana
yang tidak tampak pada acuan utama dijelaskan melalui teks.
Model diminta mempertahankan semua pengunjung dari
foto, ditambah tepat satu tokoh; nama museum tidak berarti menambah Kartini.
Saat jumlah tidak diisi, tidak ada default satu orang. Referensi wajib yang
hilang menghasilkan error, bukan fallback ke ilustrasi berisi orang contoh.
Prompt aset, sumber, dan batas verifikasi ada di [docs/reference-backgrounds.md](docs/reference-backgrounds.md).
Provider diminta menghasilkan komposisi 16:9 agar mendekati rasio foto latar
terbaru (sekitar 1,79:1). Ukuran A5 tetap 1240×874 dari panduan belum menjadi
kontrak output; master PNG mempertahankan proporsi hasil provider tanpa stretching.

Pada loading, foto tampil utuh dalam bingkai persegi panjang tanpa crop,
termasuk orang di ujung foto grup. Ini hanya pratinjau; input AI adalah foto utuh.

Galeri menampilkan maksimal delapan hasil terbaru. Kartu galeri memakai WebP.
Saat pengunjung membuka foto, layar **Foto kenangan** menampilkan JPG dengan
tombol **Simpan JPG** dan **Cetak Foto**. Cetak membuka dialog cetak browser
untuk satu foto pilihan. Gambar galeri dibuat dari master yang masih tersimpan
hingga 1280 piksel pada sisi terpanjang. Jika arsip hanya memiliki thumbnail,
JPG memakai resolusi thumbnail tersebut. Tombol **×**, Escape, atau sentuhan
di luar detail mengembalikan pengunjung ke daftar galeri.
Pengunjung mendapat tautan unduh master melalui QR pribadi pada layar hasil.

Refresh memulihkan sesi aktif pada tab yang sama: pilihan tempat/tokoh/nuansa,
jumlah, foto konfirmasi, generasi yang berjalan, hasil, serta galeri/detail.
Metadata disimpan di sessionStorage; foto sumber sebagai Blob di IndexedDB,
bukan base64 di localStorage. Countdown kamera dimulai ulang dan tidak otomatis
mengambil foto setelah refresh. Waktu QR dan galeri tetap mengikuti deadline,
bukan dihitung ulang dari awal. Keluar/sesi baru membersihkan metadata dan
menjadwalkan penghapusan foto cache. Sesi persiapan yang idle dua menit berakhir;
cache foto tidak dipulihkan setelah dua puluh menit dan dibersihkan saat app dibuka.
Jika cache foto hilang/diblokir, kembali ke kamera untuk ambil ulang. Jika seluruh
sessionStorage diblokir, refresh memulai dari beranda. Tab baru memulai sesi baru.

### Saat koneksi kiosk terganggu

1. Biarkan tab tetap terbuka. Jika unggahan tersendat selama 10 detik atau
   koneksi gagal, layar pemulihan menampilkan foto asli yang masih tersedia.
   Petugas bisa memilih **Simpan foto asli (JPG)** tanpa internet. File ini
   tetap berada di komputer setelah sesi selesai. Serahkan kepada pengunjung
   dan bersihkan salinannya sesuai prosedur museum. Aplikasi tidak mengunggah
   foto asli ke galeri.
2. Setelah koneksi pulih, aplikasi memeriksa status secara otomatis. Tombol
   **Coba lagi** juga memeriksa status. Jika permintaan sudah diterima, aplikasi
   menunggu atau menampilkan hasilnya. Jika server memastikan permintaan belum
   tercatat, tombol tersebut mengirim ulang foto dan pilihan yang sama dengan
   ID semula. Tidak perlu memotret ulang. Jika hanya gambar hasil yang gagal
   tampil, pilih **Muat ulang hasil** untuk mengambil gambar tanpa memanggil AI.
3. Jika AI sudah dinyatakan gagal, **Coba lagi** memulai permintaan baru
   dengan foto yang sama. Ini bisa memakai kredit lagi. Jika layanan AI tidak
   mengonfirmasi hasil, server mulai ulang saat memproses foto, atau waktu QR
   sudah habis, simpan JPG asli jika dibutuhkan. Kiosk tidak membuat ulang
   foto dalam keadaan tersebut.
4. Pilih **Selesai** untuk mengakhiri sesi pemulihan. Setelah dua menit tanpa
   aktivitas, sesi juga berakhir otomatis dengan peringatan pada 15 detik
   terakhir. Saat server masih memproses foto, batas ini baru berlaku jika
   proses melewati enam menit atau statusnya tidak bisa diperiksa. Menutup
   sesi tidak membatalkan pekerjaan yang sudah diterima server.

Setiap permintaan kiosk membawa header `x-generation-id`. Status SQLite dan
fingerprint foto/pilihan/nuansa memastikan pengulangan ID yang sama tidak membuat
pekerjaan baru. Pengunjung berikutnya mendapat ID baru meski semua pilihan
sama. Refresh dan pemulihan jaringan hanya memeriksa `GET /api/generations/:id`.
Jangan refresh saat offline karena halaman dapat gagal dimuat kembali.
Server menahan peralihan otomatis ke generator gambar kedua bila balasan
generator pertama hilang atau tidak pasti. Model cadangan untuk pemeriksaan
tokoh tetap dapat memeriksa gambar yang sama. Jumlah tagihan akhir penyedia
tidak dapat dijamin oleh aplikasi jika respons dari penyedia hilang.
SQLite juga menyimpan snapshot pilihan tokoh, lokasi, nuansa, ID/hash aset latar,
dan jumlah opsional bersama hasil agar pemulihan hasil memakai metadata sesi itu.

Setelah QR habis, pop-up memberikan 10 detik untuk memilih **Lanjutkan (15 detik)**
atau **Keluar**. Tanpa tindakan, kembali ke beranda. Lanjutkan mengaktifkan
tautan yang sama selama 15 detik lewat server, **hanya sekali**; klik ganda tidak menumpuk waktu.
Setelah tambahan 15 detik habis, langsung kembali ke beranda tanpa pop-up kedua,
termasuk setelah refresh. Hasil menampilkan tokoh dan tempat yang benar-benar
dipilih. Nama unduhan adalah `photobooth_kartini_{nomor_unik}.png`, misalnya
`photobooth_kartini_000021.png`; lampiran email memakai nomor yang sama dengan ekstensi JPG.
Sesi yang lewat jendela 10 detik atau melewati retensi tidak dapat diperpanjang.

## Email foto dari VPS

Halaman hasil/QR menyediakan email opsional. Pengunjung mengisi satu alamat
penerima dan menekan **Kirim**. Permintaan masuk ke antrean SQLite di volume VPS,
lalu worker mengirim JPG 1600 px (maksimum 5 MiB) sebagai lampiran. PNG asli tetap
tersimpan dan dapat diunduh lewat QR. Google Drive tidak diperlukan.

Satu foto dapat diminta dikirim ke satu alamat email. Permintaan berulang ke
alamat yang sama mengembalikan job yang sama. Status di layar membedakan
antrean, proses kirim, dan penerimaan oleh SMTP; penerimaan SMTP tidak menjamin
email sudah masuk inbox. Alamat email tidak masuk galeri atau buku tamu dan
record pengirimannya ikut dibersihkan saat retensi foto berakhir.

Yang perlu disiapkan:

1. Akun SMTP aktif dan alamat pengirim yang diizinkan/terverifikasi.
2. Host, port (587/STARTTLS atau 465/TLS), username, dan password/app password.
3. Jika memakai domain sendiri: akses DNS untuk SPF/DKIM sesuai petunjuk provider.
4. Akses keluar dari VPS ke port SMTP provider. Tidak perlu membuka port SMTP
   masuk atau memasang mail server sendiri.

Isi `.env` di VPS, bukan variabel `VITE_*` atau source frontend:

```dotenv
EMAIL_ENABLED=true
EMAIL_FROM=photobooth@example.com
EMAIL_FROM_NAME="Museum R.A. Kartini"
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=isi_username_smtp
SMTP_PASS=isi_password_smtp
EMAIL_DAILY_LIMIT=200
```

Untuk port 465, ganti `SMTP_PORT=465` dan `SMTP_SECURE=true`. Provider dapat
menggunakan username yang berbeda dari alamat pengirim. Jangan mengganti
konfigurasi/key lain yang sudah ada. Contoh lengkap ada di `.env.docker.example`.

Setelah deploy ulang, cek autentikasi tanpa mengirim email:

```bash
docker compose up -d --build
docker compose exec app npm run email:verify
```

Untuk Node lokal, jalankan `npm run email:verify`. Verifikasi koneksi belum
membuktikan izin alamat From atau inbox delivery; lakukan satu sesi foto dan
kirim ke alamat milik operator untuk uji akhir setelah konfigurasi tersedia.

Worker memproses satu email pada satu waktu, mencoba ulang penolakan SMTP
sementara/kegagalan koneksi hingga tiga percobaan, dan memulihkan antrean setelah
restart. Bila SMTP timeout setelah pengiriman dimulai atau server berhenti di
tengah proses, status menjadi belum pasti dan tidak otomatis dikirim ulang untuk
menghindari salinan ganda. `sent` berarti SMTP menerima pesan. Permintaan baru
dibatasi 20 per IP per jam dan `EMAIL_DAILY_LIMIT` (default 200) dalam 24 jam.

Permintaan harus masuk sebelum sesi/QR berakhir (default 60 detik). Job yang
sudah diterima tetap diproses setelah sesi selesai selama file berada dalam masa
retensi. Lampiran yang diterima tidak bergantung pada tautan QR. SMTP kosong atau
`EMAIL_ENABLED=false` menonaktifkan opsi email; unduh/QR tetap berjalan.

Sumber pengaturan: [Nodemailer SMTP](https://nodemailer.com/smtp),
[lampiran](https://nodemailer.com/message/attachments). Jika memakai Gmail dan
akun mendukungnya, [app password memerlukan 2-Step Verification](https://support.google.com/mail/answer/185833).

## Main API

- `GET /api/health`: readiness and provider mode.
- `GET /api/gallery?limit=8` returns WebP thumbnail and preview URLs plus a JPEG URL for each public photo (up to eight).
- `POST /api/generate`: internal multipart camera capture with `photo`, `sceneId`, and `characterId`; optional `backgroundStyle` is `vintage` (default) or `warna`, and invalid values return `400 BACKGROUND_STYLE_INVALID`; optional `people` (1–4) is accepted independently; legacy `guests` data is validated when supplied; the kiosk does not expose a file-upload control.
- `GET /api/generations/:id`: status privat running/complete/failed; hasil kedaluwarsa tidak dipulihkan.
- `POST /api/results/:token/email`: token sesi aktif + JSON `{ "email": "..." }`; membuat job pengiriman lampiran.
- `GET /api/results/:token/email`: status job tanpa menampilkan alamat penerima.
- `POST /api/results/:token/extend`: memperpanjang QR satu kali selama 15 detik dalam grace awal 10 detik;
  respons berisi `downloadExpiresAt` yang baru, tanpa mengubah retensi foto.
- `GET /api/download/:token`: token-based private result access used by the QR.

The gallery response intentionally contains only image URLs. The current kiosk does not collect names or gender and creates no guest-book rows. Existing guest-book records remain available to the authenticated admin export. A QR/download token is valid for 60 seconds, while the PNG master, WebP thumbnail, and database record remain on the VPS for the seven-day retention window used by the gallery and cleanup job. Set `RESULT_RETENTION_MS=0` when the museum wants indefinite retention and will perform manual storage cleanup.

Gallery supports real Gemini and OpenRouter results. On first startup after the
gallery fix, a one-time database migration repairs older OpenRouter rows that
were incorrectly excluded. Retention and subsequent visibility changes remain
respected; local fallback images are excluded.

## Audit yang dapat diulang

```bash
npm run check
npm test
npm run audit:ui
npm run audit:revisions
npm run audit:attract
```

Audit UI memerlukan modul `playwright` dan browser Chromium yang tersedia di
lingkungan pengujian. Jika modul berada di runtime terpisah, isi
`PLAYWRIGHT_MODULE_PATH` dengan direktori modul; `BROWSER_EXECUTABLE` dapat
menunjuk executable Chrome yang sudah terpasang. Audit memakai server/temp DB,
foto sintetis, kamera simulasi, provider simulasi, dan SMTP simulasi. Tidak
mengirim generasi berbayar atau email nyata. JSON dan screenshot keluar ke
`audit-results/` (diabaikan Git). Laporan terperinci dan batas verifikasi ada di
[docs/AUDIT_2026-10-23.md](docs/AUDIT_2026-10-23.md).

Audit revisi memeriksa ketujuh tokoh, 16 kartu aktivitas dan pilihan nuansa pada
landscape, portrait, dan mobile, termasuk refresh, tombol kembali, gambar, dan
alur foto hingga hasil simulasi. Screenshot/JSON berada di `output/playwright/revisions/`.
Audit otomatis tidak mengukur kemiripan hasil AI nyata; penilaian visual tetap
memerlukan foto nyata 1–4 pengunjung dan referensi wajah yang disepakati klien,
termasuk pemeriksaan jumlah orang, pakaian, arsitektur, koleksi dan diorama.

Audit layar tunggu menggunakan clock browser yang dipercepat, video MP4 asli,
dan provider/kamera simulasi. Skenario meliputi batas lima menit, dua menit
privasi, perlindungan generasi/QR, loop, sentuhan tanpa klik tembus, pemutaran
gagal, tab tersembunyi, serta landscape/portrait/mobile. Audit juga memeriksa
putus koneksi, unduhan JPG asli saat offline, tombol ganda, balasan terlambat,
dan pergantian pengunjung dalam satu tab. Hasil dan screenshot
tersimpan di `output/playwright/attract/` dan tidak ikut Git.

## Pemeriksaan tokoh sebelum hasil diterbitkan

Semua tujuh tokoh mengirim tepat tiga gambar ke AI: foto pengunjung, satu
referensi utama tokoh, dan latar pilihan. Foto tubuh lima tokoh revisi tetap
tersedia pada UI/arsip, tetapi tidak ikut dikirim sebagai figur kedua.

Model pemeriksa membandingkan foto pengunjung, referensi tokoh, dan hasil AI.
Foto hanya disimpan dan mendapat QR jika jumlah pengunjung sesuai, tokoh pilihan
muncul tepat sekali, dan tidak ada orang tambahan. Penolakan, penilaian tidak
pasti, atau respons yang tidak valid menghentikan proses. Pengaturan model
utama, cadangan, dan batas waktu tersedia di `.env.example`.
Pemeriksaan AI bisa keliru dan tidak menjamin kemiripan sempurna. Foto lama
tidak diperiksa ulang otomatis. Lihat [kontrak lengkap](docs/reference-backgrounds.md#closed-cast-check-november-13-2026).

## Pemeriksa AI dan model yang dihentikan

Sejak migrasi 18 Desember 2026, pemeriksa memakai
`google/gemini-3.5-flash-lite` (OpenRouter) atau `gemini-3.5-flash-lite` (Gemini
langsung). Konfigurasi lama yang tepat menunjuk Gemini 2.5 Flash otomatis
diarahkan ke penggantinya, termasuk nilai lama di `.env` VPS. Model generasi
gambar tetap mengikuti konfigurasi sebelumnya.

Jika pemeriksa utama dihentikan, kehabisan waktu, terkena batas permintaan,
atau mengalami gangguan jaringan atau layanan, server mencoba pemeriksa cadangan.
Cadangan bawaan `openai/gpt-4.1-mini` memakai `OPENROUTER_API_KEY` yang sudah
terpasang. Jalur Gemini langsung juga bisa memakai cadangan ini jika key
OpenRouter tersedia. Untuk mengganti model cadangan, atur
`OPENROUTER_CAST_BACKUP_MODEL`.

Server memeriksa metadata sebelum membuat gambar. Jika kedua pemeriksa gagal
di tahap tersebut, proses berhenti sebelum generasi. Jika pemeriksa utama
terputus setelah gambar dibuat, cadangan memeriksa gambar yang sama. Untuk
setiap foto yang lolos, manifest hasil mencatat pemeriksa yang menyetujuinya
di `castValidation.provider` dan `castValidation.model`. Daftar model pada
`/api/health` menunjukkan konfigurasi server.

Jalankan kedua perintah ini untuk memeriksa metadata utama dan cadangan
tanpa mengirim foto atau memakai token inferensi.

```bash
npm run ai:verify
npm run ai:verify -- --backup
```

Untuk menguji alur sebenarnya dengan satu generasi berbayar dan foto sintetis,
jalankan `node server/smoke-ai.js --backup --live`. Uji ini mensimulasikan
gangguan pemeriksa utama, lalu memeriksa hasil lewat cadangan dan menguji unduhan
QR di penyimpanan sementara. Langkah Docker dan diagnosis ada di
[panduan VPS](deploy/README.md).
