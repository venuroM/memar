import { expect, test } from "bun:test";
import { loadBuiltinBlueprints } from "../src/core/builtins.ts";
import { planScaffold } from "../src/core/scaffold.ts";
import { renderString } from "../src/core/render.ts";

const description = 'Build "fast" tools & <apps> \\ مسیر `code` ${value} #{value}';
const author = 'Ada "A" & Bob';
function generate(id: string, overrides: Record<string, string> = { description }) {
  const blueprint = loadBuiltinBlueprints().find(b => b.id === id)!;
  const plan = planScaffold({ blueprint, targetDir: "demo", author, overrides });
  return { ...plan, read: (path: string) => plan.files.find(file => file.path === path)!.content };
}

for (const id of ["typescript-bun-api", "typescript-bun-cli", "typescript-bun-library"]) {
  test(id + " preserves punctuation in JSON and generates parseable TS", () => {
    const plan = generate(id);
    const pkg = JSON.parse(plan.read("package.json"));
    expect(pkg.description).toBe(description);
    if (id.endsWith("library")) expect(pkg.author).toBe(author);
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    for (const file of plan.files.filter(f => f.path.endsWith(".ts"))) {
      expect(() => transpiler.transformSync(file.content)).not.toThrow();
    }
  });
}

for (const id of ["python-package", "python-fastapi", "rust-cli", "rust-library"]) {
  test(id + " preserves quoted TOML values", () => {
    const plan = generate(id);
    const python = id.startsWith("python");
    const toml = Bun.TOML.parse(plan.read(python ? "pyproject.toml" : "Cargo.toml")) as Record<string, unknown>;
    const project = toml[python ? "project" : "package"] as { description: string; authors: unknown[] };
    expect(project.description).toBe(description);
    expect(project.authors[0]).toEqual(python ? { name: author } : author);
    if (python) {
      const exe = process.platform === "win32" ? ".venv\\Scripts\\python.exe" : ".venv/bin/python";
      expect(plan.after[0]).toMatch(/^python3? -m venv .venv$/);
      for (const command of plan.after.slice(1)) expect(command.startsWith(exe + " -m ")).toBe(true);
    }
  });
}

test("markup and string filters protect their output contexts", () => {
  for (const id of ["web-static", "typescript-react-vite", "java-maven"]) {
    const plan = generate(id);
    expect(plan.read(id === "java-maven" ? "pom.xml" : "index.html")).toContain("&amp; &lt;apps&gt;");
  }
  expect(renderString("{{x | json}}", { x: "a\nb" })).toBe('"a\\nb"');
  for (const id of ["ruby-gem", "elixir-mix"]) {
    expect(generate(id).files[0]!.content).toContain("\\#{value}");
  }
});

test("invalid Java packages and Go module paths fail before scaffolding", () => {
  for (const pkg of ["org..demo", "org.class", "org.my-app", "org.3demo"]) {
    expect(() => generate("java-maven", { package: pkg })).toThrow("Java package");
  }
  for (const id of ["go-cli", "go-http-service"]) {
    expect(() => generate(id, { module: "example.com/my app" })).toThrow("Go module");
    expect(generate(id, { module: "github.com/acme/demo/v2" }).read("go.mod")).toContain("github.com/acme/demo/v2");
  }
});
