import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildTerminalLaunch,
  KNOWN_AGENTS,
  selectAgent,
  verifyAgentBinary,
  type DetectedAgent,
} from "../src/core/agents.ts";

function agent(id: string, overrides: Partial<DetectedAgent> = {}): DetectedAgent {
  const known = KNOWN_AGENTS.find((entry) => entry.id === id) ?? KNOWN_AGENTS[0]!;
  return {
    id,
    name: known.name,
    command: known.command,
    path: `/usr/bin/${known.command}`,
    description: known.description,
    install: known.install,
    args: [],
    ...overrides,
  };
}

describe("known agents", () => {
  test("lists the supported agents with install hints", () => {
    expect(KNOWN_AGENTS.map((entry) => entry.id)).toEqual([
      "opencode",
      "claude",
      "codex",
      "gemini",
      "cursor-agent",
      "amp",
      "copilot",
      "aider",
      "goose",
      "qwen",
      "cline",
      "kilocode",
      "crush",
      "continue",
      "antigravity",
      "amazon-q",
      "kiro",
      "droid",
      "auggie",
      "vibe",
      "plandex",
      "openhands",
      "mentat",
    ]);
    for (const entry of KNOWN_AGENTS) {
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.command.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
      expect(entry.install.length).toBeGreaterThan(0);
    }
  });
});

describe("selectAgent", () => {
  test("honors a known preference and falls back to the first detected agent", () => {
    const detected = [agent("opencode"), agent("claude")];
    expect(selectAgent("claude", detected)?.id).toBe("claude");
    expect(selectAgent("claude", [agent("opencode"), agent("claude")])?.name).toBe("Claude Code");
    expect(selectAgent("auto", detected)?.id).toBe("opencode");
    expect(selectAgent("", detected)?.id).toBe("opencode");
    // A configured-but-missing agent degrades to whatever is installed.
    expect(selectAgent("gemini", detected)?.id).toBe("opencode");
    expect(selectAgent("claude", [agent("opencode")])?.id).toBe("opencode");
    expect(selectAgent("auto", [])).toBeUndefined();
    expect(selectAgent("claude", [])).toBeUndefined();
  });

  test("returns undefined for an unknown preference when nothing is detected", () => {
    expect(selectAgent("definitely-not-installed-agent-xyz", [])).toBeUndefined();
    expect(selectAgent("definitely-not-installed-agent-xyz", [agent("codex")])?.id).toBe("codex");
  });
});

function whichFrom(map: Record<string, string>): (command: string) => string | null {
  return (command) => map[command] ?? null;
}

describe("buildTerminalLaunch", () => {
  test("Windows prefers Windows Terminal when available", () => {
    const launch = buildTerminalLaunch(
      { command: "opencode", args: [] },
      "D:/projects/my app",
      "win32",
      whichFrom({ wt: "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe" }),
    );
    expect(launch.command).toBe("C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe");
    expect(launch.args).toEqual([
      "-w",
      "-1",
      "new-tab",
      "--startingDirectory",
      "D:/projects/my app",
      "cmd.exe",
      "/k",
      "opencode",
    ]);
  });

  test("Windows falls back to cmd start and quotes commands with spaces or special characters", () => {
    const plain = buildTerminalLaunch({ command: "codex", args: [] }, "C:\\Projects\\App", "win32", () => null);
    expect(plain.command).toBe("cmd.exe");
    expect(plain.args).toEqual(["/c", "start", "", "/D", "C:\\Projects\\App", "cmd.exe", "/k", "codex"]);

    const quoted = buildTerminalLaunch(
      { command: "C:\\Program Files\\Agent\\agent.exe", args: ["--model", "fast&safe"] },
      "C:\\Projects\\App",
      "win32",
      () => null,
    );
    expect(quoted.args[quoted.args.length - 1]).toBe('"C:\\Program Files\\Agent\\agent.exe" --model "fast&safe"');
  });

  test("macOS uses Terminal via osascript", () => {
    const launch = buildTerminalLaunch(
      { command: "claude", args: ["--flag"] },
      "/Users/me/My App",
      "darwin",
      () => null,
    );
    expect(launch.command).toBe("osascript");
    expect(launch.args[0]).toBe("-e");
    expect(launch.args[1]).toContain('tell application "Terminal" to do script "');
    expect(launch.args[1]).toContain("cd '/Users/me/My App' && 'claude' '--flag'");
    expect(launch.args[2]).toBe("-e");
    expect(launch.args[3]).toContain("activate");

    const tricky = buildTerminalLaunch({ command: "codex", args: [] }, "/tmp/it's here", "darwin", () => null);
    expect(tricky.args[1]).toContain("cd '/tmp/it'\\\\''s here' && 'codex'");
  });

  test("Linux picks the first available terminal emulator", () => {
    const gnome = buildTerminalLaunch(
      { command: "gemini", args: [] },
      "/home/me/app",
      "linux",
      whichFrom({ "gnome-terminal": "/usr/bin/gnome-terminal", xterm: "/usr/bin/xterm" }),
    );
    expect(gnome.command).toBe("/usr/bin/gnome-terminal");
    expect(gnome.args.slice(0, 2)).toEqual(["--", "bash"]);
    expect(gnome.args[2]).toBe("-lc");
    expect(gnome.args[3]).toContain("cd '/home/me/app' && 'gemini'");
    expect(gnome.args[3]).toContain("read -r _");

    const kitty = buildTerminalLaunch(
      { command: "aider", args: ["--model", "x"] },
      "/home/me/app",
      "linux",
      whichFrom({ kitty: "/usr/bin/kitty" }),
    );
    expect(kitty.command).toBe("/usr/bin/kitty");
    expect(kitty.args.slice(0, 2)).toEqual(["bash", "-lc"]);
    expect(kitty.args[2]).toContain("cd '/home/me/app' && 'aider' '--model' 'x'");

    const fallback = buildTerminalLaunch({ command: "amp", args: [] }, "/home/me/app", "linux", () => null);
    expect(fallback.command).toBe("x-terminal-emulator");
    expect(fallback.args.slice(0, 3)).toEqual(["-e", "bash", "-lc"]);
    expect(fallback.args[3]).toContain("cd '/home/me/app' && 'amp'");
  });
});

describe("verifyAgentBinary", () => {
  test("rejects stub scripts that report uninstalled agents and accepts real ones", () => {
    const dir = mkdtempSync(join(tmpdir(), "memar-agent-verify-"));
    try {
      const ext = process.platform === "win32" ? ".cmd" : ".sh";
      const stub = join(dir, `stub${ext}`);
      const ok = join(dir, `real${ext}`);
      if (process.platform === "win32") {
        writeFileSync(stub, "@echo off\r\necho GitHub Copilot CLI was not found. 1>&2\r\nexit /b 127\r\n", "utf8");
        writeFileSync(ok, "@echo off\r\necho 1.2.3\r\nexit /b 0\r\n", "utf8");
      } else {
        writeFileSync(stub, "#!/bin/sh\necho 'Agent was not found.' >&2\nexit 127\n", { mode: 0o755 });
        writeFileSync(ok, "#!/bin/sh\necho '1.2.3'\nexit 0\n", { mode: 0o755 });
      }
      expect(verifyAgentBinary(stub)).toBe(false);
      expect(verifyAgentBinary(ok)).toBe(true);
      expect(verifyAgentBinary(join(dir, "missing.exe"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
