import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  binDir,
  collapseHome,
  configPath,
  defaultAuthor,
  defaultConfig,
  defaultProjectsDirectory,
  expandHome,
  installedBinaryPath,
  loadConfig,
  memarHome,
  saveConfig,
  setConfigValue,
  templatesDir,
  type MemarConfig,
} from "../src/core/config.ts";
import { expectMemarError, removeDir } from "./helpers.ts";

let home: string;
let previousHome: string | undefined;
let previousAuthor: string | undefined;

beforeEach(() => {
  previousHome = process.env.MEMAR_HOME;
  previousAuthor = process.env.MEMAR_AUTHOR;
  home = mkdtempSync(join(tmpdir(), "memar-config-"));
  process.env.MEMAR_HOME = home;
  process.env.MEMAR_AUTHOR = "Env Author";
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.MEMAR_HOME;
  else process.env.MEMAR_HOME = previousHome;
  if (previousAuthor === undefined) delete process.env.MEMAR_AUTHOR;
  else process.env.MEMAR_AUTHOR = previousAuthor;
  removeDir(home);
});

describe("config paths", () => {
  test("derive every location from MEMAR_HOME", () => {
    expect(memarHome()).toBe(resolve(home));
    expect(configPath()).toBe(join(resolve(home), "config.json"));
    expect(templatesDir()).toBe(join(resolve(home), "templates"));
    expect(binDir()).toBe(join(resolve(home), "bin"));
    expect(installedBinaryPath()).toBe(join(resolve(home), "bin", process.platform === "win32" ? "memar.exe" : "memar"));
  });
});

describe("home expansion", () => {
  test("expands and collapses ~ paths", () => {
    expect(expandHome("~")).toBe(homedir());
    expect(expandHome("~/projects")).toBe(join(homedir(), "projects"));
    expect(expandHome("~\\projects\\app")).toBe(join(homedir(), "projects", "app"));
    expect(expandHome("  /tmp/plain  ")).toBe("/tmp/plain");
    expect(expandHome("relative/path")).toBe("relative/path");

    expect(collapseHome(homedir())).toBe("~");
    expect(collapseHome(join(homedir(), "projects"))).toBe("~/projects");
    expect(collapseHome(join(homedir(), "a", "b"))).toBe("~/a/b");
    expect(collapseHome("/elsewhere/app")).toBe("/elsewhere/app");
  });
});

