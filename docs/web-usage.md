# Local Web Usage

Tanggal: 18 November 2026. Status: P1–P5 selesai pada macOS Intel; alur satu unduhan, sesi browser opt-in, cancel, retry dan riwayat tersedia. Subtitle dan batch tersedia; installer masih tahap berikutnya. Bukti ini tidak menyatakan dukungan seluruh OS/CPU sudah diuji.

## Menjalankan dari source

```bash
python -m pip install -e '.[web,portable]'
idlixport web
```

Buka `http://127.0.0.1:8765/`. Jika server versi P1 masih berjalan, hentikan dengan Ctrl+C lalu jalankan kembali. Tidak diperlukan build Node atau command per film. Backend harus tetap hidup selama pekerjaan berjalan; tab boleh ditutup.

1. Di **Tambah film**, tempel satu tautan lalu pilih **Periksa tautan**. Untuk beberapa film, tempel satu tautan per baris lalu pilih **Lanjutkan**. Daftar menghapus duplikat dan menyediakan tombol **Hapus** sebelum dikirim.
2. Pilih kartu kualitas yang tersedia. Default memilih kualitas tertinggi sampai 1080p dengan audio; dimensi frame ditampilkan terpisah. Menu lanjutan menyediakan kebijakan maksimum 1080p atau terbaik.
3. Pilih **Lokasi hasil** dan **Subtitle**, lalu **Unduh film**. Untuk beberapa film, pengaturan berlaku bersama dan tombol menampilkan jumlah film. Indonesia disertakan dalam video berformat MKV jika tersedia; pilihan tanpa subtitle dan file terpisah juga tersedia.
4. Pantau progres di **Unduhan**. Buka baris untuk menjeda, membatalkan, atau melihat rincian. Pekerjaan dijeda atau perlu tindakan tetap tersedia di daftar ini.
5. Pilih **Lihat hasil** pada pemberitahuan selesai atau buka **Riwayat**. Cari berdasarkan judul dan filter status. Tiap halaman memuat maksimal 10 baris. Buka baris untuk melihat folder, salinan browser, subtitle, atau percobaan sebelumnya.

Pengaturan **Tampilan** menyediakan Otomatis, Terang, dan Gelap. Pilihan tersimpan di browser.

Jika inspeksi kedaluwarsa setelah sepuluh menit, pilih **Periksa ulang**. Pekerjaan yang sudah diterima tetap diproses meskipun inspeksinya kemudian kedaluwarsa. Format diekstrak ulang saat mulai dan pilihan konkret gagal dengan `QUALITY_CHANGED` jika berubah; tidak turun resolusi diam-diam.

## Folder dan host yang disetujui

Hasil baru tersimpan di subfolder `IdlixPort` dalam folder Downloads pengguna. Windows mengikuti folder Downloads yang terdaftar di sistem. Linux mengikuti folder unduhan XDG jika tersedia. Lokasi cadangan adalah `~/Downloads/IdlixPort`. Setiap pekerjaan memiliki direktori tersendiri. Riwayat tetap bisa membuka hasil lama dari direktori data aplikasi. Gunakan **Simpan salinan** di Riwayat jika memang ingin menyalin file lewat browser. Folder lain dapat didaftarkan saat startup:

```bash
idlixport web --download-dir "$HOME/Movies/IdlixPort"
```

Opsi dapat diulang. Browser hanya menerima label/ID folder, bukan path bebas. Folder yang sama perlu didaftarkan kembali setelah restart agar hasilnya dapat dibuka melalui aplikasi. File tidak dipindahkan ketika konfigurasi berubah. Opsi `--data-dir` khusus mengatur penyimpanan aplikasi, bukan folder hasil; jangan arahkan ke direktori yang sudah berisi file lain.

