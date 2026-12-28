import { flagBool, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { bold, dim, green, keyValueBlock, teal } from "../ui.ts";
import {
  CONFIG_KEYS,
  collapseHome,
  configPath,
  loadConfig,
  setConfigValue,
  type ConfigKey,
  type MemarConfig,
} from "../../core/config.ts";
import { MemarError } from "../../core/errors.ts";

export function configDisplayValue(key: ConfigKey, config: MemarConfig): string {
  switch (key) {
    case "author":
      return config.author;
    case "defaultDirectory":
      return config.defaultDirectory ? collapseHome(config.defaultDirectory) : "~ (home folder)";
    case "agent":
      return config.agent;
    case "editor":
      return config.editor;
    case "launchAgent":
      return config.launchAgent ? "true" : "false";
    case "webPort":
      return String(config.webPort);
    case "defaultMode":
      return config.defaultMode === "ask" ? "ask (prompt TUI or Web)" : config.defaultMode;
    case "defaultBlueprint":
      return config.defaultBlueprint || "(auto after 3 builds)";
  }
}

export function configRawValue(key: ConfigKey, config: MemarConfig): string | boolean | number {
  return config[key];
}

function printConfig(config: MemarConfig, path: string): void {
  console.log(`\n${teal("◆")} ${bold("Configuration")} ${dim(`· ${collapseHome(path)}`)}`);
  console.log("");
  console.log(
    keyValueBlock(
      CONFIG_KEYS.map((key) => ({ label: key, value: configDisplayValue(key, config) })),
      "  ",
    ).join("\n"),
  );
  console.log(
    dim(
      `\n  memar config set <key> <value>  ·  keys: ${CONFIG_KEYS.join(", ")}`,
    ),
  );
}

export function runConfigCommand(argv: string[]): number {
  const [sub, ...rest] = argv;

  if (sub === "--help" || sub === "-h" || sub === "help") {
    console.log(commandHelp("config"));
    return 0;
  }
  if (!sub || sub.startsWith("-")) {
    // `memar config [--json]`
    const { flags, positionals } = parseCommandArgs(argv, [{ name: "json", type: "boolean" }]);
    if (positionals.length > 0) {
      throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, { hint: "Usage: memar config [--json]" });
    }
    const config = loadConfig();
    if (flagBool(flags, "json")) {
      console.log(JSON.stringify({ path: configPath(), config }, null, 2));
    } else {
      printConfig(config, configPath());
    }
    return 0;
  }

  switch (sub) {
    case "get": {
      const { flags, positionals } = parseCommandArgs(rest, [
        { name: "json", type: "boolean" },
        { name: "help", alias: "h", type: "boolean" },
      ]);
      if (flagBool(flags, "help")) {
        console.log(commandHelp("config"));
        return 0;
      }
      if (positionals.length !== 1) {
        throw new MemarError("USAGE", "Pass one config key to read.", {
          hint: `Usage: memar config get <key>  · keys: ${CONFIG_KEYS.join(", ")}`,
        });
      }
      const key = positionals[0]!;
      if (!(CONFIG_KEYS as readonly string[]).includes(key)) {
        throw new MemarError("USAGE", `Unknown config key "${key}". Valid keys: ${CONFIG_KEYS.join(", ")}.`);
      }
      const config = loadConfig();
      const value = config[key as ConfigKey];
      if (flagBool(flags, "json")) console.log(JSON.stringify({ key, value }, null, 2));
      else console.log(String(value));
      return 0;
    }
    case "set": {
      const { flags, positionals } = parseCommandArgs(rest, [
        { name: "json", type: "boolean" },
        { name: "help", alias: "h", type: "boolean" },
      ]);
      if (flagBool(flags, "help")) {
        console.log(commandHelp("config"));
        return 0;
      }
      if (positionals.length < 2) {
        throw new MemarError("USAGE", "Pass a config key and a value.", {
          hint: "Usage: memar config set <key> <value>  ·  example: memar config set agent claude",
        });
      }
      const key = positionals[0]!;
      const rawValue = positionals.slice(1).join(" ");
      const result = setConfigValue(key, rawValue);
      const display = configDisplayValue(result.key, result.config);
      if (flagBool(flags, "json")) {
        console.log(
          JSON.stringify(
            { ok: true, key: result.key, value: result.value, display, path: configPath(), config: result.config },
            null,
            2,
          ),
        );
        return 0;
      }
      console.log(`\n  ${green("✓")} ${bold(`${result.key}`)} ${dim("set to")} ${teal(display)}`);
      console.log(dim(`    saved ${collapseHome(configPath())}`));
      return 0;
    }
    case "path": {
      const { flags, positionals } = parseCommandArgs(rest, [{ name: "help", alias: "h", type: "boolean" }]);
      if (flagBool(flags, "help")) {
        console.log(commandHelp("config"));
        return 0;
      }
      if (positionals.length > 0) {
        throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, { hint: "Usage: memar config path" });
      }
      console.log(configPath());
      return 0;
    }
    default:
      throw new MemarError("USAGE", `Unknown config subcommand "${sub}".`, {
        hint: "Usage: memar config [get <key> | set <key> <value> | path]",
      });
  }
}
