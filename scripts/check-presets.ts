import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadBuiltinBlueprints } from "../src/core/builtins.ts";
import { planScaffold } from "../src/core/scaffold.ts";
import { summarizeBlueprint } from "../src/core/template.ts";
import { errorMessage } from "../src/core/errors.ts";

const NOW = new Date(2026, 11, 27, 12, 0, 0);
let failed = 0;

for (const blueprint of loadBuiltinBlueprints()) {
  try {
    const summary = summarizeBlueprint(blueprint);
    const names = ["sample-project", "My Cool App"];
    for (const name of names) {
      const plan = planScaffold({
        blueprint,
        targetDir: join(tmpdir(), name),
        name,
        author: "Ada Lovelace",
        now: NOW,
      });
      const leftovers: string[] = [];
      const unresolvedPattern = /(^|[^$])\{\{/;
      for (const file of plan.files) {
        if (unresolvedPattern.test(file.path) || unresolvedPattern.test(file.content)) {
          const match = file.content.match(/.{0,24}(?:^|[^$])\{\{.{0,24}/);
          leftovers.push(`${file.path}: ${match?.[0] ?? "in path"}`);
        }
      }
      if (leftovers.length > 0) {
        failed++;
        console.log(`  [unresolved] ${blueprint.id} (${name}):\n    ${leftovers.join("\n    ")}`);
      }
      if (name === "sample-project") {
        console.log(`ok ${blueprint.id.padEnd(24)} files=${String(plan.files.length).padStart(2)} dirs=${String(plan.directories.length).padStart(2)} vars=${Object.keys(plan.vars).join(",") || "-"}`);
      }
    }
    void summary;
  } catch (error) {
    failed++;
    console.log(`FAIL ${blueprint.id}: ${errorMessage(error)}`);
  }
}
console.log(failed === 0 ? "\nAll blueprints planned successfully." : `\n${failed} blueprint(s) failed.`);
if (failed > 0) process.exit(1);
