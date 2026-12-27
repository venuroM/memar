import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { MemarError, errorMessage } from "./errors.ts";

export type Platform = "win32" | "darwin" | "linux";

export interface ToolchainInstallMethod {
  /** Human-readable description of the official install source. */
  source: string;
  /** Exact command to run (shown to the user before executing). */
  command: string;
  /** Direct argv used for execution (no guessing). */
  exec: string[];
  /** Official download/docs URL. */
  url: string;
  /** Required helper binary (e.g. "winget", "brew", "curl", "apt-get", "dnf", "pacman"). */
  requires?: string;
  /** True when the system package manager needs root privileges (uses `sudo` if non-root). */
  needsRoot?: boolean;
}

interface LinuxPkgOptions {
  url: string;
  brew?: string;
  apt?: string[];
  dnf?: string[];
  pacman?: string[];
  zypper?: string[];
  apk?: string[];
  snap?: { pkg: string; classic?: boolean };
}

function linuxPkgMethods(opts: LinuxPkgOptions): ToolchainInstallMethod[] {
  const methods: ToolchainInstallMethod[] = [];
  if (opts.apt && opts.apt.length > 0) {
    const pkgs = opts.apt.join(" ");
    methods.push({
      source: `APT (${pkgs})`,
      command: `apt-get update && apt-get install -y ${pkgs}`,
      exec: ["sh", "-c", `apt-get update && apt-get install -y ${pkgs}`],
      url: opts.url,
      requires: "apt-get",
      needsRoot: true,
    });
  }
  if (opts.dnf && opts.dnf.length > 0) {
    const pkgs = opts.dnf.join(" ");
    methods.push({
      source: `DNF (${pkgs})`,
      command: `dnf install -y ${pkgs}`,
      exec: ["dnf", "install", "-y", ...opts.dnf],
      url: opts.url,
      requires: "dnf",
      needsRoot: true,
    });
  }
  if (opts.pacman && opts.pacman.length > 0) {
    const pkgs = opts.pacman.join(" ");
    methods.push({
      source: `Pacman (${pkgs})`,
      command: `pacman -Sy --noconfirm ${pkgs}`,
      exec: ["pacman", "-Sy", "--noconfirm", ...opts.pacman],
      url: opts.url,
      requires: "pacman",
      needsRoot: true,
    });
  }
  if (opts.zypper && opts.zypper.length > 0) {
    const pkgs = opts.zypper.join(" ");
    methods.push({
      source: `Zypper (${pkgs})`,
      command: `zypper --non-interactive install ${pkgs}`,
      exec: ["zypper", "--non-interactive", "install", ...opts.zypper],
      url: opts.url,
      requires: "zypper",
      needsRoot: true,
    });
  }
  if (opts.apk && opts.apk.length > 0) {
    const pkgs = opts.apk.join(" ");
    methods.push({
      source: `APK (${pkgs})`,
      command: `apk add --no-cache ${pkgs}`,
      exec: ["apk", "add", "--no-cache", ...opts.apk],
      url: opts.url,
      requires: "apk",
      needsRoot: true,
    });
  }
  if (opts.snap) {
    const args = opts.snap.classic ? ["install", opts.snap.pkg, "--classic"] : ["install", opts.snap.pkg];
    methods.push({
      source: `Snap (${opts.snap.pkg})`,
      command: `snap ${args.join(" ")}`,
      exec: ["snap", ...args],
      url: opts.url,
      requires: "snap",
      needsRoot: true,
    });
  }
  if (opts.brew) {
    methods.push({
      source: `Homebrew (${opts.brew})`,
      command: `brew install ${opts.brew}`,
      exec: ["brew", "install", opts.brew],
      url: opts.url,
      requires: "brew",
    });
  }
  return methods;
}

