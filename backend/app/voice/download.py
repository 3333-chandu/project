"""One-time download of the natural voices (about 215 MB in total, free, no account needed).

    python -m app.voice.download            # both voices
    python -m app.voice.download listen     # only the fast one (82 MB)

Files are pinned by URL and SHA-256 and are only unpacked if the checksum matches.
"""

import hashlib
import shutil
import sys
import tarfile
import tempfile
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from app.config import get_settings

BASE_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models"


@dataclass(frozen=True)
class Package:
    name: str  # archive name without extension, and the folder inside it
    sha256: str
    megabytes: int
    model_file: str


PACKAGES = {
    # Quick enough to speak live on a laptop: Listen mode.
    "listen": Package(
        "vits-piper-en_US-libritts_r-medium",
        "10dc268f3e371696d721486123e2705a9fc1faa113491979fde4d88dba1f1b1c",
        82,
        "en_US-libritts_r-medium.onnx",
    ),
    # The most natural, but slower than real time on a laptop: videos.
    "video": Package(
        "kokoro-int8-multi-lang-v1_0",
        "72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653",
        132,
        "model.int8.onnx",
    ),
}


class DownloadError(Exception):
    pass


def is_installed(models_dir: Path, key: str) -> bool:
    package = PACKAGES[key]
    return (models_dir / package.name / package.model_file).is_file()


def install_archive(archive: Path, models_dir: Path, package: Package) -> None:
    """Verify the archive, unpack it in a temporary folder, then move it into place."""
    digest = hashlib.sha256()
    with archive.open("rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    if digest.hexdigest() != package.sha256:
        raise DownloadError("The downloaded voice file is damaged or has changed. Nothing was installed.")
    models_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=models_dir) as tmp:
        with tarfile.open(archive, "r:bz2") as tar:
            tar.extractall(tmp, filter="data")  # refuses paths outside the folder and device files
        shutil.move(str(Path(tmp) / package.name), str(models_dir / package.name))


def download(models_dir: Path, key: str) -> None:
    package = PACKAGES[key]
    if is_installed(models_dir, key):
        print(f"Already installed: {package.name}")
        return
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "voice.tar.bz2"
        print(f"Downloading {package.name} (about {package.megabytes} MB)...", flush=True)
        with (
            urllib.request.urlopen(f"{BASE_URL}/{package.name}.tar.bz2", timeout=60) as res,
            archive.open("wb") as out,
        ):
            shutil.copyfileobj(res, out, 1 << 20)
        print("Checking and unpacking...", flush=True)
        install_archive(archive, models_dir, package)
    print(f"Installed: {package.name}")


def main(keys: list[str]) -> None:
    unknown = set(keys) - set(PACKAGES)
    if unknown:
        sys.exit(f"Unknown voice: {', '.join(sorted(unknown))}. Choose from: {', '.join(PACKAGES)}")
    try:
        for key in keys or PACKAGES:
            download(get_settings().resolved_models_dir, key)
    except (DownloadError, OSError) as exc:
        sys.exit(f"Could not install the voice: {exc}")


if __name__ == "__main__":
    main(sys.argv[1:])
