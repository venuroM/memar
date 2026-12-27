import { describe, expect, test } from "bun:test";
import {
  KNOWN_TOOLCHAINS,
  checkBlueprintToolchains,
  detectToolchain,
  findToolchainSpec,
  installToolchain,
  parseVersionText,
  resolveRequiredToolchainSpecs,
} from "../src/core/toolchain.ts";
import { expectMemarError } from "./helpers.ts";

describe("toolchain specs", () => {
  test("finds specs by id, binary, and alias", () => {
    expect(findToolchainSpec("bun")?.id).toBe("bun");
    expect(findToolchainSpec("npm")?.id).toBe("node");
    expect(findToolchainSpec("cargo")?.id).toBe("rust");
    expect(findToolchainSpec("mvn")?.id).toBe("maven");
    expect(findToolchainSpec("dart")?.id).toBe("flutter");
    expect(findToolchainSpec("does-not-exist")).toBeUndefined();
  });

  test("every known toolchain has an official URL, binaries, and install methods for win32, darwin, and linux", () => {
    for (const spec of KNOWN_TOOLCHAINS) {
      expect(spec.officialUrl.startsWith("https://")).toBe(true);
      expect(spec.binaries.length).toBeGreaterThan(0);
      expect((spec.install.win32 ?? []).length).toBeGreaterThan(0);
      expect((spec.install.darwin ?? []).length).toBeGreaterThan(0);
      expect((spec.install.linux ?? []).length).toBeGreaterThan(0);
    }
  });

  test("picks the right Linux package manager and adds sudo when non-root", () => {
    const goSpec = findToolchainSpec("go")!;
    const onUbuntu = detectToolchain(goSpec, {
      platform: "linux",
      includeVersion: false,
      which: (bin) => (bin === "apt-get" || bin === "sudo" ? `/usr/bin/${bin}` : null),
    });
    expect(onUbuntu.canAutoInstall).toBe(true);
    expect(onUbuntu.installMethod?.source).toContain("APT");
    expect(onUbuntu.installMethod?.command).toContain("apt-get install -y golang-go");

    const onArch = detectToolchain(goSpec, {
      platform: "linux",
      includeVersion: false,
      which: (bin) => (bin === "pacman" || bin === "sudo" ? `/usr/bin/${bin}` : null),
    });
    expect(onArch.canAutoInstall).toBe(true);
    expect(onArch.installMethod?.source).toContain("Pacman");

    const onLinuxbrewNoSudo = detectToolchain(goSpec, {
      platform: "linux",
      includeVersion: false,
      which: (bin) => (bin === "brew" ? "/home/linuxbrew/.linuxbrew/bin/brew" : null),
    });
    expect(onLinuxbrewNoSudo.canAutoInstall).toBe(true);
    expect(onLinuxbrewNoSudo.installMethod?.source).toContain("Homebrew");
    expect(onLinuxbrewNoSudo.installMethod?.exec[0]).toBe("brew");
  });

  test("extracts clean versions from common runtime outputs", () => {
    expect(parseVersionText("1.4.5")).toBe("1.4.5");
    expect(parseVersionText("v24.22.0")).toBe("24.22.0");
    expect(parseVersionText("go version go1.27.3 windows/amd64")).toBe("1.27.3");
    expect(parseVersionText("Python 3.12.8")).toBe("3.12.8");
    expect(parseVersionText("rustc 1.84.0 (9fc6b4312 2025-01-07)")).toBe("1.84.0");
    expect(parseVersionText("Flutter 3.27.1 • channel stable")).toBe("3.27.1");
    expect(parseVersionText("")).toBeNull();
  });
});

describe("detectToolchain", () => {
  test("reports installed and missing states using injected which", () => {
    const rustSpec = findToolchainSpec("rust")!;
    const present = detectToolchain(rustSpec, {
      platform: "linux",
      includeVersion: false,
      which: (bin) => (bin === "cargo" ? "/usr/bin/cargo" : bin === "curl" ? "/usr/bin/curl" : null),
    });
    expect(present.installed).toBe(true);
    expect(present.binary).toBe("cargo");
    expect(present.path).toBe("/usr/bin/cargo");
    expect(present.canAutoInstall).toBe(true);

    const missing = detectToolchain(rustSpec, {
      platform: "win32",
      includeVersion: false,
      which: (bin) => (bin === "winget" ? "C:\\winget.exe" : null),
    });
    expect(missing.installed).toBe(false);
    expect(missing.canAutoInstall).toBe(true);
    expect(missing.installMethod?.source).toContain("winget");

    const manual = detectToolchain(rustSpec, {
      platform: "win32",
      includeVersion: false,
      which: () => null,
    });
    expect(manual.installed).toBe(false);
    expect(manual.canAutoInstall).toBe(false);
    expect(manual.installMethod).toBeNull();
  });
});

describe("resolveRequiredToolchainSpecs", () => {
  test("combines explicit requires, language/runtime, and after commands", () => {
    const specs = resolveRequiredToolchainSpecs({
      language: "TypeScript",
      runtime: "Bun",
      requires: ["python"],
      after: ["npm install", "bun test", "./local/script"],
    });
    const ids = specs.map((s) => s.id);
    expect(ids).toContain("bun");
    expect(ids).toContain("python");
    expect(ids).toContain("node");
  });

  test("checks blueprint toolchains cleanly", () => {
    const result = checkBlueprintToolchains(
      { language: "Go", after: ["go test ./..."] },
      { includeVersion: false, which: () => null },
    );
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("go");
    expect(result[0]!.installed).toBe(false);
  });
});

describe("installToolchain guards", () => {
  test("refuses to run without explicit confirmation", async () => {
    let caught: unknown;
    try {
      await installToolchain("bun", { confirmed: false });
    } catch (error) {
      caught = error;
    }
    expectMemarError(() => {
      throw caught;
    }, "USAGE");
  });

  test("rejects unknown toolchain ids and unsupported platforms", async () => {
    let unknownErr: unknown;
    try {
      await installToolchain("cobol-99", { confirmed: true });
    } catch (error) {
      unknownErr = error;
    }
    expectMemarError(() => {
      throw unknownErr;
    }, "NOT_FOUND");

    let unsupportedErr: unknown;
    try {
      await installToolchain("flutter", { confirmed: true, platform: "linux", which: () => null });
    } catch (error) {
      unsupportedErr = error;
    }
    expectMemarError(() => {
      throw unsupportedErr;
    }, "UNSUPPORTED");
  });
});
