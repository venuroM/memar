"""Assemble exact release assets and generate checksum-pinned ecosystem manifests."""
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
BASE = f"https://github.com/VenuroM/memar/releases/download/v{VERSION}"
out = Path(sys.argv[1])
expected = {
    f"memar-{system}-{arch}.{ext}"
    for system, arches, exts in [
        ("linux", ("x64", "arm64"), ("deb", "tar.gz")),
        ("darwin", ("x64", "arm64"), ("pkg", "tar.gz")),
        ("windows", ("x64",), ("msi", "zip")),
    ]
    for arch in arches for ext in exts
}
assert {p.name for p in out.iterdir()} == expected, "Unexpected or missing release files"
assert all((out / name).stat().st_size > 0 for name in expected)


def sha(name):
    with (out / name).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


formula = f'''class Memar < Formula
  desc "Architecture-first project scaffolding"
  homepage "https://github.com/VenuroM/memar"
  version "{VERSION}"
  license "MIT"

  on_macos do
    on_arm do
      url "{BASE}/memar-darwin-arm64.tar.gz"
      sha256 "{sha("memar-darwin-arm64.tar.gz")}"
    end
    on_intel do
      url "{BASE}/memar-darwin-x64.tar.gz"
      sha256 "{sha("memar-darwin-x64.tar.gz")}"
    end
  end
  on_linux do
    on_arm do
      url "{BASE}/memar-linux-arm64.tar.gz"
      sha256 "{sha("memar-linux-arm64.tar.gz")}"
    end
    on_intel do
      url "{BASE}/memar-linux-x64.tar.gz"
      sha256 "{sha("memar-linux-x64.tar.gz")}"
    end
  end

  def install
    bin.install "memar"
    pkgshare.install "LICENSE", "THIRD-PARTY-NOTICES.txt"
  end

  test do
    assert_equal version.to_s, shell_output("#{{bin}}/memar --version").strip
    system bin/"memar", "tui", "--check"
  end
end
'''
scoop = {
    "version": VERSION, "description": "Architecture-first project scaffolding",
    "homepage": "https://github.com/VenuroM/memar", "license": "MIT",
    "architecture": {"64bit": {"url": BASE + "/memar-windows-x64.zip", "hash": sha("memar-windows-x64.zip")}},
    "bin": "memar.exe",
}
winget = f'''PackageIdentifier: Venuro.Memar
PackageVersion: {VERSION}
PackageLocale: en-US
Publisher: Venuro
PackageName: Memar
License: MIT
ShortDescription: Architecture-first project scaffolding
PackageUrl: https://github.com/VenuroM/memar
InstallerType: wix
Installers:
- Architecture: x64
  InstallerUrl: {BASE}/memar-windows-x64.msi
  InstallerSha256: {sha("memar-windows-x64.msi").upper()}
  Scope: machine
ManifestType: singleton
ManifestVersion: 1.6.0
'''
with zipfile.ZipFile(out / "package-manager-manifests.zip", "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("homebrew/Formula/memar.rb", formula)
    z.writestr("scoop/bucket/memar.json", json.dumps(scoop, indent=2) + "\n")
    z.writestr(f"winget/manifests/v/Venuro/Memar/{VERSION}/Venuro.Memar.yaml", winget)
for name in ("install.sh", "install.ps1"):
    shutil.copyfile(ROOT / "scripts" / name, out / name)
(out / "SHA256SUMS.txt").write_text("".join(f"{sha(name)}  {name}\n" for name in sorted(p.name for p in out.iterdir())), encoding="utf-8")
