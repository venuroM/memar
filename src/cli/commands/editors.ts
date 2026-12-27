import { flagBool, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { bold, dim, gold, keyValueBlock, padEnd, teal } from "../ui.ts";
import { loadConfig } from "../../core/config.ts";
import { KNOWN_EDITORS, detectEditors, selectEditor } from "../../core/editors.ts";
import { MemarError } from "../../core/errors.ts";

export function runEditorsCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("editors"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, {
      hint: "Usage: memar editors [--json]",
    });
  }

  const config = loadConfig();
  const detected = detectEditors();
  const selected = selectEditor(config.editor, detected);

  if (flagBool(flags, "json")) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          configured: config.editor,
          selected: selected?.id ?? null,
          detected,
          known: KNOWN_EDITORS,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log(`\n${teal("◆")} ${bold("Code editors")} ${dim(`· ${detected.length} detected`)}`);
  console.log("");

  if (detected.length === 0) {
    console.log(dim("  No supported editor was found on PATH."));
    console.log(dim("  Supported: " + KNOWN_EDITORS.map((e) => e.name).join(", ")));
  } else {
    const width = Math.max(...detected.map((e) => e.name.length), 6);
    for (const editor of detected) {
      const active = selected?.id === editor.id;
      const marker = active ? teal("●") : dim("○");
      const badge = active ? `  ${teal("← default")}` : "";
      console.log(`  ${marker} ${bold(padEnd(editor.name, width))}  ${dim(padEnd(editor.id, 14))}  ${dim(editor.path)}${badge}`);
    }
  }

  const missing = KNOWN_EDITORS.filter((def) => !detected.some((d) => d.id === def.id));
  if (missing.length > 0) {
    console.log(`\n  ${bold("Also supported")}`);
    for (const def of missing.slice(0, 8)) {
      console.log(`    ${gold("+")} ${padEnd(def.name, 16)} ${dim(def.url)}`);
    }
    if (missing.length > 8) console.log(dim(`    … and ${missing.length - 8} more`));
  }

  console.log("");
  console.log(
    keyValueBlock(
      [
        { label: "configured", value: config.editor },
        { label: "selected", value: selected ? `${bold(selected.name)} ${dim(`(${selected.id})`)}` : dim("none") },
      ],
      "  ",
    ).join("\n"),
  );
  console.log(dim("\n  Change preference with: memar config set editor <id|auto|command>"));
  return 0;
}
