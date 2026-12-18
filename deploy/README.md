# Deploy ke VPS dengan Docker

## Memperbarui aplikasi pada domain yang sudah aktif

`git pull` memperbarui checkout di VPS. Source, hasil build Vite, dan gambar
aplikasi disalin ke Docker image saat build; container yang sedang berjalan
tetap memakai image sebelumnya sampai dibangun dan dibuat ulang.

Dari folder proyek yang sama di VPS:

```bash
git pull --ff-only
docker compose config --quiet
docker compose up -d --build --no-deps --wait --wait-timeout 90 app
docker compose ps app
```

Perintah ini memperbarui service `app`, mempertahankan `.env`, override domain,
dan volume data. Setup domain tidak perlu diulang. `docker compose restart`
atau `bash deploy/domain.sh` tidak membangun image aplikasi baru. Setelah
service healthy, muat ulang browser. Jika build gagal, periksa error pada
output perintah build. Jika container gagal healthy, baca
`docker compose logs --tail=80 app`.

## Domain fotokartinirembang.com pada VPS yang sudah berjalan

Setelah A record domain dan `www` mengarah ke `139.190.100.249`, jalankan dari
folder proyek pada VPS:

```bash
git pull
bash deploy/domain.sh
```

Skrip memakai Python 3 standar dan Docker Compose v2. Ia menemukan Caddy yang
mempublikasikan host port 443, membaca bind mount Caddyfile, dan memvalidasi
tambahan site dengan binary Caddy yang sudah terpasang. Konfigurasi API lama
dipertahankan. Caddy utama memakai HTTPS otomatis dan `www` mengarah ke domain
utama. Tidak perlu mengubah `DOMAIN` atau token DuckDNS pada stack lama.

`compose.override.yaml` lokal menghubungkan app ke jaringan defaultnya dan
jaringan gateway eksternal dengan alias `photobooth-kartini`. Override tersebut
menetapkan `PUBLIC_BASE_URL=https://fotokartinirembang.com`, sehingga QR memakai
domain baru tanpa mengedit key/SMTP dalam `.env`. Compose otomatis membaca file
override pada pembaruan berikutnya; jangan menghapusnya. File itu diabaikan Git.

Setup memakai image app yang sudah tersedia (`--no-build`), menunggu healthy,
menulis Caddyfile di tempat agar bind mount tetap membaca inode yang sama, lalu
melakukan reload. HTTPS domain utama dan `www` diverifikasi melalui health API.
Backup disimpan dalam `backups/domain-*`. Bila aplikasi, reload, atau verifikasi
HTTPS gagal, skrip mencoba memulihkan file lama dan container app, lalu melaporkan
jika pemulihan perlu diperiksa. Override yang dibuat manual tidak ditimpa.

Pengujian: sepuluh unit test Python mencakup penemuan gateway, DNS, penggabungan
site, pemasangan, dan rollback. Merge override juga diperiksa memakai Docker
Compose CLI. Container gateway/TLS sebenarnya harus diverifikasi pada VPS saat
skrip dijalankan; daemon Docker lokal tidak berjalan.

## Instalasi awal dengan DuckDNS

Konfigurasi ini untuk satu VPS dengan RAM 2 GB, satu instance aplikasi, dan domain
`photobooth-jepara.duckdns.org` yang diarahkan ke `139.190.100.249`. Port 80 dan
443 pada VPS ini sudah dipakai service lain, sehingga stack ini memakai host port
**8080** untuk HTTP dan **8443** untuk HTTPS.

## 1. Persiapan VPS

Login melalui SSH dengan akun VPS milik Anda. Gunakan `sudo` untuk perintah Docker
jika akun tersebut belum memiliki akses ke Docker daemon. Node/npm tidak perlu
diinstal di host karena build dilakukan di Docker.

```bash
docker --version
docker compose version
```

