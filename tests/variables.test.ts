import { describe, expect, test } from "bun:test";
import type { Blueprint } from "../src/core/template.ts";
import {
  buildBaseContext,
  localDate,
  resolveVariables,
  type ResolveVariablesInput,
} from "../src/core/variables.ts";
import { expectMemarError } from "./helpers.ts";

const blueprint: Blueprint = {
  version: 1,
  id: "vars-demo",
  name: "Vars Demo",
  language: "TypeScript",
  category: "Test",
  description: "Test.",
  tags: [],
  vars: [
    { key: "description", label: "Description", type: "string", default: "{{title}} toolkit" },
    { key: "package", label: "Package", type: "string", default: "com.{{camel}}" },
    { key: "enabled", label: "Enabled", type: "boolean", default: true },
    {
      key: "target",
      label: "Target",
      type: "select",
      options: [
        { value: "esm", label: "ES Modules" },
        { value: "cjs", label: "CommonJS" },
      ],
      default: "cjs",
    },
    { key: "note", label: "Note", type: "string" },
    { key: "summary", label: "Summary", type: "text", default: "{{description}} — {{enabled}}" },
  ],
  directories: [],
  files: [{ path: "README.md", content: "hi" }],
  after: [],
};

function resolve(overrides: Record<string, string | boolean | number> = {}, input: Partial<ResolveVariablesInput> = {}) {
  return resolveVariables(blueprint, {
    name: "My Demo",
    author: "  Ada  ",
    now: new Date(2026, 11, 27, 10, 30),
    overrides,
    ...input,
  });
}

describe("buildBaseContext", () => {
  test("derives built-in variables from the name, author and date", () => {
    const context = buildBaseContext({ name: "My Fancy App", author: "  Ada Lovelace ", now: new Date(2026, 11, 27) });
    expect(context).toEqual({
      name: "My Fancy App",
      slug: "my-fancy-app",
      snake: "my_fancy_app",
      pascal: "MyFancyApp",
      camel: "myFancyApp",
      title: "My Fancy App",
      author: "Ada Lovelace",
      year: "2026",
      date: "2026-12-27",
    });
  });

  test("falls back to a placeholder author", () => {
    expect(buildBaseContext({ name: "demo", author: "   " }).author).toBe("Your Name");
    expect(buildBaseContext({ name: "demo" }).author).toBe("Your Name");
    expect(localDate(new Date(2027, 0, 5))).toBe("2027-01-05");
  });
});

describe("resolveVariables", () => {
  test("resolves defaults, references and built-ins", () => {
    const { context, vars } = resolve();
    expect(vars).toEqual({
      description: "My Demo toolkit",
      package: "com.myDemo",
      enabled: true,
      target: "cjs",
      note: "",
      summary: "My Demo toolkit — true",
    });
    expect(Object.keys(vars)).toEqual(["description", "package", "enabled", "target", "note", "summary"]);
    expect(context.slug).toBe("my-demo");
    expect(context.author).toBe("Ada");
    expect(context.year).toBe("2026");
    expect(context.date).toBe("2026-12-27");
    expect(context.description).toBe("My Demo toolkit");
    expect(context.packagePath).toBe("com/myDemo");
    expect(context.unknownKey).toBeUndefined();
  });

  test("uses the slug for packagePath when no package variable exists", () => {
    const simple: Blueprint = { ...blueprint, vars: [{ key: "note", label: "Note", type: "string" }] };
    const { context, vars } = resolveVariables(simple, { name: "Cool App" });
    expect(vars).toEqual({ note: "" });
    expect(context.packagePath).toBe("cool-app");
  });

  test("applies overrides and coerces values", () => {
    const { vars, context } = resolve({
      description: "Custom",
      package: "  org.acme.web  ",
      enabled: "yes",
      target: "esm",
      note: 42,
    });
    expect(vars).toEqual({
      description: "Custom",
      package: "  org.acme.web  ",
      enabled: true,
      target: "esm",
      note: "42",
      summary: "Custom — true",
    });
    expect(context.packagePath).toBe("org/acme/web");

    for (const [raw, expected] of [
      ["true", true],
      ["1", true],
      ["YES", true],
      ["y", true],
      ["on", true],
      ["false", false],
      ["0", false],
      ["NO", false],
      ["n", false],
      ["off", false],
      ["", false],
    ] as const) {
      expect(resolve({ enabled: raw }).vars.enabled).toBe(expected);
    }
    expect(resolve({ enabled: false }).vars.summary).toBe("My Demo toolkit — false");
  });

  test("rejects invalid override values", () => {
    expect(expectMemarError(() => resolve({ enabled: "maybe" }), "INVALID_VAR", "enabled").message).toContain(
      "must be true or false",
    );
    const select = expectMemarError(() => resolve({ target: "umd" }), "INVALID_VAR", "target");
    expect(select.message).toContain("esm, cjs");
    expect(expectMemarError(() => resolve({}, { name: "1bad" }), "INVALID_VAR", "name")).toBeDefined();
    expect(expectMemarError(() => resolve({}, { name: "" }), "INVALID_VAR", "name")).toBeDefined();
  });

  test("enforces required variables", () => {
    const required: Blueprint = {
      ...blueprint,
      vars: [
        { key: "owner", label: "Owner", type: "string", required: true },
        { key: "desc", label: "Desc", type: "text", default: "{{title}}" },
      ],
    };
    const missing = expectMemarError(
      () => resolveVariables(required, { name: "My Demo" }),
      "MISSING_VAR",
      "owner",
    );
    expect(missing.message).toContain('"Owner" is required');
    expectMemarError(
      () => resolveVariables(required, { name: "My Demo", overrides: { owner: "   " } }),
      "MISSING_VAR",
      "owner",
    );
    const ok = resolveVariables(required, { name: "My Demo", overrides: { owner: "Ada" } });
    expect(ok.vars).toEqual({ owner: "Ada", desc: "My Demo" });
  });

  test("fails when a default references an unknown or later variable", () => {
    const forward: Blueprint = {
      ...blueprint,
      vars: [
        { key: "first", label: "First", type: "string", default: "{{second}}" },
        { key: "second", label: "Second", type: "string", default: "later" },
      ],
    };
    expectMemarError(() => resolveVariables(forward, { name: "My Demo" }), "RENDER_ERROR");
  });

  test("renders string defaults through filters", () => {
    const filtered: Blueprint = {
      ...blueprint,
      vars: [{ key: "ident", label: "Ident", type: "string", default: "{{name | snake}}-{{year}}" }],
    };
    const { vars } = resolveVariables(filtered, { name: "My Cool App", now: new Date(2026, 0, 1) });
    expect(vars.ident).toBe("my_cool_app-2026");
  });
});
