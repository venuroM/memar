import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { VERSION } from "../src/version.ts";

type TargetPlatform = "windows" | "linux" | "darwin";
type TargetArch = "x64" | "arm64";

const ROOT = resolve(import.meta.dir, "..");
const PKG_VERSION = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;

if (PKG_VERSION !== VERSION) {
  throw new Error(`Version mismatch: package.json=${PKG_VERSION}, src/version.ts=${VERSION}`);
}

const HOST_PLATFORM: Partial<Record<NodeJS.Platform, TargetPlatform>> = {
  win32: "windows",
  linux: "linux",
  darwin: "darwin",
};

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

function run(cmd: string[], cwd?: string): void {
  const result = Bun.spawnSync(cmd, { cwd, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) {
    fail(`Command failed (${result.exitCode}): ${cmd.join(" ")}`);
  }
}

function copyFileWithMode(src: string, dst: string, mode = 0o644): void {
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  chmodSync(dst, mode);
}

function parseFlag(args: string[], name: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === `--${name}` && args[i + 1]) return args[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

function verifyBinary(binaryPath: string, platform: TargetPlatform, arch: TargetArch): void {
  const fd = openSync(binaryPath, "r");
  try {
    const head = Buffer.alloc(64);
    readSync(fd, head, 0, 64, 0);
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);

    if (platform === "windows") {
      if (head[0] !== 0x4d || head[1] !== 0x5a) fail("Not a PE executable");
      const peOffset = view.getUint32(60, true);
      const pe = Buffer.alloc(6);
      readSync(fd, pe, 0, 6, peOffset);
      if (
        pe[0] !== 0x50 ||
        pe[1] !== 0x45 ||
        pe[2] !== 0x00 ||
        pe[3] !== 0x00 ||
        pe[4] !== 0x64 ||
        pe[5] !== 0x86
      ) {
        fail("Not an x64 PE executable");
      }
      return;
    }

    if (platform === "linux") {
      if (
        head[0] !== 0x7f ||
        head[1] !== 0x45 ||
        head[2] !== 0x4c ||
        head[3] !== 0x46 ||
        head[4] !== 0x02 ||
        head[5] !== 0x01
      ) {
        fail("Not a 64-bit little-endian ELF");
      }
      const machine = view.getUint16(18, true);
      const expected = arch === "x64" ? 62 : 183;
      if (machine !== expected) fail(`ELF architecture mismatch (got ${machine}, expected ${expected})`);
      return;
    }

    if (head[0] !== 0xcf || head[1] !== 0xfa || head[2] !== 0xed || head[3] !== 0xfe) {
      fail("Not a 64-bit Mach-O");
    }
    const cpu = view.getUint32(4, true);
    const expected = arch === "x64" ? 0x01000007 : 0x0100000c;
    if (cpu !== expected) fail(`Mach-O architecture mismatch (got ${cpu}, expected ${expected})`);
  } finally {
    closeSync(fd);
  }
}

function collectThirdPartyNotices(platform: TargetPlatform, arch: TargetArch): string {
  const nativeName = `core-${platform === "windows" ? "win32" : platform}-${arch}`;
  const nativeDir = join(ROOT, "node_modules", "@opentui", nativeName);
  if (!existsSync(nativeDir) || !statSync(nativeDir).isDirectory()) {
    fail(`OpenTUI dependency missing: ${nativeDir}`);
  }

  const notices: string[] = [`OpenTUI native package: ${nativeName}`];
  const prefixes = ["LICENSE", "AUTHORS", "PATENTS", "FFMPEG-SOURCE"];

  for (const name of readdirSync(nativeDir).sort()) {
    const file = join(nativeDir, name);
    if (statSync(file).isFile() && prefixes.some((prefix) => name.startsWith(prefix))) {
      notices.push(`\n--- ${name} ---\n`, readFileSync(file, "utf8"));
    }
  }

  for (const pkg of ["@opentui/core", "@opentui/react", "react", "yaml"]) {
    const dir = join(ROOT, "node_modules", ...pkg.split("/"));
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name);
      if (name.startsWith("LICENSE") && statSync(file).isFile()) {
        notices.push(`\n--- ${pkg}/${name} ---\n`, readFileSync(file, "utf8"));
      }
    }
  }

  return notices.join("\n");
}

