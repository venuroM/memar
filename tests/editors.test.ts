import { describe, expect, test } from "bun:test";
import { KNOWN_EDITORS, detectEditors, selectEditor } from "../src/core/editors.ts";

describe("editors", () => {
  test("lists supported code editors with download URLs", () => {
    expect(KNOWN_EDITORS.length).toBeGreaterThanOrEqual(10);
    for (const editor of KNOWN_EDITORS) {
      expect(editor.commands.length).toBeGreaterThan(0);
      expect(editor.url.startsWith("https://")).toBe(true);
    }
  });

  test("detects installed editors via injected which", () => {
    const found = detectEditors((cmd) => {
      if (cmd === "code") return "C:\\VSCode\\bin\\code.cmd";
      if (cmd === "zed") return "C:\\Zed\\bin\\zed.exe";
      return null;
    });
    expect(found.map((e) => e.id)).toEqual(["vscode", "zed"]);
  });

  test("selectEditor honors preference and prefers GUI editors in auto mode", () => {
    const detected = detectEditors((cmd) => {
      if (cmd === "nvim") return "/usr/bin/nvim";
      if (cmd === "zed") return "/usr/bin/zed";
      return null;
    });
    expect(selectEditor("auto", detected)?.id).toBe("zed");
    expect(selectEditor("nvim", detected)?.id).toBe("nvim");
    expect(selectEditor("missing-editor", detected, () => null)?.id).toBe("zed");
  });
});
