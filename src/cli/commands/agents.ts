import { flagBool, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { bold, dim, gold, keyValueBlock, padEnd, teal } from "../ui.ts";
import {
  KNOWN_AGENTS,
  detectAgents,
  selectAgent,
  type DetectedAgent,
} from "../../core/agents.ts";
import { loadConfig } from "../../core/config.ts";
import { detectEditors } from "../../core/editors.ts";
import { MemarError } from "../../core/errors.ts";

const AI_EDITOR_IDS = new Set(["vscode", "cursor", "windsurf", "zed", "antigravity"]);

interface AgentRow {
  id: string;
  name: string;
  command: string;
  description: string;
  install: string;
  installed: boolean;
  path: string | null;
  selected: boolean;
}

export function collectAgentRows(): { rows: AgentRow[]; configured: string; selected: string | null; detected: DetectedAgent[] } {
  const config = loadConfig();
  const detected = detectAgents();
  const selected = selectAgent(config.agent, detected);
  const selectedId = selected?.id ?? null;
  const rows: AgentRow[] = KNOWN_AGENTS.map((def) => {
    const match = detected.find((agent) => agent.id === def.id);
    return {
      id: def.id,
      name: def.name,
      command: def.command,
      description: def.description,
      install: def.install,
      installed: Boolean(match),
      path: match?.path ?? null,
      selected: selectedId === def.id,
    };
  });
  // A custom command configured as the agent and found on PATH.
  if (selected && !KNOWN_AGENTS.some((def) => def.id === selected.id)) {
    rows.push({
      id: selected.id,
      name: selected.name,
      command: selected.command,
      description: selected.description,
      install: "",
      installed: true,
      path: selected.path,
      selected: true,
    });
  }
  return { rows, configured: config.agent, selected: selectedId, detected };
}

export function runAgentsCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("agents"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, {
      hint: "Usage: memar agents [--json]",
    });
  }

  const info = collectAgentRows();
  if (flagBool(flags, "json")) {
    console.log(
      JSON.stringify(
        {
          configured: info.configured,
          selected: info.selected,
          detected: info.detected.map((agent) => agent.id),
          agents: info.rows,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  const installedRows = info.rows.filter((row) => row.installed);
  const missingRows = info.rows.filter((row) => !row.installed);

  console.log(`\n${teal("◆")} ${bold("Coding agents")} ${dim(`· ${installedRows.length} detected`)}`);
  console.log("");

  if (installedRows.length === 0) {
    console.log(dim("  No CLI coding agents were found on PATH."));
    console.log(dim("  Install one of the agents below, then run `memar agents` to confirm it is ready.\n"));
  } else {
    const width = Math.max(...installedRows.map((row) => row.name.length), 4);
    for (const row of installedRows) {
      const marker = row.selected ? teal("●") : dim("○");
      const badge = row.selected ? `  ${teal("← will launch")}` : "";
      console.log(`  ${marker} ${bold(padEnd(row.name, width))}  ${dim(padEnd(row.id, 12))}  ${dim(row.path ?? "")}${badge}`);
    }
    console.log("");
  }

  if (missingRows.length > 0) {
    console.log(bold("Available to install"));
    for (const row of missingRows) {
      console.log(`  ${gold("+")} ${bold(padEnd(row.name, 18))}  ${dim(row.description)}`);
      console.log(`    ${dim("install:")} ${teal(row.install)}`);
    }
    console.log("");
  }

  const aiEditors = detectEditors().filter((editor) => AI_EDITOR_IDS.has(editor.id));
  if (aiEditors.length > 0) {
    console.log(bold("Detected AI-capable editors"));
    for (const editor of aiEditors) {
      console.log(`  ${teal("●")} ${bold(padEnd(editor.name, 18))}  ${dim(editor.path)}`);
    }
    console.log("");
  }

  const configuredLabel =
    info.configured === "auto"
      ? "auto (first detected agent on PATH)"
      : info.configured;
  const selectedRow = info.rows.find((row) => row.selected);
  console.log(
    keyValueBlock(
      [
        { label: "configured", value: configuredLabel },
        {
          label: "selected",
          value: selectedRow
            ? `${bold(selectedRow.name)} ${dim(`(${selectedRow.id})`)}`
            : dim("none — install an agent first"),
        },
      ],
      "  ",
    ).join("\n"),
  );
  console.log(dim(`\n  Change the preference with: memar config set agent <id|auto|command>`));
  return 0;
}
