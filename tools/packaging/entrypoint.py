"""Launch the desktop bundle or one of its worker processes."""

import sys

from idlix_downloader.cli import main
from idlix_downloader.web.browser_worker import main as browser_worker
from idlix_downloader.web.worker import main as media_worker


def launch():
    args = sys.argv[1:]
    if args == ["--internal-media-worker"]:
        return media_worker()
    if args == ["--internal-browser-worker"]:
        return browser_worker()
    return main(args or ["web", "--open-browser"])


if __name__ == "__main__":
    raise SystemExit(launch())
