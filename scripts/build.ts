import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const OPENTUI_OPTIONAL_PACKAGES = [
  "@opentui/core-darwin-x64",
  "@opentui/core-darwin-arm64",
  "@opentui/core-linux-x64",
  "@opentui/core-linux-arm64",
  "@opentui/core-linux-x64-musl",
  "@opentui/core-linux-arm64-musl",
  "@opentui/core-win32-x64",
  "@opentui/core-win32-arm64",
];

function parseFlag(name: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === `--${name}` && args[i + 1]) return args[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

const target = parseFlag("target");
const customOutfile = parseFlag("outfile");

const isWinTarget = target ? target.includes("windows") : process.platform === "win32";
const defaultName = isWinTarget ? "memar.exe" : "memar";
const outfile = resolve(customOutfile ?? join("dist", defaultName));

mkdirSync(dirname(outfile), { recursive: true });

const bunBin = process.execPath;
const buildArgs = ["build", "./src/cli.ts", "--compile", "--minify", "--outfile", outfile];
if (target) buildArgs.push(`--target=${target}`);

// Externalize uninstalled platform-specific @opentui native packages (e.g. -musl on glibc Linux).
for (const pkg of OPENTUI_OPTIONAL_PACKAGES) {
  if (!existsSync(join("node_modules", ...pkg.split("/")))) {
    buildArgs.push("--external", pkg);
  }
}

console.log(`Building Memar standalone binary${target ? ` (${target})` : ""} → ${outfile}`);

const result = Bun.spawnSync([bunBin, ...buildArgs], {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
});

if (result.exitCode !== 0) {
  console.error(`\nBuild failed with exit code ${result.exitCode}.`);
  process.exit(result.exitCode ?? 1);
}

console.log(`\nDone → ${outfile}`);