export interface ToolchainSpec {
  id: string;
  name: string;
  /** Binary candidates looked up on PATH in preference order. */
  binaries: string[];
  /** Arguments used to print the tool's version. */
  versionArgs: string[];
  /** Official homepage / download URL. */
  officialUrl: string;
  /** Short description shown in diagnostics and install prompts. */
  description: string;
  /** Official per-platform install methods (tried in order; first usable wins). */
  install: Partial<Record<Platform, ToolchainInstallMethod[]>>;
  /** Extra aliases that map to this toolchain (from YAML `requires`, `language`, or commands). */
  aliases?: string[];
  /** Optional note shown when automatic install isn't available. */
  manualNote?: string;
}

export interface DetectedToolchain {
  id: string;
  name: string;
  description: string;
  installed: boolean;
  binary: string | null;
  path: string | null;
  version: string | null;
  officialUrl: string;
  installMethod: ToolchainInstallMethod | null;
  canAutoInstall: boolean;
  manualNote?: string;
}

export interface ToolchainInstallResult {
  id: string;
  name: string;
  command: string;
  source: string;
  exitCode: number;
  ok: boolean;
  output: string;
  toolchain: DetectedToolchain;
}

/**
 * Known compilers, runtimes, and build tools.
 * Every install method uses the language's official installer or OS package manager.
 */
