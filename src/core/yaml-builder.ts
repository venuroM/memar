import { stringify } from "yaml";
import { kebabCase } from "./naming.ts";
import type { AfterStepDef, Blueprint, DirDef, FileDef, VarDef } from "./template.ts";

export interface BlueprintDraft {
  id: string;
  name: string;
  language: string;
  runtime?: string;
  category: string;
  description: string;
  tags: string[];
  requires?: string[];
  vars: VarDef[];
  directories: DirDef[];
  files: FileDef[];
  guide?: string;
  after: Array<string | AfterStepDef>;
}

/** Generate a clean, valid blueprint id from a human-readable name. */
export function deriveBlueprintId(name: string): string {
  if (!name.trim()) return "custom-blueprint";
  const slug = kebabCase(name).replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "");
  return slug || "custom-blueprint";
}

/** Create a sensible starter draft for visual blueprint builders (Web & TUI). */
export function createEmptyBlueprintDraft(): BlueprintDraft {
  return {
    id: "my-custom-app",
    name: "My Custom App",
    language: "TypeScript",
    runtime: "Node",
    category: "Starter",
    description: "A clean custom blueprint created visually with Memar.",
    tags: ["starter"],
    requires: [],
    vars: [
      {
        key: "description",
        label: "Description",
        type: "string",
        default: "{{title}} — scaffolded with Memar.",
      },
    ],
    directories: [{ path: "src", summary: "Source code" }],
    files: [
      {
        path: "README.md",
        summary: "Project readme",
        content: "# {{title}}\n\n{{description}}\n",
      },
      {
        path: "src/index.ts",
        summary: "Entry point",
        content: 'console.log("Hello from {{title}}!");\n',
      },
    ],
    after: [{ run: "npm install", label: "Install dependencies", auto: true }],
  };
}

/** Convert a structured Blueprint or BlueprintDraft into clean, readable YAML. */
export function serializeBlueprintDraft(draft: BlueprintDraft | Blueprint): string {
  const doc: Record<string, unknown> = {
    version: 1,
    id: (draft.id || deriveBlueprintId(draft.name)).trim(),
    name: draft.name.trim(),
    language: draft.language.trim(),
  };

  if (draft.runtime && draft.runtime.trim()) {
    doc.runtime = draft.runtime.trim();
  }
  doc.category = draft.category.trim();
  doc.description = draft.description.trim();

  const tags = draft.tags.map((t) => t.trim()).filter(Boolean);
  if (tags.length > 0) doc.tags = tags;

  const requires = (draft.requires ?? []).map((r) => r.trim()).filter(Boolean);
  if (requires.length > 0) doc.requires = requires;

  if (draft.vars.length > 0) {
    doc.vars = draft.vars.map((v) => {
      const entry: Record<string, unknown> = {
        key: v.key.trim(),
        label: v.label.trim() || v.key.trim(),
        type: v.type,
      };
      if (v.description && v.description.trim()) entry.description = v.description.trim();
      if (v.placeholder && v.placeholder.trim()) entry.placeholder = v.placeholder.trim();
      if (v.required) entry.required = true;
      if (v.type === "select") {
        entry.options = (v.options ?? []).map((opt) =>
          opt.label && opt.label !== opt.value ? { value: opt.value, label: opt.label } : opt.value,
        );
        if (typeof v.default === "string" && v.default) entry.default = v.default;
      } else if (v.type === "boolean") {
        entry.default = v.default === true;
      } else if (typeof v.default === "string" && v.default !== "") {
        entry.default = v.default;
      }
      return entry;
    });
  }

  if (draft.directories.length > 0) {
    doc.directories = draft.directories.map((dir) => {
      const entry: Record<string, unknown> = { path: dir.path.trim() };
      if (dir.summary && dir.summary.trim()) entry.summary = dir.summary.trim();
      if (dir.when && dir.when.trim()) entry.when = dir.when.trim();
      return entry;
    });
  }

  doc.files = draft.files.map((file) => {
    const entry: Record<string, unknown> = {
      path: file.path.trim(),
    };
    if (file.summary && file.summary.trim()) entry.summary = file.summary.trim();
    if (file.when && file.when.trim()) entry.when = file.when.trim();
    if (file.mode && file.mode.trim()) entry.mode = file.mode.trim();
    entry.content = file.content.endsWith("\n") ? file.content : `${file.content}\n`;
    return entry;
  });

  if (draft.guide && draft.guide.trim()) {
    doc.guide = draft.guide.trim();
  }

  const afterItems = ("afterSteps" in draft && draft.afterSteps && draft.afterSteps.length > 0
    ? draft.afterSteps
    : draft.after
  )
    .map((step): string | Record<string, unknown> | null => {
      if (typeof step === "string") {
        const clean = step.trim();
        return clean || null;
      }
      const run = step.run.trim();
      if (!run) return null;
      const hasMeta = Boolean(step.label?.trim() || step.when?.trim() || step.auto !== undefined);
      if (!hasMeta) return run;
      const obj: Record<string, unknown> = { run };
      if (step.label?.trim()) obj.label = step.label.trim();
      if (step.when?.trim()) obj.when = step.when.trim();
      if (step.auto !== undefined) obj.auto = step.auto;
      return obj;
    })
    .filter((item): item is string | Record<string, unknown> => item !== null);

  if (afterItems.length > 0) {
    doc.after = afterItems;
  }

  return stringify(doc, {
    lineWidth: 0,
    indent: 2,
    defaultStringType: "PLAIN",
    defaultKeyType: "PLAIN",
  });
}