describe("loadConfig / saveConfig", () => {
  test("returns defaults when no config file exists", () => {
    expect(existsSync(configPath())).toBe(false);
    const config = loadConfig();
    expect(config).toEqual({
      author: "Env Author",
      defaultDirectory: "",
      agent: "auto",
      editor: "auto",
      launchAgent: true,
      webPort: 4310,
      defaultMode: "ask",
      defaultBlueprint: "",
    });
  });

  test("round-trips a saved config", () => {
    const config: MemarConfig = {
      author: "Ada Lovelace",
      defaultDirectory: "~/projects",
      agent: "claude",
      editor: "zed",
      launchAgent: false,
      webPort: 4500,
      defaultMode: "web",
      defaultBlueprint: "rust-cli",
    };
    saveConfig(config);
    expect(existsSync(configPath())).toBe(true);
    expect(loadConfig()).toEqual(config);
    // Files are stable, pretty-printed JSON with a trailing newline.
    const text = readFileSync(configPath(), "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(JSON.parse(text).author).toBe("Ada Lovelace");
  });

  test("falls back per-field for corrupted files", () => {
    writeFileSync(configPath(), "{not json", "utf8");
    expect(loadConfig()).toEqual(defaultConfig());

    writeFileSync(
      configPath(),
      JSON.stringify({ author: 5, defaultDirectory: 7, agent: "  ", launchAgent: "yes", webPort: 99999 }),
      "utf8",
    );
    const config = loadConfig();
    expect(config.author).toBe("Env Author");
    expect(config.defaultDirectory).toBe("");
    expect(config.agent).toBe("auto");
    expect(config.launchAgent).toBe(true);
    expect(config.webPort).toBe(4310);

    writeFileSync(
      configPath(),
      JSON.stringify({ author: "  Grace  ", agent: " claude ", webPort: 5000, launchAgent: false }),
      "utf8",
    );
    expect(loadConfig()).toEqual({
      author: "Grace",
      defaultDirectory: "",
      agent: "claude",
      editor: "auto",
      launchAgent: false,
      webPort: 5000,
      defaultMode: "ask",
      defaultBlueprint: "",
    });
  });

  test("defaultAuthor prefers MEMAR_AUTHOR, then the OS username", () => {
    expect(defaultAuthor()).toBe("Env Author");
    process.env.MEMAR_AUTHOR = "   ";
    expect(defaultAuthor()).not.toBe("");
    delete process.env.MEMAR_AUTHOR;
    expect(defaultAuthor().length).toBeGreaterThan(0);
  });
});

describe("setConfigValue", () => {
  test("updates and persists each key with validation", () => {
    const author = setConfigValue("author", "  Ada  ");
    expect(author).toMatchObject({ key: "author", value: "Ada" });
    expect(author.config.author).toBe("Ada");
    expect(loadConfig().author).toBe("Ada");

    const dir = setConfigValue("defaultDirectory", "~/work");
    expect(dir.value).toBe(join(homedir(), "work"));
    expect(loadConfig().defaultDirectory).toBe(join(homedir(), "work"));
    expect(setConfigValue("defaultDirectory", "-").value).toBe("");
    expect(loadConfig().defaultDirectory).toBe("");

    expect(setConfigValue("agent", "codex").value).toBe("codex");
    expect(loadConfig().agent).toBe("codex");

    for (const truthy of ["true", "1", "yes", "on", "TRUE"]) {
      expect(setConfigValue("launchAgent", truthy).value).toBe(true);
    }
    for (const falsy of ["false", "0", "no", "off"]) {
      expect(setConfigValue("launchAgent", falsy).value).toBe(false);
    }
    expect(loadConfig().launchAgent).toBe(false);

    expect(setConfigValue("webPort", "4321").value).toBe(4321);
    expect(loadConfig().webPort).toBe(4321);

    expect(setConfigValue("defaultMode", "tui").value).toBe("tui");
    expect(loadConfig().defaultMode).toBe("tui");
    expect(setConfigValue("defaultMode", "web").value).toBe("web");
    expect(setConfigValue("defaultMode", "ask").value).toBe("ask");

    expect(setConfigValue("defaultBlueprint", "flutter-app").value).toBe("flutter-app");
    expect(loadConfig().defaultBlueprint).toBe("flutter-app");
    expect(setConfigValue("defaultBlueprint", "-").value).toBe("");
    expect(loadConfig().defaultBlueprint).toBe("");
  });

  test("rejects unknown keys and invalid values", () => {
    expectMemarError(() => setConfigValue("nope", "x"), "USAGE");
    expectMemarError(() => setConfigValue("author", "   "), "USAGE");
    expectMemarError(() => setConfigValue("agent", ""), "USAGE");
    expectMemarError(() => setConfigValue("launchAgent", "maybe"), "USAGE");
    expectMemarError(() => setConfigValue("defaultMode", "desktop"), "USAGE");
    for (const port of ["0", "-1", "70000", "abc", "3.5"]) {
      expectMemarError(() => setConfigValue("webPort", port), "USAGE");
    }
    expect(loadConfig().webPort).toBe(4310);
  });
});

describe("defaultProjectsDirectory", () => {
  test("uses the configured folder when it exists, otherwise the home folder", () => {
    const projects = join(home, "projects");
    mkdirSync(projects, { recursive: true });
    expect(defaultProjectsDirectory({ ...defaultConfig(), defaultDirectory: projects })).toBe(resolve(projects));
    expect(
      defaultProjectsDirectory({ ...defaultConfig(), defaultDirectory: join(home, "missing") }),
    ).toBe(homedir());
    expect(defaultProjectsDirectory({ ...defaultConfig(), defaultDirectory: "" })).toBe(homedir());

    setConfigValue("defaultDirectory", "~/memar-definitely-missing-dir-xyz");
    expect(defaultProjectsDirectory()).toBe(homedir());
  });
});
