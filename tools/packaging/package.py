"""Create a native release archive from a tested PyInstaller build."""

import argparse
import hashlib
import platform
import shutil
import subprocess
from importlib.metadata import version
from pathlib import Path

ARCHITECTURES = {
    "x86_64": "x64",
    "amd64": "x64",
    "arm64": "arm64",
    "aarch64": "arm64",
}


def package(bundle, output, ffmpeg_source, installer):
    architecture = ARCHITECTURES[platform.machine().lower()]
    release = version("idlixport")
    system = {"Darwin": "macos", "Linux": "linux", "Windows": "windows"}[platform.system()]
    label = f"IdlixPort-{release}-{system}-{architecture}"
    app = bundle / "IdlixPort.app"
    executable = bundle / "IdlixPort" / ("idlixport.exe" if system == "windows" else "idlixport")
    if system == "macos":
        executable = app / "Contents" / "MacOS" / "idlixport"

    doctor = subprocess.check_output([str(executable), "doctor"], text=True)
    ffmpeg = Path(
        next(line.partition(": ")[2] for line in doctor.splitlines() if line.startswith("FFmpeg: "))
    )
    if not ffmpeg.is_file() or not ffmpeg.resolve().is_relative_to(bundle):
        raise SystemExit("The executable did not select the bundled FFmpeg.")
    metadata = subprocess.check_output([str(ffmpeg), "-version"], text=True)
    if "--enable-nonfree" in metadata:
        raise SystemExit("Build release FFmpeg from tools/packaging/build-ffmpeg.sh.")
    source_version = ffmpeg_source.name.removeprefix("ffmpeg-").removesuffix(".tar.xz")
    if not metadata.startswith(f"ffmpeg version {source_version} "):
        raise SystemExit("The FFmpeg source archive and binary report different versions.")

    output.mkdir(parents=True, exist_ok=True)
    notice = output / f"{label}-FFmpeg-build.txt"
    notice.write_text(metadata, encoding="utf-8")

    if system == "windows":
        if not installer:
            raise SystemExit("Pass the path to Inno Setup with --iscc.")
        script = Path(__file__).with_name("windows.iss")
        subprocess.run(
            [
                installer,
                f"/DAppVersion={release}",
                f"/DBundleDir={executable.parent}",
                f"/DArtifactDir={output}",
                f"/DTargetArch={architecture}",
                str(script),
            ],
            check=True,
        )
        artifact = output / f"{label}-setup.exe"
    elif system == "macos":
        artifact = output / f"{label}.zip"
        subprocess.run(
            ["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", str(app), str(artifact)],
            check=True,
        )
    else:
        artifact = Path(shutil.make_archive(str(output / label), "gztar", bundle, "IdlixPort"))

    source = output / ffmpeg_source.name
    shutil.copyfile(ffmpeg_source, source)
    with (output / f"{label}.sha256").open("w", encoding="utf-8") as checksums:
        for file in (artifact, source, notice):
            with file.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            checksums.write(f"{digest}  {file.name}\n")
    print(artifact)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=Path("dist/native"))
    parser.add_argument("--output", type=Path, default=Path("dist/release"))
    parser.add_argument("--ffmpeg-source", type=Path, required=True)
    parser.add_argument("--iscc")
    args = parser.parse_args()
    package(
        args.bundle.resolve(),
        args.output.resolve(),
        args.ffmpeg_source.resolve(strict=True),
        args.iscc,
    )


if __name__ == "__main__":
    main()
