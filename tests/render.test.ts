import { describe, expect, test } from "bun:test";
import {
  evaluateCondition,
  FILTER_NAMES,
  renderContent,
  renderString,
  type RenderContext,
} from "../src/core/render.ts";
import { expectMemarError } from "./helpers.ts";

const ctx: RenderContext = {
  name: "My Demo App",
  title: "Hello World",
  slug: "my-demo-app",
  flag: true,
  other: false,
  count: 3,
  empty: "",
};

describe("renderString", () => {
  test("interpolates variables and leaves plain text alone", () => {
    expect(renderString("no placeholders here", ctx)).toBe("no placeholders here");
    expect(renderString("Hello {{name}}!", ctx)).toBe("Hello My Demo App!");
    expect(renderString("{{slug}}/{{count}}/{{flag}}", ctx)).toBe("my-demo-app/3/true");
  });

  test("applies every filter and chains them left to right", () => {
    expect(renderString("{{name | kebab}}", ctx)).toBe("my-demo-app");
    expect(renderString("{{name | slug}}", ctx)).toBe("my-demo-app");
    expect(renderString("{{name | snake}}", ctx)).toBe("my_demo_app");
    expect(renderString("{{name | pascal}}", ctx)).toBe("MyDemoApp");
    expect(renderString("{{name | camel}}", ctx)).toBe("myDemoApp");
    expect(renderString("{{name | title}}", ctx)).toBe("My Demo App");
    expect(renderString("{{title | lower}}", ctx)).toBe("hello world");
    expect(renderString("{{title | upper}}", ctx)).toBe("HELLO WORLD");
    expect(renderString("{{name | trim | snake | upper}}", ctx)).toBe("MY_DEMO_APP");
    expect([...FILTER_NAMES].sort()).toEqual([
      "camel", "elixir", "json", "kebab", "line", "lower", "markup", "pascal",
      "ruby", "slug", "snake", "title", "toml", "trim", "upper",
    ]);
  });

  test("escapes literal braces, passes ${{ }} through, and keeps unknown names untouched", () => {
    expect(renderString("\\{{name}}", ctx)).toBe("{{name}}");
    expect(renderString("a \\{{raw}} and {{slug}}", ctx)).toBe("a {{raw}} and my-demo-app");
    expect(renderString("run: ${{ github.event_name }} / {{slug}}", ctx)).toBe(
      "run: ${{ github.event_name }} / my-demo-app",
    );
    expect(renderString("only ${{ secrets.TOKEN }}", ctx)).toBe("only ${{ secrets.TOKEN }}");
  });

  test("reports unknown variables with a helpful error", () => {
    const error = expectMemarError(() => renderString("{{nope}}", ctx), "RENDER_ERROR");
    expect(error.message).toContain('Unknown variable "{{nope}}"');
    expect(error.hint).toContain("vars");
  });

  test("reports malformed placeholders", () => {
    expect(expectMemarError(() => renderString("{{name | shout}}", ctx), "RENDER_ERROR").message).toContain(
      'unknown filter "shout"',
    );
    expect(expectMemarError(() => renderString("{{name", ctx), "RENDER_ERROR").message).toContain("unclosed");
    expect(expectMemarError(() => renderString("{{1abc}}", ctx), "RENDER_ERROR").message).toContain("Invalid placeholder");
    expect(expectMemarError(() => renderString("${{ unclosed", ctx), "RENDER_ERROR").message).toContain("unclosed");
  });
});

