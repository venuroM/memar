import { createInterface } from "node:readline/promises";
import { createRoot, type Root } from "@opentui/react";
import { createCliRenderer, type CliRenderer } from "@opentui/core";
import { launchAgentAttached } from "../core/agents.ts";
import { errorMessage } from "../core/errors.ts";
import { runCommands } from "../core/runner.ts";
import { installToolchain } from "../core/toolchain.ts";
import type { TuiOutcome, TuiResumeInfo } from "./model.ts";
import { THEME } from "./theme.ts";
import { MemarTui } from "./app.tsx";

export { MemarTui, computeLayout, MIN_HEIGHT, MIN_WIDTH, type MemarTuiProps } from "./app.tsx";
export * from "./model.ts";

export interface RunTuiOptions {
  /** Blueprint id to preselect in the library. */
  initialBlueprint?: string;
}

async function mountSession(resume: TuiResumeInfo | undefined, initialBlueprintId: string | undefined): Promise<TuiOutcome> {
  const renderer: CliRenderer = await createCliRenderer({
    exitOnCtrlC: false,
    consoleMode: "disabled",
    backgroundColor: THEME.bg,
    useMouse: true,
    autoFocus: true,
  });
  let root: Root | undefined;
  try {
    root = createRoot(renderer);
    return await new Promise<TuiOutcome>((resolve) => {
      root!.render(
        <MemarTui
          initialBlueprintId={initialBlueprintId}
          resume={resume}
          onOutcome={(outcome) => resolve(outcome)}
        />,
      );
    });
  } finally {
    try {
      root?.unmount();
    } catch {
      // The renderer may already be gone if startup failed.
    }
    renderer.destroy();
    // Wait for the terminal to be restored before returning control to the caller
    // (the attached agent inherits stdio right afterwards).
    try {
      await renderer.closed;
    } catch {
      // Nothing left to restore.
    }
  }
}

async function pauseBeforeResume(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await rl.question("\nPress Enter to return to Memar TUI… ");
  } catch {
    // ignore closed stdin
  } finally {
    rl.close();
  }
}

/**
 * Interactive studio loop: mount the TUI, wait for an outcome, hand the terminal to the
 * chosen coding agent, setup commands, or official toolchain installer, then come back.
 */
export async function runTui(options: RunTuiOptions = {}): Promise<number> {
  let initialBlueprintId = options.initialBlueprint;
  let resume: TuiResumeInfo | undefined;

  for (;;) {
    const outcome = await mountSession(resume, initialBlueprintId);
    initialBlueprintId = undefined;

    if (outcome.kind === "exit") return outcome.code;

    if (outcome.kind === "commands") {
      console.log(`\nRunning ${outcome.commands.length} setup command(s) in ${outcome.dir}…\n`);
      let failed = 0;
      let error: string | undefined;
      try {
        const results = await runCommands(outcome.commands, {
          cwd: outcome.dir,
          inheritStdio: true,
          stopOnError: true,
          onStepStart: (cmd, index, total) => {
            console.log(`› [${index + 1}/${total}] ${cmd}`);
          },
        });
        failed = results.filter((item) => !item.ok).length;
        const missing = results.find((item) => item.missingTool);
        if (missing) error = `Missing tool: ${missing.missingTool}`;
        else if (failed > 0) error = `Command failed (exit code ${results[results.length - 1]?.exitCode ?? 1})`;
        resume = {
          project: outcome.project,
          summary: error ? undefined : `Setup finished (${results.length} command${results.length === 1 ? "" : "s"} succeeded)`,
          error,
        };
      } catch (caught) {
        resume = { project: outcome.project, error: errorMessage(caught) };
      }
      await pauseBeforeResume();
      continue;
    }

    if (outcome.kind === "install-tool") {
      console.log(`\nInstalling ${outcome.toolName} from its official source…\n`);
      try {
        const res = await installToolchain(outcome.toolId, { confirmed: true, inheritStdio: true });
        resume = res.ok
          ? {
              project: outcome.project,
              summary: `${outcome.toolName} installed${res.toolchain.version ? ` (${res.toolchain.version})` : ""}.`,
            }
          : {
              project: outcome.project,
              error: `${outcome.toolName} installer exited with code ${res.exitCode}.`,
            };
      } catch (caught) {
        resume = { project: outcome.project, error: errorMessage(caught) };
      }
      await pauseBeforeResume();
      continue;
    }

    let exitCode: number | undefined;
    let error: string | undefined;
    try {
      exitCode = await launchAgentAttached(outcome.dir, outcome.agent);
    } catch (caught) {
      error = errorMessage(caught);
    }
    resume = {
      project: outcome.project,
      agentName: outcome.agent.name,
      exitCode,
      error,
    };
  }
}
