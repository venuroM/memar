import { flagBool, flagString, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { bold, dim, gold, teal } from "../ui.ts";
import { openUrl } from "../../core/agents.ts";
import { MemarError } from "../../core/errors.ts";
import { startWebServer } from "../../web/server.ts";

function parsePort(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new MemarError("USAGE", `Invalid port "${raw}". Use a number between 1 and 65535.`, {
      hint: "Example: memar web --port 4310",
    });
  }
  return value;
}

export async function runWebCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "port", alias: "p", type: "value", valueName: "number" },
    { name: "host", type: "value", valueName: "host" },
    { name: "no-open", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("web"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, {
      hint: "Usage: memar web [--port <n>] [--host <host>] [--no-open]",
    });
  }
  const port = parsePort(flagString(flags, "port"));
  const host = flagString(flags, "host")?.trim() || "127.0.0.1";
  const server = startWebServer({ port, host });

  console.log("");
  console.log(`  ${teal("◆")} ${bold("Memar Studio")} ${dim("· معمار")}`);
  console.log("");
  console.log(`  ${dim("Local address")}  ${teal(server.url)}`);
  console.log(`  ${dim("Bound to     ")}  ${server.host}:${server.port}`);
  if (server.triedPorts.length > 0) {
    console.log(`  ${gold("!")} ${dim(`Port ${server.triedPorts.join(", ")} was busy — using ${server.port} instead.`)}`);
  }
  console.log("");
  console.log(dim(`  Studio is running. Press ${bold("Ctrl+C")} to stop.`));

  if (!flagBool(flags, "no-open")) {
    openUrl(server.url);
  }

  await new Promise<void>((done) => {
    const shutdown = () => {
      process.off("SIGINT", shutdown);
      process.off("SIGTERM", shutdown);
      server.stop();
      console.log(dim("\n  Studio stopped."));
      done();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
  return 0;
}
