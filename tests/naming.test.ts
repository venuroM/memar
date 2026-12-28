import { describe, expect, test } from "bun:test";
import {
  camelCase,
  kebabCase,
  pascalCase,
  snakeCase,
  titleCase,
  validateProjectName,
  words,
} from "../src/core/naming.ts";

describe("naming helpers", () => {
  test("splits camelCase, PascalCase, acronyms and separators into words", () => {
    expect(words("myCoolApp")).toEqual(["my", "Cool", "App"]);
    expect(words("HTTPServer")).toEqual(["HTTP", "Server"]);
    expect(words("foo_bar-baz.qux")).toEqual(["foo", "bar", "baz", "qux"]);
    expect(words("  My   App  ")).toEqual(["My", "App"]);
    expect(words("---")).toEqual([]);
  });

  test("derives case variants from any project name", () => {
    const name = "My Cool App";
    expect(kebabCase(name)).toBe("my-cool-app");
    expect(snakeCase(name)).toBe("my_cool_app");
    expect(pascalCase(name)).toBe("MyCoolApp");
    expect(camelCase(name)).toBe("myCoolApp");
    expect(titleCase(name)).toBe("My Cool App");
    expect(kebabCase("myCoolApp")).toBe("my-cool-app");
    expect(snakeCase("my-bun-cli")).toBe("my_bun_cli");
  });

  test("falls back to a generic word for empty input", () => {
    expect(kebabCase("")).toBe("project");
    expect(snakeCase("---")).toBe("project");
    expect(pascalCase("")).toBe("Project");
    expect(camelCase("")).toBe("project");
    expect(titleCase("")).toBe("Project");
  });

  test("keeps non-ASCII letters", () => {
    expect(kebabCase("Über Café")).toBe("über-café");
    expect(pascalCase("café crème")).toBe("CaféCrème");
    expect(titleCase("café crème")).toBe("Café Crème");
  });
});

describe("validateProjectName", () => {
  test("accepts friendly folder names", () => {
    for (const name of ["a", "my-app", "My App", "My App 2", "café", "app.v2", "my_app", "A1-b_c.d"]) {
      expect(validateProjectName(name)).toBeUndefined();
    }
  });

  test("rejects empty, padded and oversized names", () => {
    expect(validateProjectName("")).toContain("required");
    expect(validateProjectName("   ")).toContain("required");
    expect(validateProjectName(" leading")).toContain("spaces");
    expect(validateProjectName("trailing ")).toContain("spaces");
    expect(validateProjectName("a".repeat(101))).toContain("too long");
    expect(validateProjectName("a".repeat(100))).toBeUndefined();
  });

  test("rejects path separators and unsupported characters", () => {
    for (const name of ["1app", "-app", "my/app", "my\\app", "my:app", "bad$name", "what?", "a|b", "name*", "tab\tname", "line\nbreak"]) {
      expect(validateProjectName(name)).toBeDefined();
    }
  });

  test("rejects trailing dots and Windows reserved device names", () => {
    expect(validateProjectName("ends.")).toContain("end with a dot");
    for (const name of ["CON", "con.txt", "PRN", "AUX", "NUL", "COM1", "LPT9", "lpt9.log"]) {
      expect(validateProjectName(name)).toContain("reserved");
    }
    expect(validateProjectName("COM10")).toBeUndefined();
    expect(validateProjectName("console")).toBeUndefined();
    expect(validateProjectName("COM0")).toBeUndefined();
  });
});
