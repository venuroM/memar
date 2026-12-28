import { flagBool, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { runMcpStdioServer } from "../../core/mcp.ts";

export async function runMcpCommand(argv: string[]): Promise<number> {
  const { flags } = parseCommandArgs(argv, [{ name: "help", alias: "h", type: "boolean" }]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("mcp"));
    return 0;
  }
  return await runMcpStdioServer();
}
