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
    print(f"Checking {args[0]} {args[1]}", flush=True)
    # Wait for the command itself, not for every descendant to close a pipe.
    with tempfile.TemporaryFile() as output:
        result = subprocess.run([str(arg) for arg in args], stdin=subprocess.DEVNULL,
                                stdout=output, timeout=180, **kwargs)
        output.seek(0)
        text = output.read().decode("utf-8", errors="replace").strip()
        if result.returncode and "--json" in args:
            print(text, flush=True)
        result.check_returncode()
        return text


def windows_user_path():
    # JSON preserves leading/trailing whitespace in the original value.
    return json.loads(run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
        "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n"
        "ConvertTo-Json -Compress -InputObject ([Environment]::GetEnvironmentVariable('Path','User'))"))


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
    if not a.archive_only and a.fixture is None:
        p.error("--fixture is required for native upgrade tests")
    assets = a.output.resolve()
    base = f"memar-{a.platform}-{a.arch}"
    win = a.platform == "windows"
    exe = "memar.exe" if win else "memar"
    archive = assets / (base + (".zip" if win else ".tar.gz"))
    checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
    with tempfile.TemporaryDirectory(prefix="memar-test-") as work:
        env = dict(os.environ, MEMAR_HOME=str(Path(work) / "home"))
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
        before = windows_user_path() if win else None
        # Corrupt only a test copy of the checksum, never the release manifest.
        with tempfile.TemporaryDirectory(dir=work) as downloads:
            env["MEMAR_ASSET_DIR"] = downloads
            shutil.copyfile(archive, Path(downloads) / archive.name)
            sums = Path(downloads) / "SHA256SUMS.txt"
            sums.write_text(f"{'0' * 64}  {archive.name}\n")
            bad = subprocess.run([str(x) for x in install], cwd=work, env=env, capture_output=True, timeout=180)
            assert bad.returncode != 0 and not local.exists() and b"Checksum mismatch" in bad.stderr, bad.stderr
            sums.write_text(f"{checksum}  {archive.name}\n")
            for _ in range(2):
                run(*install, cwd=work, env=env)
                smoke(local, work, env)
            if win:
                expected = (before + ";" if before else "") + str(local.parent)
                assert windows_user_path() == (before if a.archive_only else expected), "Unexpected user PATH after reinstall"
            elif not a.archive_only:
                assert run("sh", "-c", '. "$HOME/.profile"; command -v memar', cwd=work, env=env) == str(local)
            # Execute uninstall from an extracted portable binary, avoiding Windows file locking.
            shutil.unpack_archive(str(archive), work)
            result = json.loads(run(Path(work) / exe, "uninstall", "--json", cwd=work, env=env))
            assert result["ok"] and result["binaryRemoved"]
            assert result["pathRemoved"] == (not a.archive_only)
            assert not local.exists()
            if win:
                assert windows_user_path() == before, "Uninstall did not restore the original user PATH"
            elif not a.archive_only:
                assert "# >>> memar >>>" not in (Path(work) / ".profile").read_text()
        env.pop("MEMAR_ASSET_DIR")
        if a.archive_only:
            return
        extension = {"windows": ".msi", "linux": ".deb", "darwin": ".pkg"}[a.platform]
        package = assets / (base + extension)
        older = a.fixture.resolve() / package.name
        if win:
            # CI is elevated; read persisted Machine PATH instead of inheriting stale runner PATH.
            def msi(action, pkg):
                print(f"Windows Installer {action} {pkg}", flush=True)
                log = Path(work) / "msi.log"
                try:
                    subprocess.run(["msiexec.exe", action, str(pkg), "/qn", "/norestart", "/l*v", str(log)],
                                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, timeout=180, check=True)
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                    if log.exists():
                        # Show diagnostics without dumping property values or the runner environment.
                        lines = log.read_bytes().decode("utf-8", errors="replace").replace("\x00", "").splitlines()
                        for line in [s for s in lines if s.startswith(("Action start", "Action ended", "Error "))][-15:]:
                            print(line, flush=True)
                    raise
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
