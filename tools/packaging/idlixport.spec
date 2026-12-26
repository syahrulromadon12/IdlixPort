import os
import subprocess
import sys
from importlib.metadata import version
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, copy_metadata

root = Path(SPECPATH).resolve()
ffmpeg = Path(os.environ.get("IMAGEIO_FFMPEG_EXE", "")).resolve()
if not ffmpeg.is_file():
    raise SystemExit("Set IMAGEIO_FFMPEG_EXE to the verified FFmpeg binary for this build.")
subprocess.run([str(ffmpeg), "-version"], check=True)
ffmpeg_name = "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"

analysis = Analysis(
    [str(root / "entrypoint.py")],
    datas=collect_data_files("idlix_downloader.web", includes=["static/*"])
    + copy_metadata("idlixport", recursive=True),
    excludes=["imageio_ffmpeg"],
    hiddenimports=["uvicorn.logging", "uvicorn.loops.auto", "uvicorn.protocols.http.auto",
                   "uvicorn.protocols.websockets.auto", "uvicorn.lifespan.on"],
)
analysis.binaries.append((f"ffmpeg/{ffmpeg_name}", str(ffmpeg), "BINARY"))
program = EXE(
    PYZ(analysis.pure),
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="idlixport",
    console=True,
    upx=False,
    codesign_identity=os.environ.get("IDLIXPORT_CODESIGN_IDENTITY") or None,
)
bundle = COLLECT(program, analysis.binaries, analysis.datas, name="IdlixPort", upx=False)

if sys.platform == "darwin":
    application = BUNDLE(
        bundle,
        name="IdlixPort.app",
        bundle_identifier="io.github.syahrulromadon12.idlixport",
        version=version("idlixport"),
        codesign_identity=os.environ.get("IDLIXPORT_CODESIGN_IDENTITY") or None,
    )