describe("evaluateCondition", () => {
  test("evaluates flags, negation and truthiness", () => {
    expect(evaluateCondition("flag", ctx)).toBe(true);
    expect(evaluateCondition("other", ctx)).toBe(false);
    expect(evaluateCondition("!other", ctx)).toBe(true);
    expect(evaluateCondition("!!flag", ctx)).toBe(true);
    expect(evaluateCondition("empty", ctx)).toBe(false);
    expect(evaluateCondition("!empty", ctx)).toBe(true);
    expect(evaluateCondition("!name", ctx)).toBe(false);
  });

  test("compares with == and != and respects types", () => {
    expect(evaluateCondition("flag == true", ctx)).toBe(true);
    expect(evaluateCondition("flag != true", ctx)).toBe(false);
    expect(evaluateCondition('name == "My Demo App"', ctx)).toBe(true);
    expect(evaluateCondition("name == 'other'", ctx)).toBe(false);
    expect(evaluateCondition("count == 3", ctx)).toBe(true);
    expect(evaluateCondition('count == "3"', ctx)).toBe(false);
    expect(evaluateCondition('count != "3"', ctx)).toBe(true);
    expect(evaluateCondition('flag == "true"', ctx)).toBe(false);
  });

  test("supports &&, ||, parentheses and precedence", () => {
    expect(evaluateCondition("other || flag", ctx)).toBe(true);
    expect(evaluateCondition("flag && !other", ctx)).toBe(true);
    expect(evaluateCondition("other && flag", ctx)).toBe(false);
    // && binds tighter than ||: false && false || true  =>  true
    expect(evaluateCondition("other && other || flag", ctx)).toBe(true);
    // ...whereas false && (false || true) => false
    expect(evaluateCondition("other && (other || flag)", ctx)).toBe(false);
    expect(evaluateCondition("(flag || other) && count == 3", ctx)).toBe(true);
    expect(evaluateCondition("!(other || other)", ctx)).toBe(true);
  });

  test("rejects unknown variables and malformed expressions", () => {
    const unknown = expectMemarError(() => evaluateCondition("missing", ctx), "RENDER_ERROR");
    expect(unknown.message).toContain('Unknown variable "missing"');
    expectMemarError(() => evaluateCondition("flag extra", ctx), "RENDER_ERROR");
    expectMemarError(() => evaluateCondition("flag &&", ctx), "RENDER_ERROR");
    expectMemarError(() => evaluateCondition("(flag", ctx), "RENDER_ERROR");
    expectMemarError(() => evaluateCondition("flag)", ctx), "RENDER_ERROR");
    expectMemarError(() => evaluateCondition('name == "open', ctx), "RENDER_ERROR");
    expectMemarError(() => evaluateCondition("flag @ other", ctx), "RENDER_ERROR");
    expectMemarError(() => evaluateCondition("", ctx), "RENDER_ERROR");
  });
});

describe("renderContent", () => {
  const lines = (...parts: string[]) => parts.join("\n");

  test("renders string placeholders on every active line", () => {
    expect(renderContent("# {{title}}\nby {{name}}", ctx)).toBe("# Hello World\nby My Demo App");
  });

  test("handles if / else / unless, nesting and indentation", () => {
    const source = lines(
      "line1 {{slug}}",
      "{{#if flag}}",
      "feature on",
      "{{else}}",
      "{{missing}} never evaluated",
      "{{/if}}",
      "  {{#unless other}}",
      "    {{#if count == 3}}",
      "    nested ok",
      "    {{else}}",
      "    wrong branch",
      "    {{/if}}",
      "  {{/unless}}",
      "{{#unless flag}}",
      "hidden",
      "{{/unless}}",
      "end",
    );
    expect(renderContent(source, ctx)).toBe(lines("line1 my-demo-app", "feature on", "    nested ok", "end"));
  });

  test("renders the else branch when the condition is false", () => {
    const source = lines("{{#if other}}", "yes", "{{else}}", "no {{name}}", "{{/if}}");
    expect(renderContent(source, ctx)).toBe("no My Demo App");
  });

  test("reports errors with line numbers", () => {
    const unknown = expectMemarError(() => renderContent("ok\n{{nope}}", ctx), "RENDER_ERROR");
    expect(unknown.message).toContain("(on line 2)");
    const badCondition = expectMemarError(
      () => renderContent("{{#if missing}}", ctx),
      "RENDER_ERROR",
    );
    expect(badCondition.message).toContain("(on line 1)");
  });

  test("rejects malformed control blocks", () => {
    expect(expectMemarError(() => renderContent("{{#if flag}}\nx", ctx), "RENDER_ERROR").message).toContain(
      "Unclosed {{#if}} block opened on line 1",
    );
    expect(expectMemarError(() => renderContent("{{/if}}", ctx), "RENDER_ERROR").message).toContain(
      "without an open block",
    );
    expect(
      expectMemarError(() => renderContent("{{#unless flag}}\nx\n{{/if}}", ctx), "RENDER_ERROR").message,
    ).toContain("Mismatched {{/if}} on line 3; expected {{/unless}}");
    expect(
      expectMemarError(() => renderContent("{{else}}", ctx), "RENDER_ERROR").message,
    ).toContain("Unexpected {{else}} on line 1");
    expect(
      expectMemarError(
        () => renderContent("{{#if flag}}\na\n{{else}}\nb\n{{else}}\nc\n{{/if}}", ctx),
        "RENDER_ERROR",
      ).message,
    ).toContain("Duplicate {{else}} on line 5");
  });

  test("treats control tags not on their own line as plain placeholders", () => {
    expectMemarError(() => renderContent("text {{#if flag}}", ctx), "RENDER_ERROR");
  });
});
