import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../src/core/config.ts";
import {
  DEFAULT_SUGGEST_THRESHOLD,
  dismissDefaultSuggestion,
  getDefaultBlueprintInfo,
  loadState,
  recordProjectCreated,
  setDefaultBlueprint,
} from "../src/core/state.ts";
import { removeDir } from "./helpers.ts";

let home: string;
let previousHome: string | undefined;

beforeEach(() => {
  previousHome = process.env.MEMAR_HOME;
  home = mkdtempSync(join(tmpdir(), "memar-state-"));
  process.env.MEMAR_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.MEMAR_HOME;
  else process.env.MEMAR_HOME = previousHome;
  removeDir(home);
});

describe("usage tracking & smart default blueprint", () => {
  test("learns usual blueprint after threshold builds", () => {
    expect(getDefaultBlueprintInfo()).toBeNull();

    for (let i = 1; i < DEFAULT_SUGGEST_THRESHOLD; i++) {
      const rec = recordProjectCreated({
        blueprintId: "flutter-app",
        name: `app-${i}`,
        targetDir: join(home, `app-${i}`),
      });
      expect(rec.count).toBe(i);
      expect(rec.shouldSuggestDefault).toBe(false);
    }

    const third = recordProjectCreated({
      blueprintId: "flutter-app",
      name: "app-3",
      targetDir: join(home, "app-3"),
    });
    expect(third.count).toBe(DEFAULT_SUGGEST_THRESHOLD);
    expect(third.shouldSuggestDefault).toBe(true);

    const info = getDefaultBlueprintInfo();
    expect(info).toEqual({ blueprintId: "flutter-app", source: "frequent", count: DEFAULT_SUGGEST_THRESHOLD });
    expect(loadState().recentProjects).toHaveLength(DEFAULT_SUGGEST_THRESHOLD);
  });

  test("dismissing suppresses suggestion and pinning overrides learned default", () => {
    for (let i = 1; i <= DEFAULT_SUGGEST_THRESHOLD; i++) {
      recordProjectCreated({ blueprintId: "rust-cli", name: `r-${i}`, targetDir: join(home, `r-${i}`) });
    }
    dismissDefaultSuggestion("rust-cli");
    expect(getDefaultBlueprintInfo()).toBeNull();

    const rec = recordProjectCreated({ blueprintId: "rust-cli", name: "r-4", targetDir: join(home, "r-4") });
    expect(rec.shouldSuggestDefault).toBe(false);

    setDefaultBlueprint("go-cli");
    expect(loadConfig().defaultBlueprint).toBe("go-cli");
    expect(getDefaultBlueprintInfo()).toEqual({ blueprintId: "go-cli", source: "pinned", count: 0 });
  });
});
