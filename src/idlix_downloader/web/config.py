"""Operator settings; the browser cannot choose filesystem or transport policy."""

import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path


def default_data_dir():
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/IdlixPort"
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local")) / "IdlixPort"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "idlixport"


def default_download_dir():
    downloads = Path.home() / "Downloads"
    if sys.platform == "win32":
        downloads = _windows_downloads() or downloads
    elif sys.platform.startswith("linux"):
        try:
            result = subprocess.run(
                ["xdg-user-dir", "DOWNLOAD"], capture_output=True, text=True, check=True, timeout=2
            )
            if result.stdout.strip():
                configured = Path(result.stdout.strip())
                if configured.is_absolute() and configured != Path.home():
                    downloads = configured
        except (OSError, subprocess.SubprocessError):
            pass
    return downloads / "IdlixPort"


def _windows_downloads():
    import ctypes
    import uuid

    folder_id = (ctypes.c_ubyte * 16).from_buffer_copy(
        uuid.UUID("374DE290-123F-4565-9164-39C4925E467B").bytes_le
    )
    path = ctypes.c_wchar_p()
    shell = ctypes.windll.shell32
    free = ctypes.windll.ole32.CoTaskMemFree
    free.argtypes = (ctypes.c_void_p,)
    free.restype = None
    try:
        if shell.SHGetKnownFolderPath(ctypes.byref(folder_id), 0, None, ctypes.byref(path)) == 0:
            if path.value:
                return Path(path.value)
    finally:
        free(path)
    return None


@dataclass(frozen=True)
class WebConfig:
    data_dir: Path
    port: int = 8765
    allowed_hosts: tuple[str, ...] = (
        "z3.idlixku.com",
        "z4.idlixku.com",
        "majorplay.net",
        ".majorplay.net",
        ".aspireheightsacademy.digital",
        ".akademivo.website",
        ".edubambu.store",
        ".horizonacademy.site",
        ".edusparkonline.quest",
        ".eldrinlorekeeper.store",
        ".knowledgequest.store",
        ".learnleapinstitute.site",
        ".mindbloomcourses.website",
        ".skillsprouthub.space",
        ".onlinestudy.online",
        ".academiclearning.site",
        ".classroomlearning.space",
        ".careerskills.site",
        ".distancelearning.space",
        ".educationalskills.space",
        ".educationlearning.store",
        ".educationonlinelearning.xyz",
        ".e-learningtips.site",
        ".exampreparation.space",
        ".highereducation.online",
        ".homeworkhelp.site",
        ".languagelearning.space",
        ".onlineeducation.store",
        ".scholarshipeducation.online",
        ".skilldevelopment.space",
        ".stemeducation.site",
        ".studentsuccess.space",
        ".studycourses.site",
        ".tutoringskills.site",
    )
    queue_limit: int = 20
    network_slots: int = 4
    download_dirs: tuple[Path, ...] = ()
    default_download_dir: Path | None = None

    def __post_init__(self):
        if not 1 <= self.port <= 65535 or not 1 <= self.queue_limit <= 20:
            raise ValueError("Invalid web capacity or port")
        if not 1 <= self.network_slots <= 8:
            raise ValueError("Invalid network capacity")

    @property
    def origins(self):
        return {f"http://{host}:{self.port}" for host in ("127.0.0.1", "localhost")}
