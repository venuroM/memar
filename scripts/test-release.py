"""Exercise the released application from the installed location, not the source tree."""
import argparse
import hashlib
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text())["version"]


def run(*args, **kwargs):
    return subprocess.check_output([str(arg) for arg in args], encoding="utf-8", errors="replace", timeout=180, **kwargs).strip()


def smoke(binary, work, env):
    assert run(binary, "--version", cwd=work, env=env) == VERSION
    run(binary, "--help", cwd=work, env=env)
    run(binary, "list", cwd=work, env=env)
    run(binary, "docs", cwd=work, env=env)
    assert "OK" in run(binary, "tui", "--check", cwd=work, env=env)
    project = Path(work) / ("project-" + str(time.time_ns()))
    run(binary, "new", "web-static", project, "-y", "--json", cwd=work, env=env)
    assert (project / "index.html").is_file()
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen([str(binary), "web", "--no-open", "--port", str(port)], cwd=work, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            assert proc.poll() is None, "Web Studio exited"
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/assets/app.js", timeout=2) as response:
                    assert len(response.read()) > 100
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("Web Studio failed to start")
    finally:
        proc.terminate()
        proc.wait(timeout=15)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--fixture", type=Path)
    p.add_argument("--platform", required=True)
    p.add_argument("--arch", required=True)
    p.add_argument("--archive-only", action="store_true")
    a = p.parse_args()
    assets = a.output.resolve()
    base = f"memar-{a.platform}-{a.arch}"
    win = a.platform == "windows"
    exe = "memar.exe" if win else "memar"
    archive = assets / (base + (".zip" if win else ".tar.gz"))
    checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
    (assets / "SHA256SUMS.txt").write_text(f"{checksum}  {archive.name}\n")
    with tempfile.TemporaryDirectory(prefix="memar-test-") as work:
        env = dict(os.environ, MEMAR_HOME=str(Path(work) / "home"), MEMAR_ASSET_DIR=str(assets))
        if win:
            env["PATH"] = os.path.join(env["SYSTEMROOT"], "System32")
            env.pop("PSMODULEPATH", None)
            env["PATH"] += os.pathsep + os.path.join(env["SYSTEMROOT"], "System32", "WindowsPowerShell", "v1.0")
        else:
            env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin"
            env["HOME"] = work
        # Offline installer scripts: verify archive digest, install, reinstall, uninstall.
        env["MEMAR_NO_PATH"] = "1" if a.archive_only else "0"
        install = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ROOT / "scripts/install.ps1"] if win else ["sh", ROOT / "scripts/install.sh"]
        local = Path(env["MEMAR_HOME"]) / "bin" / exe
        try:
            # Refuse a mismatched checksum without changing an existing binary.
            sums = assets / "SHA256SUMS.txt"
            sums.write_text(f"{'0' * 64}  {archive.name}\n")
            bad = subprocess.run([str(x) for x in install], cwd=work, env=env, capture_output=True, timeout=180)
            assert bad.returncode != 0 and not local.exists(), "Invalid archive was installed"
            sums.write_text(f"{checksum}  {archive.name}\n")
            for _ in range(2):
                run(*install, cwd=work, env=env)
                smoke(local, work, env)
            if not a.archive_only:
                if win:
                    path = run("powershell.exe", "-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('Path','User')")
                    assert str(local.parent).lower() in path.lower()
                else:
                    assert run("sh", "-c", '. "$HOME/.profile"; command -v memar', cwd=work, env=env) == str(local)
            # Execute uninstall from an extracted portable binary, avoiding Windows file locking.
            shutil.unpack_archive(str(archive), work)
            run(Path(work) / exe, "uninstall", cwd=work, env=env)
            assert not local.exists()
            if not a.archive_only:
                if win:
                    path = run("powershell.exe", "-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('Path','User')")
                    assert str(local.parent).lower() not in path.lower()
                else:
                    assert "# >>> memar >>>" not in (Path(work) / ".profile").read_text()
        finally:
            (assets / "SHA256SUMS.txt").unlink(missing_ok=True)
        if a.archive_only:
            return
        extension = {"windows": ".msi", "linux": ".deb", "darwin": ".pkg"}[a.platform]
        package = assets / (base + extension)
        older = a.fixture.resolve() / package.name
        if win:
            # CI is elevated; read persisted Machine PATH instead of inheriting stale runner PATH.
            def msi(action, pkg):
                run("msiexec.exe", action, pkg, "/qn", "/norestart", "/l*v", Path(work) / "msi.log")
            for pkg, version in ((older, "1.0.0"), (package, VERSION)):
                msi("/i", pkg)
                installed_versions = run("powershell.exe", "-NoProfile", "-Command",
                    "(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -eq 'Memar').DisplayVersion")
                assert installed_versions == version, f"Unexpected MSI registration: {installed_versions}"
                machine_path = run("powershell.exe", "-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('Path','Machine')")
                installed_bin = Path(os.environ["ProgramFiles"]) / "Memar" / exe
                assert str(installed_bin.parent).lower() in machine_path.lower()
                env["PATH"] = os.path.expandvars(machine_path)
                resolved = shutil.which("memar.exe", path=env["PATH"])
                assert resolved and Path(resolved) == installed_bin
                smoke(resolved, work, env)
            msi("/x", package)
            assert not installed_bin.exists()
            assert str(installed_bin.parent).lower() not in run("powershell.exe", "-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('Path','Machine')").lower()
        elif a.platform == "linux":
            for pkg, version in ((older, "1.0.0"), (package, VERSION)):
                run("sudo", "dpkg", "-i", pkg)
                smoke("memar", work, env)
                assert run("dpkg-query", "-W", "-f=${Version}", "memar") == version
            run("sudo", "dpkg", "-r", "memar")
            assert not Path("/usr/bin/memar").exists()
        else:
            for pkg, version in ((older, "1.0.0"), (package, VERSION)):
                run("sudo", "installer", "-pkg", pkg, "-target", "/")
                smoke("memar", work, env)
                assert f"version: {version}" in run("pkgutil", "--pkg-info", "com.venuro.memar")
            run("sudo", "/usr/local/share/memar/uninstall.sh")
            assert not Path("/usr/local/bin/memar").exists()


if __name__ == "__main__":
    main()