Default host adalah `z3.idlixku.com`, `majorplay.net`, subdomain provider tersebut, CDN persis `g2.akademivo.website` yang diverifikasi pada P4, serta `g7.aspireheightsacademy.digital`, `g7.akademivo.website`, `g7.edubambu.store` dan `g7.horizonacademy.site` beserta 26 host rotasi g7 lain yang diverifikasi pada audit unduhan The Intern. Daftar exact-host lengkap berada di `src/idlix_downloader/web/config.py`; lihat [audit rotasi CDN](web-session-troubleshooting.md#koreksi-audit-rotasi-cdn). `--allow-host` mengganti seluruh daftar default; operator harus menyebut semua host sumber/CDN yang sudah diverifikasi. Host lain, redirect ke alamat privat, proxy serta downloader jaringan FFmpeg ditolak. Direct MP4/HLS/DASH harus berada pada host yang disetujui. Jangan memakai opsi ini sebagai cara menonaktifkan kontrol jaringan.

Buka file/folder memakai aplikasi OS tanpa shell. Linux memerlukan `xdg-open` serta sesi desktop; lingkungan headless dapat memakai salinan browser. Mode container belum diuji sebagai distribusi aplikasi; tombol buka lokal akan berlaku pada mesin backend, bukan mesin browser.

## Batas dan pemulihan

Inspeksi dibatasi 120 detik, 12 varian, sampel media 256 KiB per varian, 2 MiB per respons dan 6 MiB total selama ekstraksi. Transfer yang telah diterima tidak memakai batas byte inspeksi. Jika dimensi tidak terbaca dari sampel, aplikasi tidak mengarang label resolusi. Ukuran adalah perkiraan dari sumber jika tersedia, bukan jaminan ukuran akhir.

Aplikasi memeriksa ruang kosong minimal 1 GiB ditambah 2,5 kali estimasi ukuran untuk transfer dan merge. Folder readonly atau ruang tidak cukup ditolak; ruang juga diperiksa selama proses. File hasil didaftarkan setelah transfer, merge dan validasi stream selesai. File yang dihapus/dipindahkan di luar aplikasi ditandai tidak tersedia. File parsial tidak menjadi artifact. **Hapus hasil** membersihkan output attempt terminal setelah konfirmasi; ditolak selama hasil sedang dikirim atau dipakai retry aktif. Riwayat tetap disimpan. Retry job dan penghapusan tidak berjalan otomatis. Lihat [Web Reliability and Queue](web-reliability.md) untuk batas tiga attempt, resume MP4 dan recovery.

UI mengecek progres setiap dua detik saat aktif, lima detik saat idle, dan lima belas detik saat tersembunyi. Jeda bisa mencapai tiga puluh detik setelah gangguan API. Preferensi browser menyimpan ID inspeksi/folder, bukan URL sumber. Respons publik tidak menyertakan payload privat, cookies atau URL media bertoken. URL input tetap diperlukan pada payload privat SQLite untuk ekstraksi ulang. Database lokal harus diperlakukan sebagai data privat dan tidak masuk Git.

Sesi browser opsional tersedia lewat baris **Akun IDLIX** di atas form tautan. Tempel tautan IDLIX, buka baris akun, pilih profil, beri persetujuan, lalu pilih **Sambungkan akun**. Saat sesi berhasil terhubung, aplikasi otomatis memeriksa ulang tautan yang sebelumnya diperiksa. Mode tanpa akun tersedia untuk sumber yang mengizinkan pemutaran sebagai tamu. Jika IDLIX meminta verifikasi pemutaran, pilihan kualitas belum tersedia sampai sumber mengizinkan akses. Lihat [Browser Sessions](web-browser-sessions.md) untuk panduan, privasi, dan batas bukti.

## API yang tersedia

Semua mutasi memerlukan Origin lokal dan token `X-CSRF-Token` dari `GET /api/session`. `Idempotency-Key` tersedia pada create/refresh untuk mencegah duplikasi; pemakaian kunci yang sama dengan payload berbeda ditolak.

| Endpoint | Fungsi |
| --- | --- |
| `GET /`, `/static/*` | UI lokal |
| `GET /health/live`, `/health/ready` | Status proses/dependensi |
| `POST /api/inspections` | Terima URL, kembalikan ID dengan 202 |
| `GET /api/inspections/{id}` | Status, pilihan, estimasi dan expiry |
| `POST /api/inspections/{id}/refresh` | Inspeksi baru dengan URL privat yang tersimpan |
| `POST /api/jobs` | Buat download dari inspection, choice/policy dan folder ID |
| `GET /api/jobs`, `/api/jobs/{id}` | Snapshot semua pekerjaan aktif dan dua puluh terbaru/detail |
| `GET /api/history` | Riwayat download berpaginasi |
| `GET /api/library` | Unduhan dan riwayat dengan filter, pagination, dan grup film |
| `GET /api/jobs/{id}/attempts` | Percobaan untuk unduhan yang sama |
| `POST /api/jobs/{id}/cancel` | Batalkan queued/aktif |
| `POST /api/jobs/{id}/retry` | Attempt baru dengan batas retry |
| `DELETE /api/jobs/{id}/files` | Hapus hasil terminal, pertahankan riwayat |
| `GET /api/folders` | Daftar folder yang disetujui |
| `POST /api/jobs/{id}/open-folder` | Buka folder hasil lokal |
| `POST /api/artifacts/{id}/open` | Buka hasil dengan aplikasi OS |
| `GET /api/artifacts/{id}/file` | Salinan browser, mendukung satu Range |
| `DELETE /api/artifacts/{id}` | Hapus artifact terminal yang tidak sedang dikirim |

## Bukti pengujian

Suite CLI, fondasi web, alur P2–P3 dan spike jaringan: **195 passed, 4 skipped**. Empat tes yang dilewati adalah browser opt-in; semuanya dijalankan terpisah dan **4 passed** pada Chrome headless, desktop 1440×1000 dan mobile 390×844. Pengujian mobile memakai viewport Chrome, bukan perangkat ponsel fisik. Screenshot diperiksa untuk kedua ukuran.

Tes browser P3 juga membuktikan cancel, retry, pagination dan konfirmasi hapus; lihat [bukti ketahanan](web-reliability.md). Tes browser membuktikan pilihan 720p/1080p, transfer HLS 1080p dengan audio, pemulihan setelah refresh, buka hasil melalui ID, salinan browser dengan hash sama, API terputus/pulih, expiry dan judul sumber berisi HTML yang tetap ditampilkan sebagai teks. Pembukaan aplikasi OS dimock pada tes; pengiriman argumen tanpa shell diuji terpisah.

Tes backend mencakup expiry sebelum enqueue dan setelah antre, replay idempotency, konflik payload, sumber gagal/timeout, metadata tanpa dimensi, batas byte/varian, disk penuh, folder readonly, symlink/traversal, hapus saat aktif/dikirim serta transfer dan validasi stream. Bukti HLS/DASH sintetis dan perubahan kualitas P1 tetap tercakup. Ada satu warning deprecation Starlette TestClient/httpx yang tidak menggagalkan tes.

```bash
python -m pip install -e '.[web,dev,portable]'
python -m pytest -q -p no:cacheprovider tests tools/spikes/test_network_spike.py
ruff check --no-cache src tests tools
ruff format --check --no-cache src tests tools
node --check src/idlix_downloader/web/static/app.js
```

Uji browser opsional memerlukan Node 22+ dan Chrome. Di luar macOS, isi `CHROME_BIN` dengan path executable Chrome. Profil sementara terpisah digunakan; tidak ada pembacaan Keychain atau cookies browser utama.

```bash
IDLIXPORT_BROWSER_TESTS=1 python -m pytest -q -p no:cacheprovider tests/test_web_flow.py tests/test_web_session_browser.py -k browser
```

Aset HTML/CSS/JS disertakan sebagai package data. Tidak diperlukan Node pada runtime aplikasi. Lihat [Web Foundation](web-foundation.md) untuk kontrak backend P1 dan [PRD](web-prd.md) untuk scope rilis selanjutnya.

Panduan subtitle, hasil parsial dan batch tersedia di [Web Subtitles and Batch](web-subtitles-and-batch.md).

Jika Safari sudah login tetapi aplikasi tetap menunggu atau menolak sesi, lihat [troubleshooting sesi](web-session-troubleshooting.md). Setelah memperbarui source, restart backend agar worker dan sesi memakai versi yang sama.