export const KNOWN_TOOLCHAINS: ToolchainSpec[] = [
  {
    id: "bun",
    name: "Bun",
    binaries: ["bun"],
    versionArgs: ["--version"],
    officialUrl: "https://bun.sh",
    description: "Fast JavaScript/TypeScript runtime, package manager, and bundler.",
    aliases: ["bunx"],
    install: {
      win32: [
        {
          source: "bun.sh official PowerShell installer",
          command: 'powershell -c "irm https://bun.sh/install.ps1 | iex"',
          exec: ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://bun.sh/install.ps1 | iex"],
          url: "https://bun.sh",
          requires: "powershell.exe",
        },
        {
          source: "winget (Oven-sh.Bun)",
          command: "winget install --id Oven-sh.Bun -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "Oven-sh.Bun", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://bun.sh",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "bun.sh official installer",
          command: "curl -fsSL https://bun.sh/install | bash",
          exec: ["sh", "-c", "curl -fsSL https://bun.sh/install | bash"],
          url: "https://bun.sh",
          requires: "curl",
        },
      ],
      linux: [
        {
          source: "bun.sh official installer",
          command: "curl -fsSL https://bun.sh/install | bash",
          exec: ["sh", "-c", "curl -fsSL https://bun.sh/install | bash"],
          url: "https://bun.sh",
          requires: "curl",
        },
      ],
    },
  },
  {
    id: "node",
    name: "Node.js",
    binaries: ["node"],
    versionArgs: ["--version"],
    officialUrl: "https://nodejs.org",
    description: "JavaScript runtime (includes npm and npx).",
    aliases: ["nodejs", "npm", "npx", "vite"],
    install: {
      win32: [
        {
          source: "winget (OpenJS.NodeJS.LTS)",
          command: "winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "OpenJS.NodeJS.LTS", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://nodejs.org",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (node)",
          command: "brew install node",
          exec: ["brew", "install", "node"],
          url: "https://nodejs.org",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://nodejs.org",
        apt: ["nodejs", "npm"],
        dnf: ["nodejs", "npm"],
        pacman: ["nodejs", "npm"],
        zypper: ["nodejs20", "npm20"],
        apk: ["nodejs", "npm"],
        brew: "node",
      }),
    },
    manualNote: "Install Node.js LTS from https://nodejs.org or via your distro package manager / nvm.",
  },
  {
    id: "python",
    name: "Python",
    binaries: ["python3", "python"],
    versionArgs: ["--version"],
    officialUrl: "https://www.python.org/downloads/",
    description: "Python interpreter and standard library (includes pip/venv).",
    aliases: ["python3", "pip", "pip3", "pytest", "uvicorn", "fastapi", "mypy", "ruff"],
    install: {
      win32: [
        {
          source: "winget (Python.Python.3.12)",
          command: "winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "Python.Python.3.12", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://www.python.org/downloads/",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (python)",
          command: "brew install python",
          exec: ["brew", "install", "python"],
          url: "https://www.python.org/downloads/",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://www.python.org/downloads/",
        apt: ["python3", "python3-venv", "python3-pip"],
        dnf: ["python3", "python3-pip"],
        pacman: ["python", "python-pip"],
        zypper: ["python3", "python3-pip"],
        apk: ["python3", "py3-pip"],
        brew: "python",
      }),
    },
    manualNote: "Install Python 3.11+ from https://www.python.org/downloads/ or your OS package manager (e.g. apt/dnf/pacman).",
  },
  {
    id: "go",
    name: "Go",
    binaries: ["go"],
    versionArgs: ["version"],
    officialUrl: "https://go.dev/dl/",
    description: "Go compiler and toolchain.",
    aliases: ["golang"],
    install: {
      win32: [
        {
          source: "winget (GoLang.Go)",
          command: "winget install --id GoLang.Go -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "GoLang.Go", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://go.dev/dl/",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (go)",
          command: "brew install go",
          exec: ["brew", "install", "go"],
          url: "https://go.dev/dl/",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://go.dev/dl/",
        apt: ["golang-go"],
        dnf: ["golang"],
        pacman: ["go"],
        zypper: ["go"],
        apk: ["go"],
        brew: "go",
      }),
    },
    manualNote: "Download the official archive from https://go.dev/dl/ and extract it to /usr/local/go.",
  },
  {
    id: "rust",
    name: "Rust (cargo)",
    binaries: ["cargo", "rustc"],
    versionArgs: ["--version"],
    officialUrl: "https://rustup.rs",
    description: "Rust compiler and Cargo package manager.",
    aliases: ["cargo", "rustc", "rustup"],
    install: {
      win32: [
        {
          source: "winget (Rustlang.Rustup)",
          command: "winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "Rustlang.Rustup", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://rustup.rs",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "rustup.rs official installer",
          command: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y",
          exec: ["sh", "-c", "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y"],
          url: "https://rustup.rs",
          requires: "curl",
        },
      ],
      linux: [
        {
          source: "rustup.rs official installer",
          command: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y",
          exec: ["sh", "-c", "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y"],
          url: "https://rustup.rs",
          requires: "curl",
        },
      ],
    },
  },
  {
    id: "java",
    name: "Java (JDK)",
    binaries: ["java"],
    versionArgs: ["-version"],
    officialUrl: "https://adoptium.net",
    description: "Java Development Kit (Eclipse Temurin LTS).",
    aliases: ["jdk", "javac"],
    install: {
      win32: [
        {
          source: "winget (EclipseAdoptium.Temurin.21.JDK)",
          command: "winget install --id EclipseAdoptium.Temurin.21.JDK -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "EclipseAdoptium.Temurin.21.JDK", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://adoptium.net",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (temurin)",
          command: "brew install --cask temurin",
          exec: ["brew", "install", "--cask", "temurin"],
          url: "https://adoptium.net",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://adoptium.net",
        apt: ["default-jdk"],
        dnf: ["java-21-openjdk-devel"],
        pacman: ["jdk-openjdk"],
        zypper: ["java-21-openjdk-devel"],
        apk: ["openjdk21"],
        brew: "openjdk",
      }),
    },
    manualNote: "Install Eclipse Temurin JDK 21 from https://adoptium.net or via your OS package manager.",
  },
  {
    id: "maven",
    name: "Maven",
    binaries: ["mvn"],
    versionArgs: ["--version"],
    officialUrl: "https://maven.apache.org/download.cgi",
    description: "Apache Maven build tool for JVM projects.",
    aliases: ["mvn"],
    install: {
      win32: [
        {
          source: "winget (Apache.Maven)",
          command: "winget install --id Apache.Maven -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "Apache.Maven", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://maven.apache.org/download.cgi",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (maven)",
          command: "brew install maven",
          exec: ["brew", "install", "maven"],
          url: "https://maven.apache.org/download.cgi",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://maven.apache.org/download.cgi",
        apt: ["maven"],
        dnf: ["maven"],
        pacman: ["maven"],
        zypper: ["maven"],
        apk: ["maven"],
        brew: "maven",
      }),
    },
    manualNote: "Download Apache Maven from https://maven.apache.org/download.cgi or install via your package manager.",
  },
  {
    id: "dotnet",
    name: ".NET SDK",
    binaries: ["dotnet"],
    versionArgs: ["--version"],
    officialUrl: "https://dotnet.microsoft.com/download",
    description: ".NET SDK for building C# and F# applications.",
    aliases: ["csharp", "c#", "net", ".net"],
    install: {
      win32: [
        {
          source: "winget (Microsoft.DotNet.SDK.8)",
          command: "winget install --id Microsoft.DotNet.SDK.8 -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "Microsoft.DotNet.SDK.8", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://dotnet.microsoft.com/download",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (dotnet-sdk)",
          command: "brew install --cask dotnet-sdk",
          exec: ["brew", "install", "--cask", "dotnet-sdk"],
          url: "https://dotnet.microsoft.com/download",
          requires: "brew",
        },
      ],
      linux: [
        {
          source: "Microsoft official dotnet-install script",
          command: "curl -fsSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel LTS",
          exec: ["sh", "-c", "curl -fsSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel LTS"],
          url: "https://dotnet.microsoft.com/download",
          requires: "curl",
        },
      ],
    },
  },
  {
    id: "gcc",
    name: "C Compiler (gcc/cc)",
    binaries: ["gcc", "cc", "clang"],
    versionArgs: ["--version"],
    officialUrl: "https://gcc.gnu.org",
    description: "C compiler toolchain.",
    aliases: ["c", "cc", "clang"],
    install: {
      win32: [
        {
          source: "winget (LLVM.LLVM — clang)",
          command: "winget install --id LLVM.LLVM -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "LLVM.LLVM", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://releases.llvm.org",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Xcode Command Line Tools",
          command: "xcode-select --install",
          exec: ["xcode-select", "--install"],
          url: "https://developer.apple.com/xcode/",
          requires: "xcode-select",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://gcc.gnu.org",
        apt: ["build-essential"],
        dnf: ["gcc"],
        pacman: ["base-devel"],
        zypper: ["gcc"],
        apk: ["build-base"],
      }),
    },
    manualNote: "Windows: install LLVM/Clang, MSYS2/MinGW, or Visual Studio Build Tools. Linux: install build-essential/gcc via your package manager.",
  },
  {
    id: "gpp",
    name: "C++ Compiler (g++/clang++)",
    binaries: ["g++", "clang++"],
    versionArgs: ["--version"],
    officialUrl: "https://gcc.gnu.org",
    description: "C++ compiler toolchain.",
    aliases: ["cpp", "c++", "g++", "clang++"],
    install: {
      win32: [
        {
          source: "winget (LLVM.LLVM — clang++)",
          command: "winget install --id LLVM.LLVM -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "LLVM.LLVM", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://releases.llvm.org",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Xcode Command Line Tools",
          command: "xcode-select --install",
          exec: ["xcode-select", "--install"],
          url: "https://developer.apple.com/xcode/",
          requires: "xcode-select",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://gcc.gnu.org",
        apt: ["g++"],
        dnf: ["gcc-c++"],
        pacman: ["base-devel"],
        zypper: ["gcc-c++"],
        apk: ["build-base"],
      }),
    },
    manualNote: "Windows: install LLVM/Clang, MSYS2/MinGW, or Visual Studio Build Tools. Linux: install g++ via your package manager.",
  },
  {
    id: "cmake",
    name: "CMake",
    binaries: ["cmake"],
    versionArgs: ["--version"],
    officialUrl: "https://cmake.org/download/",
    description: "Cross-platform build system generator for C and C++.",
    aliases: ["ctest"],
    install: {
      win32: [
        {
          source: "winget (Kitware.CMake)",
          command: "winget install --id Kitware.CMake -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "Kitware.CMake", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://cmake.org/download/",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (cmake)",
          command: "brew install cmake",
          exec: ["brew", "install", "cmake"],
          url: "https://cmake.org/download/",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://cmake.org/download/",
        apt: ["cmake"],
        dnf: ["cmake"],
        pacman: ["cmake"],
        zypper: ["cmake"],
        apk: ["cmake"],
        brew: "cmake",
      }),
    },
    manualNote: "Install CMake from https://cmake.org/download/ or via your OS package manager.",
  },
  {
    id: "ruby",
    name: "Ruby",
    binaries: ["ruby"],
    versionArgs: ["--version"],
    officialUrl: "https://www.ruby-lang.org/en/downloads/",
    description: "Ruby interpreter and RubyGems toolchain.",
    aliases: ["gem", "bundle", "bundler", "rubygems"],
    install: {
      win32: [
        {
          source: "winget (RubyInstallerTeam.RubyWithDevKit.3.3)",
          command: "winget install --id RubyInstallerTeam.RubyWithDevKit.3.3 -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "RubyInstallerTeam.RubyWithDevKit.3.3", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://rubyinstaller.org",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (ruby)",
          command: "brew install ruby",
          exec: ["brew", "install", "ruby"],
          url: "https://www.ruby-lang.org/en/downloads/",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://www.ruby-lang.org/en/downloads/",
        apt: ["ruby-full"],
        dnf: ["ruby"],
        pacman: ["ruby"],
        zypper: ["ruby"],
        apk: ["ruby"],
        brew: "ruby",
      }),
    },
    manualNote: "Install Ruby via https://www.ruby-lang.org/en/downloads/ or rbenv/mise.",
  },
  {
    id: "elixir",
    name: "Elixir",
    binaries: ["elixir"],
    versionArgs: ["--version"],
    officialUrl: "https://elixir-lang.org/install.html",
    description: "Elixir language runtime and Mix build tool.",
    aliases: ["mix"],
    install: {
      win32: [
        {
          source: "winget (ElixirLang.Elixir)",
          command: "winget install --id ElixirLang.Elixir -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "ElixirLang.Elixir", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://elixir-lang.org/install.html",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (elixir)",
          command: "brew install elixir",
          exec: ["brew", "install", "elixir"],
          url: "https://elixir-lang.org/install.html",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://elixir-lang.org/install.html",
        apt: ["elixir"],
        dnf: ["elixir"],
        pacman: ["elixir"],
        zypper: ["elixir"],
        apk: ["elixir"],
        brew: "elixir",
      }),
    },
    manualNote: "Install Elixir from https://elixir-lang.org/install.html or via asdf/mise.",
  },
  {
    id: "flutter",
    name: "Flutter",
    binaries: ["flutter"],
    versionArgs: ["--version"],
    officialUrl: "https://docs.flutter.dev/get-started/install",
    description: "Flutter SDK for multi-platform mobile, web, and desktop apps.",
    aliases: ["dart"],
    install: {
      win32: [
        {
          source: "winget (Google.Flutter)",
          command: "winget install --id Google.Flutter -e --accept-source-agreements --accept-package-agreements",
          exec: ["winget", "install", "--id", "Google.Flutter", "-e", "--accept-source-agreements", "--accept-package-agreements"],
          url: "https://docs.flutter.dev/get-started/install",
          requires: "winget",
        },
      ],
      darwin: [
        {
          source: "Homebrew (flutter)",
          command: "brew install --cask flutter",
          exec: ["brew", "install", "--cask", "flutter"],
          url: "https://docs.flutter.dev/get-started/install",
          requires: "brew",
        },
      ],
      linux: linuxPkgMethods({
        url: "https://docs.flutter.dev/get-started/install",
        snap: { pkg: "flutter", classic: true },
      }),
    },
    manualNote: "Download the official Flutter SDK from https://docs.flutter.dev/get-started/install and add flutter/bin to PATH.",
  },
];

