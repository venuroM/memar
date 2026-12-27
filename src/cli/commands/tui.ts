import { flagBool, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { MemarError } from "../../core/errors.ts";

export async function runTuiCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("tui"));
    return 0;
  }
  if (positionals.length > 1) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[1]}".`, {
      hint: "Usage: memar tui [blueprint]",
    });
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new MemarError("USAGE", "`memar tui` needs an interactive terminal.", {
      hint: "Use `memar list`, `memar show`, `memar preview` or `memar web` in non-interactive shells.",
    });
  }

  const { runTui } = await import("../../tui/index.tsx");
  return await runTui({ initialBlueprint: positionals[0] });
}
