"""Build private RCA images from explicitly supplied, pre-approved inputs."""

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "tools" / "rca_worker"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "profile_zip",
        type=Path,
        nargs="?",
        help="Optional reviewed SQL profile for validation and Excel rendering",
    )
    parser.add_argument("opencode", type=Path)
    parser.add_argument("--tag", default="rca-0111")
    parser.add_argument("--ripgrep", type=Path, default=Path("/usr/bin/rg"))
    parser.add_argument(
        "--notice", type=Path, default=Path("/usr/share/doc/ripgrep/copyright")
    )
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        agent = root / "agent"
        worker = root / "worker"
        agent.mkdir()
        (worker / "worker").mkdir(parents=True)
        for source, name in [
            (args.opencode, "opencode"),
            (args.ripgrep, "rg"),
            (args.notice, "rg.copyright"),
            (SRC / "sandbox.py", "sandbox.py"),
        ]:
            shutil.copyfile(source, agent / name)
        (worker / "profile").mkdir()
        if args.profile_zip:
            subprocess.run(
                [
                    sys.executable,
                    SRC / "import_standard.py",
                    args.profile_zip,
                    worker / "profile",
                ],
                check=True,
            )
        for source in SRC.glob("*.py"):
            shutil.copyfile(source, worker / "worker" / source.name)
        for path in (agent, worker):
            shutil.copyfile(SRC / ("Dockerfile." + path.name), path / "Dockerfile")
            command = ["docker", "build", "-t", f"qym-rca-{path.name}:{args.tag}"]
            if path == worker:
                command.extend(
                    ["--build-arg", f"PLATFORM_IMAGE=qym-platform:{args.tag}"]
                )
            subprocess.run([*command, str(path)], check=True)


if __name__ == "__main__":
    main()
