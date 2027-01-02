# IdlixPort

**Film pilihan, siap disimpan.**

IdlixPort adalah aplikasi CLI Python untuk memeriksa format dan mengunduh satu atau banyak film dari halaman IDLIX, player yang didukung yt-dlp, atau URL MP4/HLS/DASH langsung. URL film pada contoh adalah bahan pengujian; aplikasi menerima URL film lain dengan struktur situs yang didukung.

**Status:** MVP mendukung alur Next.js/Pentos pada URL target `https://z2.idlixku.com/movie/the-last-10-years-2022`. Verifikasi manifest pada 22 Oktober 2026 menemukan 360p dan 720p dengan subtitle Indonesia; sesi tamu dibatasi 720p. Berdasarkan informasi pengguna, 1080p memerlukan login dan hanya tersedia pada sebagian film. Adapter Dooplay tambahan diuji menggunakan fixture.

Transfer live dibatasi 10.240 byte untuk pemeriksaan. FFmpeg mengenali H.264 1280×536 dan audio AAC Jepang pada sampel dari varian berlabel 720p. Unduhan film penuh dan akses akun pengguna belum diuji.

## Instalasi cepat

Ambil paket siap pakai sesuai OS di [panduan paket](#paket-windows-macos-dan-linux). Jika aset untuk OS Anda belum tersedia, jalankan dari source.

### Jalankan dari source

1. Pasang [uv](https://docs.astral.sh/uv/getting-started/installation/).
2. Di GitHub, pilih **Code → Download ZIP**, ekstrak, lalu buka terminal di folder yang berisi `pyproject.toml`. Jika memakai Git, jalankan `git clone https://github.com/syahrulromadon12/IdlixPort.git`, lalu `cd IdlixPort`.
3. Jalankan perintah ini di PowerShell, Terminal macOS, atau terminal Linux.

```sh
uv run --extra web --extra portable idlixport web --open-browser
```

Biarkan terminal berjalan selama unduhan berlangsung. Instalasi pertama membutuhkan internet.

### Unduhan pertama

1. Di **Tambah film**, tempel tautan halaman film dari `https://z4.idlixku.com`, lalu pilih **Periksa tautan**.
2. Pilih kualitas dan lokasi hasil, lalu klik **Unduh film**.
3. Saat selesai, pilih **Lihat hasil** atau buka **Riwayat**. Folder hasil bawaan adalah `IdlixPort` di dalam folder unduhan sistem.

Lihat [panduan penggunaan web](docs/web-usage.md) untuk akun, batch, dan subtitle.

## Penggunaan CLI

Periksa format sebelum mengunduh:

```bash
idlixport info 'https://z4.idlixku.com/movie/the-last-10-years-2022'
```

Unduh dengan batas maksimum 1080p:

```bash
idlixport download 'https://z4.idlixku.com/movie/the-last-10-years-2022'
```

Pilih resolusi tertinggi yang tersedia pada server terpilih, termasuk di atas 1080p jika tersedia:

```bash
idlixport download 'https://z4.idlixku.com/movie/the-last-10-years-2022' --quality best
```

Jika sudah login di Safari, jalankan sendiri opsi berikut untuk menggunakan sesi akun lokal:

```bash
idlixport info 'https://z4.idlixku.com/movie/the-last-10-years-2022' --cookies-from-browser safari
idlixport download 'https://z4.idlixku.com/movie/the-last-10-years-2022' \
  --cookies-from-browser safari --quality best --subtitles
```

Login diperlukan untuk mengakses 1080p, tetapi tidak semua film menyediakan varian tersebut. Periksa `idlixport info` menggunakan sesi login yang sama dengan perintah download. `--quality best` memilih kualitas tertinggi yang tersedia untuk film dan sesi tersebut; jika maksimum sumber 720p, hasilnya tetap 720p. Gunakan `--quality 1080` jika ingin membatasi hasil maksimal 1080p.

Pilihan browser lain: `chrome`, `firefox`, `edge`, dan `brave`, menggunakan profil default. Pembacaan cookies bergantung pada izin OS dan dukungan browser. Untuk Safari, terminal mungkin memerlukan izin Full Disk Access dari macOS. Aplikasi tidak membaca cookies browser sampai opsi tersebut dipilih. Dukungan sesi akun pengguna belum diuji langsung. Jangan kirim isi cookies atau token ke chat.

### Banyak film dalam satu perintah

Buat `films.txt` berisi satu URL film per baris. Ganti slug contoh berikut dengan URL film pilihan Anda:

```text
# Film yang ingin diunduh
https://z4.idlixku.com/movie/slug-film-pertama
https://z4.idlixku.com/movie/slug-film-kedua
https://z4.idlixku.com/movie/slug-film-ketiga
```

Jalankan batch menggunakan sesi browser yang sudah login:

```bash
idlixport download --batch-file films.txt \
  --cookies-from-browser safari --quality best --subtitles
```

Beberapa URL juga dapat diberikan langsung:

```bash
idlixport download 'URL_FILM_PERTAMA' 'URL_FILM_KEDUA' \
  --cookies-from-browser safari --quality best
```

URL dari argumen diproses lebih dahulu, kemudian isi file. Baris kosong dan komentar yang diawali `#` diabaikan; URL duplikat persis hanya diproses sekali. Seluruh URL divalidasi sebelum akses jaringan.

Film diunduh berurutan dengan satu sesi downloader dan cookies yang digunakan bersama. Setiap film mendapat sesi media ketika mulai diproses, sehingga URL bertoken tidak disiapkan jauh sebelum giliran unduh. Kualitas dipilih per film: satu film bisa 1080p, film berikutnya 720p sesuai sumber dan akses akun. Fragmen di dalam setiap film tetap dapat diunduh paralel dengan `-N`.

Kegagalan satu film tidak menghentikan film berikutnya. Terminal menampilkan hasil per film dan ringkasan; exit code `1` jika ada yang gagal, `0` jika semuanya selesai atau sudah tersedia. Ctrl+C menghentikan batch dengan exit code `130`. Jalankan ulang daftar yang sama untuk mencoba film gagal dan melanjutkan file parsial; hasil lengkap dengan nama yang sama tidak ditimpa. Metadata tetap diperiksa ulang untuk memilih kualitas sumber saat ini. Pengujian batch menggunakan media sintetis lokal; batch banyak film live belum diuji.

### Server dan sumber langsung

Ganti server Dooplay, folder hasil, dan jumlah segmen paralel:

```bash
idlixport download 'URL_FILM' --server 2 --quality best -o downloads -N 8 --subtitles
```

Jika halaman tidak dapat diekstrak, gunakan URL player yang didukung atau URL stream langsung yang dapat diakses:

```bash
idlixport info 'https://cdn.example/master.m3u8' --referer 'https://situs.example/movie/judul'
idlixport download 'https://cdn.example/master.m3u8' --quality best \
  --referer 'https://situs.example/movie/judul'
```

URL contoh `example` adalah placeholder. URL stream bisa ditemukan melalui tab Network pada browser saat memutar video: cari `m3u8`, `mpd`, atau `mp4`, lalu salin URL lengkap beserta query string. Gunakan URL master playlist agar semua varian resolusi tetap tersedia. URL variant playlist hanya menyediakan resolusi variant tersebut. URL dengan token dapat kedaluwarsa.

Pada mirror Dooplay yang tidak mengandung `idlix` di hostname, `--page-adapter` memaksa adapter Dooplay. Opsi tersebut tidak ditujukan untuk halaman Next.js. File cookies Netscape milik pengguna dapat diberikan dengan `--cookies /path/cookies.txt` sebagai alternatif `--cookies-from-browser`. Cookies tidak otomatis menyelesaikan HTTP 403.

Jalankan kembali perintah yang sama untuk melanjutkan unduhan yang terputus. Resume bergantung pada dukungan HTTP Range untuk file langsung atau status fragmen HLS/DASH. Jangan hapus file `.part` dan `.ytdl` jika ingin melanjutkan. Ctrl+C menghentikan proses; exit code `130`.

## Perilaku penting

- `--quality 1080` memilih kualitas tertinggi dengan tinggi video **maksimum 1080**, termasuk fallback ke 720p jika itu yang tersedia. Pilihan lain: `480`, `720`, `1440`, `2160`, `best`.
- Metadata tinggi yang tidak diketahui tidak dianggap memenuhi batas angka. Gunakan `info`, kemudian `--quality best` jika ingin menerima sumber tanpa metadata tinggi; mode tersebut tidak membatasi resolusi.
- `best` memilih kualitas tertinggi yang diiklankan sumber pada **server terpilih**. Aplikasi tidak membandingkan seluruh server dan tidak melakukan upscale.
- Pada IDLIX Next.js, aplikasi memakai API metadata dan sesi player normal, menunggu countdown server, lalu membaca manifest dari provider. Batas `maxHeight` sesi tetap diterapkan, termasuk ketika manifest mengiklankan format lebih tinggi. Nomor `--server` hanya berlaku untuk Dooplay.
- Manifest provider target saat diperiksa hanya memberi label `360p`/`720p` tanpa dimensi frame. Adapter membaca tinggi dari label tersebut. Label sumber bukan hasil pengukuran kualitas visual.
- Jika manifest tidak menyediakan dimensi maupun label resolusi, adapter memeriksa maksimal 256 KiB dari satu segmen atau init per varian menggunakan FFmpeg. `info` dapat membaca sampel kecil ini. Dimensi film sinema yang terpotong vertikal ditampilkan apa adanya, misalnya 1280×534; angka tersebut tidak sama dengan kelas kualitas 720p. Varian yang tidak dapat diperiksa gagal dengan pesan yang jelas.
- URL media sesi target berlaku terbatas; pemeriksaan tamu menunjukkan TTL 3600 detik. Pembaruan token otomatis selama transfer belum tersedia. Jika token kedaluwarsa, jalankan kembali perintah yang sama untuk meminta sesi baru dan mencoba resume.
- Video dan audio terpisah digabungkan ke MKV tanpa encoding ulang. Sumber yang sudah berisi video dan audio mempertahankan container asal, misalnya MP4.
- Delapan koneksi paralel berlaku untuk fragmen native HLS/DASH, bukan delapan koneksi untuk satu file MP4 biasa. Batas CLI: 1–16. Gunakan `-N 4` jika server sering mengembalikan HTTP 429.
- Retry terbatas: lima kali untuk file/fragmen, dua kali untuk extraction. Fragmen yang tetap gagal menyebabkan proses gagal; aplikasi tidak sengaja melewatkan fragmen rusak.
- File hasil yang sudah ada tidak ditimpa. Tidak ada arsip global yang menghalangi pengunduhan kualitas lebih tinggi.
- Subtitle `id`/`en` disimpan sebagai file terpisah jika extractor menyediakannya. Subtitle yang sudah tertanam di gambar tidak dapat dipisahkan.
- Playlist dan live stream ditolak. Halaman dengan beberapa embed yang dikembalikan sebagai playlist perlu diarahkan ke URL satu player.
- Aplikasi tidak menjalankan JavaScript browser dan tidak menyediakan bypass DRM, CAPTCHA, atau kontrol akses. Gunakan untuk konten yang boleh diunduh.

## Perintah zsh terputus

Jika muncul `zsh: command not found: --cookies-from-browser`, periksa akhir baris sebelumnya. Karakter `\` harus menjadi karakter terakhir, tanpa spasi setelahnya. Gunakan perintah satu baris untuk menghindari masalah salin-tempel:

```bash
idlixport download 'https://z4.idlixku.com/movie/500-days-of-summer-2009' --cookies-from-browser safari --quality best --subtitles
```

## Pengembangan dan pemeriksaan

```bash
python -m pip install -e '.[dev,web,portable]'
python -m pytest -q
ruff check src tests
ruff format --check src tests
```

Tes unit menguji pemilihan format melalui engine yt-dlp asli dan adapter melalui respons fixture. Tes integrasi memakai server HTTP loopback dan video sintetis yang dibuat FFmpeg; tidak mengunduh film pihak ketiga. Tes integrasi dilewati jika FFmpeg tidak tersedia.

Analisis kebutuhan, keputusan teknis, acceptance criteria, dan batas pengembangan tersedia di [docs/technical-design.md](docs/technical-design.md). Bukti pemeriksaan tersedia di [docs/validation-report.md](docs/validation-report.md).

Rencana pengembangan antarmuka web tersedia di [PRD Web](docs/web-prd.md) dan [rencana implementasi Web](docs/web-implementation-plan.md). UI lokal, sesi browser opt-in, alur satu unduhan, cancel/retry dan riwayat sudah tersedia: jalankan `idlixport web` setelah instalasi extra `web,portable`, lalu buka `http://127.0.0.1:8765/`. Lihat [panduan penggunaan web](docs/web-usage.md) untuk pilihan resolusi, folder hasil dan batas dukungan. Lihat [panduan sesi browser](docs/web-browser-sessions.md). Safari live telah terverifikasi dengan pilihan kelas 1080p dan sampel frame 1920×804; film penuh belum diuji sampai selesai. Subtitle Indonesia otomatis dalam MKV jika tersedia, pilihan file terpisah/off, dan batch hingga 20 URL tersedia; lihat [panduan subtitle dan batch](docs/web-subtitles-and-batch.md). Guest tetap mengikuti batas/verifikasi sumber.

Masalah login Safari, sesi tidak terbaca, atau startup instance ganda: lihat [troubleshooting sesi web](docs/web-session-troubleshooting.md).

Di macOS, setelah instalasi `.[web,portable]`, klik dua kali
`tools/launcher/IdlixPort.command` dari Finder. Launcher membuka browser setelah
backend siap. Biarkan jendela Terminal launcher terbuka selama aplikasi dipakai.
Dari terminal pada sistem lain, gunakan `idlixport web --open-browser`.

## Paket Windows, macOS, dan Linux

Buka [GitHub Releases](https://github.com/syahrulromadon12/IdlixPort/releases), pilih rilis, lalu buka **Assets**. Cari file sesuai OS dan arsitektur di bawah. Jika paketnya belum tersedia, ikuti [langkah dari source](#jalankan-dari-source).

| OS | Cek arsitektur | File di Assets |
| --- | --- | --- |
| Windows | **Settings → System → About → System type** | `IdlixPort-*-windows-x64-setup.exe` atau `IdlixPort-*-windows-arm64-setup.exe` |
| macOS | **Apple menu → About This Mac**. Intel memakai `x64`, Apple Silicon memakai `arm64`. | `IdlixPort-*-macos-x64.zip` atau `IdlixPort-*-macos-arm64.zip` |
| Linux (glibc) | Jalankan `uname -m`. `x86_64` memakai `x64`, `aarch64` memakai `arm64`. | `IdlixPort-*-linux-x64.tar.gz` atau `IdlixPort-*-linux-arm64.tar.gz` |

Tanda `*` mewakili nomor versi.

- **Windows** — klik dua kali file `-setup.exe`, ikuti langkah installer, lalu buka **IdlixPort** dari Start Menu.
- **macOS** — klik dua kali ZIP di Finder, pindahkan **IdlixPort.app** ke **Applications**, lalu buka aplikasinya.
- **Linux** — ekstrak arsip, buka terminal di folder yang berisi direktori `IdlixPort`, lalu jalankan `./IdlixPort/idlixport`.

Paket ini sudah membawa Python dan FFmpeg. Launcher membuka aplikasi di browser. Jika tab tidak terbuka otomatis, buka [http://127.0.0.1:8765/](http://127.0.0.1:8765/). Biarkan launcher berjalan selama unduhan berlangsung.

Setelah wheel dipublikasikan ke PyPI, pengguna yang punya `uv` bisa membuka aplikasi
dengan satu perintah yang sama pada platform dengan FFmpeg yang tersedia:

```sh
uvx --from "idlixport[web,portable]" idlixport web --open-browser
```

Lihat [panduan build dan rilis](docs/packaging.md) untuk verifikasi paket dan batas dukungan.
