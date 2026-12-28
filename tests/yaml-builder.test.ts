import { describe, expect, test } from "bun:test";
import { parseBlueprintText } from "../src/core/template.ts";
import {
  createEmptyBlueprintDraft,
  deriveBlueprintId,
  serializeBlueprintDraft,
} from "../src/core/yaml-builder.ts";

describe("yaml-builder", () => {
  test("derives valid kebab ids from human names", () => {
    expect(deriveBlueprintId("Flutter Starter App")).toBe("flutter-starter-app");
    expect(deriveBlueprintId("My Cool API!!!")).toBe("my-cool-api");
    expect(deriveBlueprintId("   ")).toBe("custom-blueprint");
  });

  test("serializes a visual draft into valid Memar YAML that parses back identically", () => {
    const draft = createEmptyBlueprintDraft();
    draft.id = "visual-demo";
    draft.name = "Visual Demo";
    draft.requires = ["node"];
    draft.vars.push({
      key: "license",
      label: "License",
      type: "select",
      default: "MIT",
      options: [
        { value: "MIT", label: "MIT" },
        { value: "Apache-2.0", label: "Apache-2.0" },
      ],
    });
    draft.after.push({ run: "npm test", label: "Run tests", auto: false });

    const yaml = serializeBlueprintDraft(draft);
    const parsed = parseBlueprintText(yaml, { source: "custom" });

    expect(parsed.id).toBe("visual-demo");
    expect(parsed.name).toBe("Visual Demo");
    expect(parsed.requires).toEqual(["node"]);
    expect(parsed.files).toHaveLength(2);
    expect(parsed.vars).toHaveLength(2);
    expect(parsed.after).toEqual(["npm install", "npm test"]);
    expect(parsed.afterSteps?.[0]).toEqual({
      run: "npm install",
      label: "Install dependencies",
      auto: true,
    });
  });
});