function zipDirectory(sourceDir: string, destinationZip: string): void {
  rmSync(destinationZip, { force: true });
  if (process.platform === "win32") {
    const escapedSrc = sourceDir.replace(/'/g, "''");
    const escapedDst = destinationZip.replace(/'/g, "''");
    run([
      "powershell.exe",
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${escapedSrc}', '${escapedDst}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
    ]);
    return;
  }
  run(["zip", "-q", "-r", destinationZip, "."], sourceDir);
}

function sha256File(filePath: string): string {
  const hasher = new Bun.CryptoHasher("sha256");
  const fd = openSync(filePath, "r");
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hasher.update(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hasher.digest("hex");
}

function packageTarget(args: string[]): void {
  const binaryArg = parseFlag(args, "binary");
  const outputArg = parseFlag(args, "output");
  const platformArg = parseFlag(args, "platform") as TargetPlatform | undefined;
  const archArg = parseFlag(args, "arch") as TargetArch | undefined;

  if (!binaryArg || !outputArg || !platformArg || !archArg) {
    fail("Usage: bun run scripts/release.ts package --binary <path> --output <dir> --platform <windows|linux|darwin> --arch <x64|arm64>");
  }
  if (HOST_PLATFORM[process.platform] !== platformArg) fail("Use native runner");
  if (process.arch !== archArg) fail("Runner architecture mismatch");

  const binary = resolve(binaryArg);
  const output = resolve(outputArg);
  verifyBinary(binary, platformArg, archArg);
  mkdirSync(output, { recursive: true });

  const base = `memar-${platformArg}-${archArg}`;
  const exe = platformArg === "windows" ? "memar.exe" : "memar";
  const temp = mkdtempSync(join(tmpdir(), "memar-package-"));

  try {
    const stage = join(temp, "portable");
    copyFileWithMode(binary, join(stage, exe), 0o755);
    copyFileWithMode(join(ROOT, "LICENSE"), join(stage, "LICENSE"), 0o644);
    writeFileSync(join(stage, "THIRD-PARTY-NOTICES.txt"), collectThirdPartyNotices(platformArg, archArg), "utf8");

    if (platformArg === "windows") {
      zipDirectory(stage, join(output, `${base}.zip`));
      run([
        "wix",
        "build",
        "-ext",
        "WixToolset.UI.wixext",
        "-arch",
        "x64",
        "-d",
        `Version=${VERSION}`,
        "-d",
        `Payload=${stage}`,
        "-d",
        `LicenseRtf=${join(ROOT, "packaging", "LICENSE.rtf")}`,
        join(ROOT, "packaging", "windows.wxs"),
        "-o",
        join(output, `${base}.msi`),
      ]);
      return;
    }

    const stageFiles = readdirSync(stage).sort();
    run(["tar", "-czf", join(output, `${base}.tar.gz`), "-C", stage, ...stageFiles]);

    const pkgroot = join(temp, "root");
    const prefix = platformArg === "darwin" ? join(pkgroot, "usr", "local") : join(pkgroot, "usr");
    const docDir = platformArg === "darwin" ? join(prefix, "share", "memar") : join(prefix, "share", "doc", "memar");

    copyFileWithMode(join(stage, exe), join(prefix, "bin", "memar"), 0o755);
    copyFileWithMode(join(stage, "LICENSE"), join(docDir, "LICENSE"), 0o644);
    copyFileWithMode(join(stage, "THIRD-PARTY-NOTICES.txt"), join(docDir, "THIRD-PARTY-NOTICES.txt"), 0o644);

    if (platformArg === "linux") {
      const debArch = archArg === "x64" ? "amd64" : "arm64";
      const glibcMin = archArg === "x64" ? "2.35" : "2.39";
      const controlDir = join(pkgroot, "DEBIAN");
      mkdirSync(controlDir, { recursive: true });
      writeFileSync(
        join(controlDir, "control"),
        [
          "Package: memar",
          `Version: ${VERSION}`,
          `Architecture: ${debArch}`,
          "Maintainer: Venuro <https://github.com/VenuroM>",
          "Section: devel",
          "Priority: optional",
          `Depends: libc6 (>= ${glibcMin})`,
          "Description: Architecture-first project scaffolding",
          "",
        ].join("\n"),
        "utf8",
      );
      run(["dpkg-deb", "--root-owner-group", "--build", pkgroot, join(output, `${base}.deb`)]);
      return;
    }

    copyFileWithMode(join(ROOT, "packaging", "uninstall-macos.sh"), join(docDir, "uninstall.sh"), 0o755);
    run([
      "pkgbuild",
      "--root",
      pkgroot,
      "--identifier",
      "com.venuro.memar",
      "--version",
      VERSION,
      "--install-location",
      "/",
      "--ownership",
      "recommended",
      join(output, `${base}.pkg`),
    ]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function buildManifests(args: string[]): void {
  const outArg = args[0];
  if (!outArg) fail("Usage: bun run scripts/release.ts manifests <release-assets-dir>");

  const out = resolve(outArg);
  const expected = [
    "memar-darwin-arm64.pkg",
    "memar-darwin-arm64.tar.gz",
    "memar-darwin-x64.pkg",
    "memar-darwin-x64.tar.gz",
    "memar-linux-arm64.deb",
    "memar-linux-arm64.tar.gz",
    "memar-linux-x64.deb",
    "memar-linux-x64.tar.gz",
    "memar-windows-x64.msi",
    "memar-windows-x64.zip",
  ].sort();

  const actual = readdirSync(out).sort();
  if (actual.length !== expected.length || actual.some((name, i) => name !== expected[i])) {
    fail(`Unexpected or missing release files. Found: ${actual.join(", ")}`);
  }
  for (const name of expected) {
    if (statSync(join(out, name)).size <= 0) fail(`Empty release file: ${name}`);
  }

  const baseUrl = `https://github.com/VenuroM/memar/releases/download/v${VERSION}`;
  const sha = (name: string) => sha256File(join(out, name));

  const formula = `class Memar < Formula
  desc "Architecture-first project scaffolding"
  homepage "https://github.com/VenuroM/memar"
  version "${VERSION}"
  license "MIT"

  on_macos do
    on_arm do
      url "${baseUrl}/memar-darwin-arm64.tar.gz"
      sha256 "${sha("memar-darwin-arm64.tar.gz")}"
    end
    on_intel do
      url "${baseUrl}/memar-darwin-x64.tar.gz"
      sha256 "${sha("memar-darwin-x64.tar.gz")}"
    end
  end
  on_linux do
    on_arm do
      url "${baseUrl}/memar-linux-arm64.tar.gz"
      sha256 "${sha("memar-linux-arm64.tar.gz")}"
    end
    on_intel do
      url "${baseUrl}/memar-linux-x64.tar.gz"
      sha256 "${sha("memar-linux-x64.tar.gz")}"
    end
  end

  def install
    bin.install "memar"
    pkgshare.install "LICENSE", "THIRD-PARTY-NOTICES.txt"
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/memar --version").strip
    system bin/"memar", "tui", "--check"
  end
end
`;

  const scoop = {
    version: VERSION,
    description: "Architecture-first project scaffolding",
    homepage: "https://github.com/VenuroM/memar",
    license: "MIT",
    architecture: {
      "64bit": {
        url: `${baseUrl}/memar-windows-x64.zip`,
        hash: sha("memar-windows-x64.zip"),
      },
    },
    bin: "memar.exe",
  };

  const winget = `PackageIdentifier: Venuro.Memar
PackageVersion: ${VERSION}
PackageLocale: en-US
Publisher: Venuro
PackageName: Memar
License: MIT
ShortDescription: Architecture-first project scaffolding
PackageUrl: https://github.com/VenuroM/memar
InstallerType: wix
Installers:
- Architecture: x64
  InstallerUrl: ${baseUrl}/memar-windows-x64.msi
  InstallerSha256: ${sha("memar-windows-x64.msi").toUpperCase()}
  Scope: machine
ManifestType: singleton
ManifestVersion: 1.6.0
`;

  const temp = mkdtempSync(join(tmpdir(), "memar-manifests-"));
  try {
    const writeManifest = (relPath: string, content: string) => {
      const target = join(temp, ...relPath.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    };
    writeManifest("homebrew/Formula/memar.rb", formula);
    writeManifest("scoop/bucket/memar.json", JSON.stringify(scoop, null, 2) + "\n");
    writeManifest(`winget/manifests/v/Venuro/Memar/${VERSION}/Venuro.Memar.yaml`, winget);
    zipDirectory(temp, join(out, "package-manager-manifests.zip"));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }

  for (const installer of ["install.sh", "install.ps1"]) {
    copyFileSync(join(ROOT, "scripts", installer), join(out, installer));
  }

  const assets = readdirSync(out)
    .filter((name) => name !== "SHA256SUMS.txt")
    .sort();
  const sums = assets.map((name) => `${sha(name)}  ${name}\n`).join("");
  writeFileSync(join(out, "SHA256SUMS.txt"), sums, "utf8");
}

const [command, ...rest] = process.argv.slice(2);
if (command === "package") {
  packageTarget(rest);
} else if (command === "manifests") {
  buildManifests(rest);
} else {
  fail("Usage: bun run scripts/release.ts <package|manifests> [options]");
}