const DEFAULT_WHICH = (command: string): string | null => {
  try {
    return Bun.which(command) ?? null;
  } catch {
    return null;
  }
};

function currentPlatform(platform: NodeJS.Platform = process.platform): Platform {
  if (platform === "win32") return "win32";
  if (platform === "darwin") return "darwin";
  return "linux";
}

export function parseVersionText(raw: string): string | null {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;
  const match = firstLine.match(/(?:^|[\s/:_-]|go|v)(\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9.]+)?)(?![\d.])/i);
  return match ? match[1]! : firstLine.slice(0, 40);
}

const WINDOWS_STORE_STUB_PATTERN = /was not found; run without arguments to install from the Microsoft Store/i;

function probeVersion(binaryPath: string, versionArgs: string[]): { usable: boolean; version: string | null } {
  const isWindowsAppsStub = process.platform === "win32" && /[\\/]Microsoft[\\/]WindowsApps[\\/]/i.test(binaryPath);
  try {
    const isWinScript = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(binaryPath);
    const quote = (a: string) => {
      const clean = a.replace(/[\r\n\0]/g, "");
      return /[\s"&|<>^%]/.test(clean) ? `"${clean.replace(/"/g, '\\"')}"` : clean;
    };
    const argv = isWinScript
      ? ["cmd.exe", "/d", "/s", "/c", `"${[binaryPath, ...versionArgs].map(quote).join(" ")}"`]
      : [binaryPath, ...versionArgs];
    const result = Bun.spawnSync(argv, {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 3000,
      windowsHide: true,
      windowsVerbatimArguments: isWinScript,
    });
    const stdout = result.stdout ? Buffer.from(result.stdout).toString("utf8") : "";
    const stderr = result.stderr ? Buffer.from(result.stderr).toString("utf8") : "";
    const combined = `${stdout}\n${stderr}`.trim();
    if (result.exitCode === 9009 || result.exitCode === 127 || WINDOWS_STORE_STUB_PATTERN.test(combined)) {
      return { usable: false, version: null };
    }
    if (isWindowsAppsStub && result.exitCode !== 0) {
      return { usable: false, version: null };
    }
    return { usable: true, version: result.exitCode === 0 ? parseVersionText(stdout || stderr) : null };
  } catch {
    return { usable: !isWindowsAppsStub, version: null };
  }
}

export interface DetectOptions {
  platform?: NodeJS.Platform;
  which?: (command: string) => string | null;
  /** Read version strings by spawning each found binary (default true). */
  includeVersion?: boolean;
}

/** Find a toolchain spec by id, binary name, or alias. */
export function findToolchainSpec(query: string): ToolchainSpec | undefined {
  const needle = query.trim().toLowerCase();
  if (!needle) return undefined;
  return KNOWN_TOOLCHAINS.find(
    (spec) =>
      spec.id === needle ||
      spec.binaries.some((bin) => bin.toLowerCase() === needle) ||
      (spec.aliases ?? []).some((alias) => alias.toLowerCase() === needle),
  );
}

function fallbackToolchainPaths(binary: string, platform: Platform): string[] {
  const home = homedir();
  if (platform === "win32") {
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
    const localAppData = process.env.LOCALAPPDATA ?? "";
    const dirs = [
      join(home, ".bun", "bin"),
      join(home, ".cargo", "bin"),
      join(programFiles, "nodejs"),
      join(programFiles, "Go", "bin"),
      join(programFiles, "CMake", "bin"),
      join(programFiles, "dotnet"),
      join(programFiles, "LLVM", "bin"),
      "C:\\msys64\\ucrt64\\bin",
      "C:\\msys64\\mingw64\\bin",
      ...(localAppData ? [join(localAppData, "Microsoft", "WinGet", "Links")] : []),
    ];
    return dirs.flatMap((dir) => [join(dir, `${binary}.exe`), join(dir, `${binary}.cmd`)]);
  }
  const dirs = [
    join(home, ".bun", "bin"),
    join(home, ".cargo", "bin"),
    join(home, ".local", "bin"),
    join(home, ".dotnet"),
    "/usr/local/go/bin",
    ...(platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : ["/home/linuxbrew/.linuxbrew/bin", "/snap/bin"]),
  ];
  return dirs.map((dir) => join(dir, binary));
}

function isRunningAsRoot(): boolean {
  try {
    return typeof process.getuid === "function" && process.getuid() === 0;
  } catch {
    return false;
  }
}

function pickInstallMethod(
  spec: ToolchainSpec,
  platform: Platform,
  whichFn: (command: string) => string | null,
): ToolchainInstallMethod | null {
  const methods = spec.install[platform] ?? [];
  const root = isRunningAsRoot();
  for (const method of methods) {
    if (method.requires && !whichFn(method.requires)) continue;
    if (method.needsRoot && !root) {
      if (!whichFn("sudo")) continue;
      const isShellWrapped = method.exec[0] === "sh" && method.exec[1] === "-c" && method.exec.length === 3;
      const exec = isShellWrapped ? ["sudo", "sh", "-c", method.exec[2]!] : ["sudo", ...method.exec];
      return {
        ...method,
        command: `sudo ${method.command}`,
        exec,
      };
    }
    return method;
  }
  return null;
}

/** Inspect a single toolchain spec on the current machine. */
export function detectToolchain(spec: ToolchainSpec, options: DetectOptions = {}): DetectedToolchain {
  const whichFn = options.which ?? DEFAULT_WHICH;
  const useFallback = !options.which;
  const platform = currentPlatform(options.platform);
  const includeVersion = options.includeVersion !== false;

  let binary: string | null = null;
  let path: string | null = null;
  let version: string | null = null;
  for (const candidate of spec.binaries) {
    let found = whichFn(candidate);
    if (!found && useFallback) {
      found = fallbackToolchainPaths(candidate, platform).find((p) => existsSync(p)) ?? null;
    }
    if (!found) continue;
    if (includeVersion) {
      const probe = probeVersion(found, spec.versionArgs);
      if (!probe.usable) continue;
      version = probe.version;
    }
    binary = candidate;
    path = found;
    break;
  }

  const installMethod = pickInstallMethod(spec, platform, whichFn);

  const detected: DetectedToolchain = {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    installed: Boolean(path),
    binary,
    path,
    version,
    officialUrl: spec.officialUrl,
    installMethod,
    canAutoInstall: Boolean(installMethod),
  };
  if (spec.manualNote) detected.manualNote = spec.manualNote;
  return detected;
}

/** Detect every known toolchain on the current machine. */
export function detectAllToolchains(options: DetectOptions = {}): DetectedToolchain[] {
  return KNOWN_TOOLCHAINS.map((spec) => detectToolchain(spec, options));
}

function extractLeadingCommand(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  // Skip shell builtins / env assignments / relative executables (e.g. ./build/app).
  const first = trimmed.split(/\s+/)[0]!;
  if (!first || first.includes("=") || first.startsWith(".") || first.startsWith("/") || first.includes("\\")) {
    return null;
  }
  return first.toLowerCase();
}

export interface BlueprintToolHint {
  language: string;
  runtime?: string;
  requires?: string[];
  after?: string[];
}

/**
 * Determine which toolchain specs a blueprint needs.
 * Combines explicit `requires`, `language`/`runtime`, and leading executables in `after`.
 */
export function resolveRequiredToolchainSpecs(blueprint: BlueprintToolHint): ToolchainSpec[] {
  const found = new Map<string, ToolchainSpec>();
  const add = (query: string | undefined) => {
    if (!query) return;
    const spec = findToolchainSpec(query);
    if (spec) found.set(spec.id, spec);
  };

  for (const req of blueprint.requires ?? []) add(req);

  const lang = blueprint.language.trim().toLowerCase();
  const runtime = blueprint.runtime?.trim().toLowerCase() ?? "";

  if (runtime.includes("bun")) add("bun");
  else if (runtime.includes("node") || runtime.includes("vite")) add("node");
  else if (runtime.includes("cargo")) add("rust");
  else if (runtime.includes("maven")) {
    add("java");
    add("maven");
  } else if (runtime.includes(".net") || runtime.includes("dotnet")) add("dotnet");
  else if (runtime.includes("cmake")) add("cmake");
  else if (runtime.includes("mix")) add("elixir");
  else if (runtime.includes("ruby")) add("ruby");
  else if (runtime.includes("flutter")) add("flutter");

  if (lang === "python") add("python");
  else if (lang === "go") add("go");
  else if (lang === "rust") add("rust");
  else if (lang === "java") add("java");
  else if (lang === "c#" || lang === "csharp") add("dotnet");
  else if (lang === "c") add("gcc");
  else if (lang === "c++" || lang === "cpp") add("gpp");
  else if (lang === "ruby") add("ruby");
  else if (lang === "elixir") add("elixir");
  else if (lang === "dart" || lang === "flutter") add("flutter");
  else if ((lang === "typescript" || lang === "javascript") && !runtime.includes("bun")) add("node");

  for (const command of blueprint.after ?? []) {
    const bin = extractLeadingCommand(command);
    if (bin) add(bin);
  }

  return [...found.values()];
}

/** Check all toolchains required by a blueprint. */
export function checkBlueprintToolchains(blueprint: BlueprintToolHint, options: DetectOptions = {}): DetectedToolchain[] {
  return resolveRequiredToolchainSpecs(blueprint).map((spec) => detectToolchain(spec, options));
}

export interface InstallToolchainOptions {
  /** Must be explicitly true so installers can never run accidentally. */
  confirmed: boolean;
  platform?: NodeJS.Platform;
  which?: (command: string) => string | null;
  /** Attach directly to the user's terminal (CLI / TUI interactive mode). */
  inheritStdio?: boolean;
  /** Optional streaming callback when capturing output. */
  onOutput?: (chunk: string) => void;
}

/**
 * Install a missing toolchain from its official source.
 * Refuses to run without `confirmed: true` and fails cleanly when no official automated installer exists.
 */
export async function installToolchain(id: string, options: InstallToolchainOptions): Promise<ToolchainInstallResult> {
  if (!options.confirmed) {
    throw new MemarError("USAGE", "Refusing to install a toolchain without explicit confirmation.");
  }
  const spec = findToolchainSpec(id);
  if (!spec) {
    throw new MemarError("NOT_FOUND", `Unknown toolchain "${id}".`, {
      hint: `Known toolchains: ${KNOWN_TOOLCHAINS.map((item) => item.id).join(", ")}.`,
    });
  }
  const whichFn = options.which ?? DEFAULT_WHICH;
  const platform = currentPlatform(options.platform);
  const method = pickInstallMethod(spec, platform, whichFn);
  if (!method) {
    throw new MemarError(
      "UNSUPPORTED",
      `Automatic installation is not available for ${spec.name} on this system.`,
      {
        hint: spec.manualNote
          ? `${spec.manualNote} (${spec.officialUrl})`
          : `Install ${spec.name} from its official site: ${spec.officialUrl}`,
      },
    );
  }

  let output = "";
  let exitCode = 1;
  try {
    if (options.inheritStdio) {
      const child = Bun.spawn(method.exec, {
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      });
      exitCode = await child.exited;
    } else {
      const child = Bun.spawn(method.exec, {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const readStream = async (stream: ReadableStream<Uint8Array> | null): Promise<string> => {
        if (!stream) return "";
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        let text = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          text += chunk;
          options.onOutput?.(chunk);
        }
        const tail = decoder.decode();
        if (tail) {
          text += tail;
          options.onOutput?.(tail);
        }
        return text;
      };
      const [outText, errText, code] = await Promise.all([
        readStream(child.stdout),
        readStream(child.stderr),
        child.exited,
      ]);
      output = `${outText}${errText}`.trim();
      exitCode = code;
    }
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not start installer for ${spec.name}: ${errorMessage(error)}`, {
      hint: `Try running it manually: ${method.command}`,
      cause: error,
    });
  }

  const toolchain = detectToolchain(spec, { platform: options.platform, which: options.which });
  return {
    id: spec.id,
    name: spec.name,
    command: method.command,
    source: method.source,
    exitCode,
    ok: exitCode === 0,
    output,
    toolchain,
  };
}