Jika Docker belum terpasang, berikut instalasi dari repository resmi untuk Ubuntu
atau Debian. Jalankan hanya bagian ini jika OS VPS adalah salah satu distro tersebut.
Untuk OS lain, ikuti [panduan Docker Engine](https://docs.docker.com/engine/install/).

```bash
# Ubuntu / Debian; akun dengan sudo.
. /etc/os-release
docker_distro="$ID"
docker_codename="${UBUNTU_CODENAME:-$VERSION_CODENAME}"
case "$docker_distro" in
  ubuntu|debian) ;;
  *) echo "Gunakan panduan Docker untuk distro ini"; exit 1 ;;
esac
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL "https://download.docker.com/linux/$docker_distro/gpg" -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
  "$(dpkg --print-architecture)" "$docker_distro" "$docker_codename" \
  | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
```

Sumber: [Docker Ubuntu](https://docs.docker.com/engine/install/ubuntu/) dan
[Docker Debian](https://docs.docker.com/engine/install/debian/). Bila ada instalasi
Docker/containerd lain sebelumnya, ikuti bagian konflik paket di panduan resmi
sebelum mengganti instalasi yang sedang dipakai layanan lain.

Periksa DNS dari komputer lokal atau VPS:

```bash
getent ahostsv4 photobooth-jepara.duckdns.org
```

Hasil IPv4 harus mengarah ke `139.190.100.249`. Jika ada record AAAA, record itu
harus menuju IPv6 VPS yang benar atau dihapus dari konfigurasi DuckDNS.
Izinkan TCP **8443** di firewall provider dan firewall VPS. Port 8080 hanya perlu
dibuka jika ingin mengakses HTTP alternatif secara langsung. Pertahankan akses port
SSH yang saat ini dipakai. Bila UFW sudah aktif:

```bash
sudo ufw allow 8443/tcp
sudo ufw allow 8080/tcp
sudo ss -ltnp '( sport = :80 or sport = :443 or sport = :8080 or sport = :8443 )'
```

Port 80/443 boleh tetap dipakai service lama. Caddy memakai DNS-01 DuckDNS, jadi
validasi sertifikat tidak membutuhkan kedua port standar. Jangan menghentikan
layanan lama tanpa memeriksa penggunaannya. VPS juga memerlukan akses keluar
HTTPS ke registry image, npm, layanan sertifikat, dan API Gemini.

## 2. Clone dan isi konfigurasi

```bash
git clone https://github.com/brianwibowo/photobooth-ai-jepara.git
cd photobooth-ai-jepara
cp .env.docker.example .env
chmod 600 .env
nano .env
```

Isi `OPENROUTER_API_KEY` dengan key OpenRouter yang memiliki saldo untuk image generation.
Biarkan `DOMAIN=photobooth-jepara.duckdns.org`, `HTTP_PORT=8080`,
`HTTPS_PORT=8443`, `PUBLIC_BASE_URL=https://photobooth-jepara.duckdns.org:8443`,
dan `ALLOW_LOCAL_FALLBACK=false`. Isi `DUCKDNS_API_TOKEN` dengan token yang terlihat
di akun DuckDNS. Default Docker menggunakan `openai/gpt-image-2.5-flare` melalui
OpenRouter. Anda bisa mengganti `AI_INFOGRAPHIC_MODEL` atau `OPENROUTER_MODEL`
dengan model image lain yang aktif pada akun Anda.
API key hanya masuk ke environment backend saat runtime; tidak disalin ke image
atau JavaScript frontend. `.dockerignore` juga mengecualikan foto pengunjung,
SQLite lokal, serta seluruh folder referensi asli yang besar dari build context.

Jika folder repo sudah ada, gunakan `git pull --ff-only` dari folder tersebut dan
edit `.env` yang ada; jangan menimpa key yang sudah diisi. `PUBLIC_BASE_URL` adalah
sumber URL QR. Pastikan nilainya adalah URL yang benar-benar
bisa dibuka pengunjung, termasuk `:8443` pada konfigurasi ini; Compose tidak dapat
menebak URL publik dari `DOMAIN` bila ada port alternatif atau reverse proxy.
Jika museum memerlukan ekspor buku tamu, isi `ADMIN_TOKEN` dengan nilai acak yang
panjang (contoh: `openssl rand -hex 32`). Endpoint itu tidak dibuka oleh frontend;
gunakan header `Authorization: Bearer <token>` atau `X-Admin-Token` dari kanal admin
yang aman. Biarkan kosong bila ekspor belum diperlukan.

### Email foto opsional

Siapkan akun SMTP dan alamat pengirim yang diizinkan provider. Tambahkan variabel
`EMAIL_ENABLED`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `SMTP_HOST`, `SMTP_PORT`,
`SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, dan `EMAIL_DAILY_LIMIT` dari
[contoh konfigurasi](../.env.docker.example) ke `.env` yang sudah ada. Akses keluar
TCP 587 (STARTTLS) atau 465 (TLS) harus tersedia; tidak perlu membuka port SMTP
masuk. Bila memakai domain sendiri, pasang SPF/DKIM sesuai provider SMTP.

Kredensial tidak dikirim ke browser. Foto dan antrean SQLite memakai volume
`photobooth_data` yang sama. Setelah build/restart, jalankan
`docker compose exec app npm run email:verify` untuk mengecek koneksi dan
login SMTP tanpa mengirim email. Lanjutkan dengan satu uji foto → email ke alamat
operator untuk memeriksa attachment dan inbox/spam. Detail mekanisme dan batas
pengiriman ada di [README](../README.md#email-foto-dari-vps).

## 3. Build dan jalankan

Perintah berikut mengasumsikan akses Docker tersedia. Tambahkan `sudo` bila perlu.

```bash
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail=80 app caddy
```

Build pertama perlu waktu untuk mengunduh base image dan dependency native.
Build dilakukan sesuai arsitektur VPS; jangan menyalin `node_modules` dari Mac.
Container aplikasi memakai user non-root, filesystem read-only kecuali volume
data dan `/tmp`, serta memory limit 1 GB. Caddy dibatasi 128 MB. Batas ini memberi
ruang untuk OS pada VPS 2 GB, tetapi bukan jaminan kapasitas untuk banyak generasi
bersamaan. Gunakan satu instance aplikasi untuk SQLite lokal.

Setelah aplikasi `healthy`, Caddy mulai mengurus HTTPS dan memperbarui sertifikat
otomatis lewat DNS-01 DuckDNS. Buka **https://photobooth-jepara.duckdns.org:8443**.
Browser tetap menganggapnya HTTPS sehingga izin kamera dapat digunakan. Lihat
[modul DuckDNS Caddy](https://github.com/caddy-dns/duckdns) dan
[persyaratan HTTPS Caddy](https://caddyserver.com/docs/automatic-https).

```bash
curl -fsS https://photobooth-jepara.duckdns.org:8443/api/health
# Optional: verify that the alternate HTTP listener points to this stack's port.
curl -sSI http://photobooth-jepara.duckdns.org:8080/api/health | grep -i '^location:'
```

Buka **https://photobooth-jepara.duckdns.org:8443**. Gunakan URL HTTPS ini pada kiosk
agar browser dapat meminta izin kamera. QR hasil mengarah ke domain yang sama dan
dapat dibuka dari ponsel lewat jaringan lain.

Healthcheck memeriksa server, bukan kevalidan key atau akses model. QR/download token berlaku 60 detik; hasil PNG dan record database tetap disimpan
selama masa retensi default tujuh hari agar galeri dan arsip operasional tidak ikut
hilang saat QR habis. Set `RESULT_RETENTION_MS=0` jika hasil harus disimpan sampai
operator melakukan pembersihan manual. Saat production, fallback lokal sengaja dimatikan agar hasil overlay tidak dianggap sebagai hasil AI.
Jika Gemini gagal, UI menampilkan error dan tombol coba lagi; periksa log
`Gemini generation failed` dan response `/api/generate` (`provider: gemini`) ketika
menguji hasil AI. Lakukan satu sesi lengkap sampai QR dibuka di ponsel, lalu mulai
sesi baru.

## 4. Operasional dan update

```bash
docker compose logs -f --tail=100 app caddy
docker compose ps
docker stats --no-stream

# Deploy kode terbaru; data dan sertifikat tetap di volume.
git pull --ff-only
docker compose up -d --build

# Setelah mengganti .env, recreate untuk menerapkan environment baru.
docker compose up -d

# Hentikan atau jalankan kembali stack.
docker compose down
docker compose up -d
```

`restart: unless-stopped` menghidupkan kembali layanan yang crash atau ikut boot
Docker setelah restart VPS. Container yang sengaja dihentikan perlu dijalankan
kembali secara manual. Healthcheck tidak otomatis merestart proses yang hang.
Log Docker dirotasi maksimal 3 × 10 MB per container. Master dan thumbnail hasil
yang melewati retensi tujuh hari dibersihkan otomatis setiap enam jam; tetap
pantau ruang disk dan buat backup bila arsip perlu dipertahankan.

Jangan gunakan **`docker compose down -v`** kecuali memang ingin menghapus volume,
termasuk seluruh buku tamu, foto, dan sertifikat. Nama project tetap
`photobooth-jepara` agar nama volume konsisten:

- `photobooth-jepara_photobooth_data`: SQLite, foto WebP, thumbnail.
- `photobooth-jepara_caddy_data`: sertifikat TLS dan state ACME.
- `photobooth-jepara_caddy_config`: konfigurasi runtime Caddy.

## 5. Backup data

Saat tidak ada sesi pengunjung aktif, hentikan aplikasi sebentar supaya backup
SQLite beserta file WAL konsisten. Caddy dapat menampilkan 502 selama proses ini.

```bash
mkdir -p backups
chmod 700 backups
docker compose stop app
backup_file="backups/photobooth-$(date +%Y%m%d-%H%M%S).tar.gz"
if docker compose run --rm --no-deps -T --entrypoint tar app -C /app/data -czf - . > "$backup_file"; then
  chmod 600 "$backup_file"
  echo "Backup selesai: $backup_file"
else
  echo "Backup gagal; jangan gunakan file parsial: $backup_file"
fi
docker compose start app
```

Simpan salinan backup di luar VPS. Backup ini berisi data pengunjung; folder
`backups/` diabaikan oleh Git dan Docker build. Simpan `.env` secara terpisah di
tempat privat. Volume sertifikat tetap dipertahankan saat update normal.

## Troubleshooting

- **Caddy gagal bind:** cek proses pada port 8443/8080 dengan `ss`; port 80/443
  memang boleh dipakai service lama.
- **Caddy gagal menerbitkan sertifikat:** cek `DUCKDNS_API_TOKEN`, domain DuckDNS,
  dan log `docker compose logs --tail=100 caddy`. Token DuckDNS diperlukan untuk
  DNS-01; port alternatif saja tidak cukup untuk membuat sertifikat publik.
- **HTTPS belum tersedia:** cek DNS A/AAAA, firewall provider/VPS, dan log Caddy.
  Hindari menghapus volume sertifikat berulang kali karena penerbit menerapkan
  batas permintaan sertifikat.
- **Aplikasi unhealthy:** lihat `docker compose logs --tail=100 app`; pastikan
  volume dapat ditulis oleh UID 1000. Named volume baru mengambil ownership dari
  direktori image; bind mount buatan sendiri memerlukan izin yang sesuai.
- **Foto AI gagal dibuat:** cek `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, saldo
  OpenRouter, dan koneksi keluar. Jalankan `docker compose logs --tail=100 app`.
  Error `402` berarti saldo OpenRouter belum memenuhi syarat image generation;
  error `429` berarti rate limit. Status health `ok` hanya membuktikan server hidup,
  bukan generation berhasil.
- **Build exit 137 / kehabisan RAM:** hentikan proses berat saat build, tambahkan
  swap sesuai kebijakan VPS, atau build image di mesin lain untuk arsitektur VPS.

## Gambar dibuat tetapi pemeriksaan hasil gagal

Jika UI menampilkan “Pemeriksaan hasil foto belum berhasil”, generator sudah
mengembalikan gambar tetapi tahap pemeriksa tidak berhasil. Salah satu penyebab
yang terkonfirmasi pada 18 Desember 2026 adalah model `google/gemini-2.5-flash`
yang tidak lagi dilayani sejak 1 Desember. Jangan mengulang generasi berbayar
sebelum memperbaiki model/konektivitas pemeriksa.

Versi perbaikan otomatis memigrasikan dua ID Gemini 2.5 Flash lama ke 3.5
Flash-Lite, termasuk konfigurasi lama yang tersemat di `.env`. API key dan
konfigurasi model lain tetap digunakan. Update tanpa menghapus volume/data:

```bash
cd ~/photobooth-ai-jepara
git pull --ff-only
docker compose up -d --build --no-deps --wait --wait-timeout 90 app
docker compose exec -T app node server/verify-ai.js
docker compose exec -T app node server/verify-ai.js --backup
```

Dua perintah terakhir memeriksa metadata utama dan cadangan dari jaringan VPS
tanpa mengirim foto atau memakai token inferensi. Di checkout lokal, perintahnya
adalah `npm run ai:verify` dan `npm run ai:verify -- --backup`. Dengan konfigurasi
bawaan OpenRouter, cari `ok:true` untuk `google/gemini-3.5-flash-lite` dan
`openai/gpt-4.1-mini`. Cadangan memakai `OPENROUTER_API_KEY` yang sama.
Jalur Gemini langsung dapat memakai cadangan bila key OpenRouter terpasang.
Lihat konfigurasi di `/api/health` dan periksa `castValidation.provider` serta
`castValidation.model` di manifest hasil untuk mengetahui pemeriksa yang
meloloskan foto tertentu.

Model yang dihentikan, timeout, gangguan jaringan, pembatasan permintaan,
atau error layanan 5xx memicu perpindahan ke cadangan. Jika gangguan terjadi
saat memeriksa foto, cadangan menerima gambar yang sudah dibuat. Penolakan,
jumlah orang yang keliru, penilaian tidak pasti, dan respons pemeriksa yang
tidak valid menghentikan publikasi. Error key, izin, atau saldo perlu ditangani
di akun provider.

Jika masih gagal, baca `docker compose logs --since 15m --tail 100 app`. Log
pemeriksa menyertakan `provider`, `model`, `reason` dan `httpStatus` bila ada:
`timeout`/`network_error` memerlukan pemeriksaan rute keluar/DNS VPS;
`http_error` dengan 401/403 memerlukan pemeriksaan key/izin; 404 atau
`model_unavailable` memerlukan pemeriksaan ID dan ketersediaan model. Metadata
yang lolos tidak membuktikan saldo cukup atau semua inferensi berhasil.

Status layanan hosting/ISP perlu diperiksa terpisah; homepage yang bisa dibuka
tidak membuktikan VPS dapat menghubungi layanan AI. Jangan menampilkan `.env`
atau menyalin API key ke log/percakapan saat melakukan pemeriksaan.

## Deploy bertahap dan uji AI langsung yang terisolasi

Untuk membangun image lebih dulu tanpa menghentikan aplikasi lama:

```bash
git pull --ff-only
docker compose build app
docker compose run --rm --no-deps app node server/inspect-generation-jobs.js
```

Lanjutkan hanya jika pemeriksaan ledger menampilkan `running:0` (exit 0).
Exit 2 berarti masih ada foto diproses; tunggu sampai selesai dan periksa lagi.
Exit 1 berarti ledger belum dapat diperiksa. Perintah ini memakai image baru,
namun membuka database bersama secara readonly tanpa inisialisasi aplikasi.

```bash
docker compose up -d --no-deps --wait --wait-timeout 90 app
docker compose exec -T app node server/verify-ai.js
docker compose exec -T app node server/verify-ai.js --backup
```

Untuk menguji perpindahan ke cadangan, perintah berikut mensimulasikan HTTP
503 pada panggilan pemeriksa utama OpenRouter. Uji ini **memakai satu generasi
gambar berbayar dan satu pemeriksaan vision oleh cadangan**. Referensi
pengunjungnya adalah avatar sintetis museum. Database, hasil, QR dan thumbnail
uji berada dalam direktori sementara yang terpisah dari galeri produksi.

```bash
docker compose run --rm --no-deps app node server/smoke-ai.js --backup --live
```

Di checkout lokal, jalankan `node server/smoke-ai.js --backup --live`.
Jika berhasil, keluaran menampilkan `ok:true`, `castModel` berisi model cadangan,
`totalPeople:2`, `qrDownloadOk:true`, dan `thumbnailOk:true`. Untuk menguji
jalur normal tanpa menyimulasikan gangguan, jalankan perintah uji yang sama
dengan flag `--live` saja.
