"""Build native release packages on the target OS, plus portable archives."""
import argparse
import json
import platform
import shutil
import subprocess
import struct
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
SYSTEMS = {"Windows": "windows", "Linux": "linux", "Darwin": "darwin"}
ARCHES = {"AMD64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def copy_file(src, dst, mode=0o644):
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)
    dst.chmod(mode)


def verify_binary(binary, system, arch):
    with binary.open("rb") as f:
        head = f.read(64)
        if system == "windows":
            assert head[:2] == b"MZ", "Not a PE executable"
            f.seek(struct.unpack_from("<I", head, 60)[0])
            assert f.read(6) == b"PE\0\0\x64\x86", "Not an x64 PE executable"
        elif system == "linux":
            assert head[:6] == b"\x7fELF\x02\x01", "Not a 64-bit little-endian ELF"
            machine = struct.unpack_from("<H", head, 18)[0]
            assert machine == {"x64": 62, "arm64": 183}[arch], "ELF architecture mismatch"
        else:
            assert head[:4] == b"\xcf\xfa\xed\xfe", "Not a 64-bit Mach-O"
            cpu = struct.unpack_from("<I", head, 4)[0]
            assert cpu == {"x64": 0x01000007, "arm64": 0x0100000C}[arch], "Mach-O architecture mismatch"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--platform", required=True)
    parser.add_argument("--arch", required=True)
    parser.add_argument("--archive-only", action="store_true")
    parser.add_argument("--fixture-version", help="Build an older-version installer for upgrade tests only")
    a = parser.parse_args()
    assert SYSTEMS.get(platform.system()) == a.platform, "Use native runner"
    assert ARCHES.get(platform.machine()) == a.arch, "Runner architecture mismatch"
    verify_binary(a.binary, a.platform, a.arch)
    version = a.fixture_version or VERSION
    output = a.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    base = f"memar-{a.platform}-{a.arch}"
    exe = "memar.exe" if a.platform == "windows" else "memar"
    with tempfile.TemporaryDirectory(prefix="memar-package-") as temp:
        stage = Path(temp) / "portable"
        copy_file(a.binary, stage / exe, 0o755)
        copy_file(ROOT / "LICENSE", stage / "LICENSE")
        native = ROOT / "node_modules" / "@opentui" / f"core-{('win32' if a.platform == 'windows' else a.platform)}-{a.arch}"
        assert native.is_dir(), f"OpenTUI dependency missing: {native}"
        notices = [f"OpenTUI native package: {native.name}"]
        for file in sorted(native.iterdir()):
            if file.is_file() and file.name.startswith(("LICENSE", "AUTHORS", "PATENTS", "FFMPEG-SOURCE")):
                notices.extend([f"\n--- {file.name} ---\n", file.read_text(encoding="utf-8", errors="replace")])
        for package in ["@opentui/core", "@opentui/react", "react", "yaml"]:
            directory = ROOT / "node_modules" / package
            for file in sorted(directory.glob("LICENSE*")):
                if file.is_file():
                    notices.extend([f"\n--- {package}/{file.name} ---\n", file.read_text(encoding="utf-8", errors="replace")])
        (stage / "THIRD-PARTY-NOTICES.txt").write_text("\n".join(notices), encoding="utf-8")
        if not a.fixture_version:
            if a.platform == "windows":
                with zipfile.ZipFile(output / f"{base}.zip", "w", zipfile.ZIP_DEFLATED) as z:
                    for file in sorted(stage.iterdir()):
                        z.write(file, file.name)
            else:
                with tarfile.open(output / f"{base}.tar.gz", "w:gz") as t:
                    for file in sorted(stage.iterdir()):
                        t.add(file, arcname=file.name)
        if a.archive_only:
            return
        if a.platform == "windows":
            run("wix", "build", "-arch", "x64", "-d", f"Version={version}", "-d", f"Payload={stage}",
                ROOT / "packaging/windows.wxs", "-o", output / f"{base}.msi")
        else:
            pkgroot = Path(temp) / "root"
            prefix = pkgroot / "usr" / ("local" if a.platform == "darwin" else "")
            copy_file(stage / exe, prefix / "bin/memar", 0o755)
            doc = prefix / "share" / ("memar" if a.platform == "darwin" else "doc/memar")
            copy_file(stage / "LICENSE", doc / "LICENSE")
            copy_file(stage / "THIRD-PARTY-NOTICES.txt", doc / "THIRD-PARTY-NOTICES.txt")
            if a.platform == "linux":
                control = pkgroot / "DEBIAN/control"
                control.parent.mkdir()
                control.write_text(f"Package: memar\nVersion: {version}\nArchitecture: { {'x64':'amd64','arm64':'arm64'}[a.arch]}\nMaintainer: Venuro <https://github.com/VenuroM>\nSection: devel\nPriority: optional\nDepends: libc6 (>= { {'x64':'2.35','arm64':'2.39'}[a.arch]})\nDescription: Architecture-first project scaffolding\n")
                run("dpkg-deb", "--root-owner-group", "--build", pkgroot, output / f"{base}.deb")
            else:
                copy_file(ROOT / "packaging/uninstall-macos.sh", doc / "uninstall.sh", 0o755)
                run("pkgbuild", "--root", pkgroot, "--identifier", "com.venuro.memar", "--version", version,
                    "--install-location", "/", "--ownership", "recommended", output / f"{base}.pkg")


if __name__ == "__main__":
    main()
