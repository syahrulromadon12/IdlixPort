#!/usr/bin/env bash
set -euo pipefail

version=7.1.4
sha256=71f4aac3573ed9060489cb62526a6c7dda815ae10993789611acd7be9fa9fbf4
directory=${1:?Pass a build directory}
mkdir -p "$directory"
cd "$directory"
archive="ffmpeg-$version.tar.xz"
if [[ ! -f "$archive" ]]; then
    curl --fail --silent --show-error --location --retry 3 \
        --output "$archive.part" "https://ffmpeg.org/releases/$archive"
    mv "$archive.part" "$archive"
fi
if command -v sha256sum >/dev/null; then
    printf '%s  %s\n' "$sha256" "$archive" | sha256sum -c -
else
    printf '%s  %s\n' "$sha256" "$archive" | shasum -a 256 -c -
fi
tar -xf "$archive"

mkdir -p build
cd build
flags=(--disable-autodetect --disable-debug --disable-doc --disable-ffplay
       --disable-ffprobe --disable-x86asm --disable-gpl --disable-nonfree)
case "$(uname -s)" in
    MINGW* | MSYS* | CLANGARM64*)
        flags+=(--target-os=mingw32 --disable-pthreads --enable-w32threads --extra-ldflags=-static)
        if [[ "${MSYSTEM:-}" == CLANGARM64 ]]; then
            flags+=(--arch=aarch64 --cc=clang)
        fi
        ;;
esac
../"ffmpeg-$version"/configure "${flags[@]}"
make -j "${FFMPEG_JOBS:-4}"
