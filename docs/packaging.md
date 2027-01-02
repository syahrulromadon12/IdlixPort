# Build dan rilis IdlixPort

Workflow [Build packages](../.github/workflows/packaging.yml) membangun paket di
runner native Windows, macOS, dan Linux, masing-masing x64 dan ARM64. Build dan
smoke test runner adalah langkah awal. Catat versi OS, arsitektur, dan browser
yang benar-benar lolos uji mesin bersih sebelum menyatakan dukungan di halaman rilis.
[Lihat matriks platform proyek](web-platform-matrix.md).

## Build lokal

Gunakan Python 3.12 dan virtual environment aktif. Instal dependensi build:

```sh
python -m pip install ".[release,web]"
```

Bangun FFmpeg dari source yang dipatok checksum. Pada Windows, jalankan perintah ini
di MSYS2 UCRT64 atau CLANGARM64 sesuai target compiler.

```sh
bash tools/packaging/build-ffmpeg.sh build/ffmpeg
```

Jalankan perintah berikut dari root repo di Bash pada macOS atau Linux:

```sh
export IMAGEIO_FFMPEG_EXE="$PWD/build/ffmpeg/build/ffmpeg"
python -m PyInstaller --noconfirm --distpath dist/native --workpath build/native tools/packaging/idlixport.spec
```

Pada Windows PowerShell, gunakan:

```powershell
$env:IMAGEIO_FFMPEG_EXE = "$PWD/build/ffmpeg/build/ffmpeg.exe"
python -m PyInstaller --noconfirm --distpath dist/native --workpath build/native tools/packaging/idlixport.spec
```

Jalankan `python tools/packaging/smoke.py <path-ke-executable>` pada paket hasil build.
Executable berada di `dist/native/IdlixPort.app/Contents/MacOS/idlixport` pada macOS,
`dist/native/IdlixPort/idlixport.exe` pada Windows, dan
`dist/native/IdlixPort/idlixport` pada Linux. Smoke test membuka backend di loopback
dengan DB sementara, memuat aset web, menjalankan FFmpeg dengan video sintetis, dan
memeriksa respons kedua worker.

Buat arsip atau installer dengan:

```sh
python tools/packaging/package.py --ffmpeg-source build/ffmpeg/ffmpeg-7.1.4.tar.xz
```

Pada Windows, tambahkan `--iscc "C:/Program Files (x86)/Inno Setup 6/ISCC.exe"`.
Hasil masuk ke `dist/release`, beserta checksum, informasi build dan source FFmpeg.
Untuk wheel dan sdist, jalankan `python -m build --outdir dist/python`.

## Sebelum publikasi

- Uji instalasi dan restart pada mesin tanpa Python atau FFmpeg global. Uji satu
  unduhan sintetis hingga selesai, subtitle, cancel, serta upgrade dengan DB lama.
  Cek sesi browser bila fitur itu dicantumkan sebagai didukung pada platform tersebut.
- Tentukan lisensi proyek dan sertakan pemberitahuan dependency serta source FFmpeg
  yang sesuai dengan binary rilis. Workflow menghasilkan kandidat dan checksum.
  [Panduan lisensi FFmpeg](https://ffmpeg.org/legal.html)
- Untuk paket macOS publik, build dengan `IDLIXPORT_CODESIGN_IDENTITY` yang tersedia
  di keychain, lalu notarize dan staple aplikasi sebelum membuat ZIP final. Untuk
  Windows, tanda tangani executable dan installer sebelum menerbitkan checksum final.
- Publikasikan wheel/sdist melalui akun PyPI proyek. Unggah paket native, checksum,
  dan source FFmpeg ke GitHub Releases bersama catatan platform yang lolos.
