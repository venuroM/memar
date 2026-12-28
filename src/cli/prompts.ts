import { emitKeypressEvents, type Key } from "node:readline";
import { createInterface, type Interface } from "node:readline/promises";
import { MemarError } from "../core/errors.ts";
import { bold, dim, gold, teal } from "./ui.ts";

export interface Choice<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
}

export interface Prompter {
  ask(question: string, options?: { defaultValue?: string; help?: string }): Promise<string>;
  confirm(question: string, defaultYes?: boolean, help?: string): Promise<boolean>;
  select<T extends string>(question: string, choices: Choice<T>[], defaultIndex?: number, help?: string): Promise<T>;
  close(): void;
}

let activePrompter: Prompter | undefined;

/** Close the shared prompter if one is open (used from signal handlers). */
export function closeActivePrompter(): void {
  activePrompter?.close();
  activePrompter = undefined;
}

/** Create a readline-backed prompter. Only call when stdin/stdout are TTYs. */
export function createPrompter(): Prompter {
  let rl: Interface | undefined = createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;

  const ensureOpen = (): Interface => {
    if (closed) throw new MemarError("USAGE", "Input ended before all questions were answered.");
    if (!rl) rl = createInterface({ input: process.stdin, output: process.stdout });
    return rl;
  };

  const ask = async (question: string, options: { defaultValue?: string; help?: string } = {}): Promise<string> => {
    const iface = ensureOpen();
    if (options.help) console.log(dim(`  ${options.help}`));
    const suffix = options.defaultValue !== undefined && options.defaultValue !== "" ? dim(` [${options.defaultValue}]`) : "";
    try {
      const answer = await iface.question(`${teal("?")} ${bold(question)}${suffix} ${dim("›")} `);
      const trimmed = answer.trim();
      if (trimmed === "") return options.defaultValue ?? "";
      return trimmed;
    } catch {
      throw new MemarError("USAGE", "Input ended before all questions were answered.", {
        hint: "Pass values with flags (for example --set key=value -y) for non-interactive use.",
      });
    }
  };

  const confirm = async (question: string, defaultYes = true, help?: string): Promise<boolean> => {
    const marker = defaultYes ? "[Y/n]" : "[y/N]";
    for (;;) {
      const iface = ensureOpen();
      if (help) console.log(dim(`  ${help}`));
      let answer: string;
      try {
        answer = (await iface.question(`${teal("?")} ${bold(question)} ${dim(marker)} ${dim("›")} `)).trim().toLowerCase();
      } catch {
        throw new MemarError("USAGE", "Input ended before all questions were answered.", {
          hint: "Pass -y for non-interactive defaults, or use flags.",
        });
      }
      if (answer === "") return defaultYes;
      if (["y", "yes", "true", "1", "on"].includes(answer)) return true;
      if (["n", "no", "false", "0", "off"].includes(answer)) return false;
      console.log(dim("  Please answer yes or no."));
    }
  };

  const selectWithArrows = async <T extends string>(
    question: string,
    choices: Choice<T>[],
    defaultIndex = 0,
    help?: string,
  ): Promise<T> => {
    const safeDefault = Math.min(Math.max(defaultIndex, 0), Math.max(choices.length - 1, 0));
    let index = safeDefault;
    let renderedLines = 0;

    // Close the readline interface briefly so raw keypress events never collide with line input.
    if (rl) {
      rl.close();
      rl = undefined;
    }

    const input = process.stdin;
    const output = process.stdout;
    const wasRaw = input.isRaw;
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();

    const draw = (final = false): void => {
      if (renderedLines > 0) {
        output.write(`\x1b[${renderedLines}A\x1b[J`);
      }
      const lines: string[] = [];
      if (final) {
        const picked = choices[index]!;
        lines.push(`${teal("✓")} ${bold(question)} ${dim("›")} ${teal(picked.label)}`);
      } else {
        lines.push(`${teal("?")} ${bold(question)} ${dim("(↑/↓ navigate · Enter confirm)")}`);
        if (help) lines.push(dim(`  ${help}`));
        choices.forEach((choice, i) => {
          const active = i === index;
          const marker = active ? teal("❯") : " ";
          const label = active ? bold(teal(choice.label)) : choice.label;
          const hint = choice.hint ? `  ${dim(choice.hint)}` : "";
          lines.push(`  ${marker} ${label}${hint}`);
        });
      }
      renderedLines = lines.length;
      output.write(`${lines.join("\n")}\n`);
    };

    output.write("\x1b[?25l");
    draw(false);

    try {
      return await new Promise<T>((resolve, reject) => {
        const cleanup = () => {
          input.off("keypress", onKey);
        };
        const onKey = (str: string | undefined, key: Key | undefined) => {
          const name = key?.name;
          if (key?.ctrl && name === "c") {
            cleanup();
            reject(new MemarError("USAGE", "Cancelled."));
            return;
          }
          if (name === "up" || name === "k") {
            index = (index - 1 + choices.length) % choices.length;
            draw(false);
            return;
          }
          if (name === "down" || name === "j") {
            index = (index + 1) % choices.length;
            draw(false);
            return;
          }
          if (name === "home") {
            index = 0;
            draw(false);
            return;
          }
          if (name === "end") {
            index = choices.length - 1;
            draw(false);
            return;
          }
          if (name === "return" || name === "enter") {
            cleanup();
            draw(true);
            resolve(choices[index]!.value);
            return;
          }
          if (name === "escape") {
            cleanup();
            reject(new MemarError("USAGE", "Cancelled."));
            return;
          }
          if (str && /^[1-9]$/.test(str)) {
            const num = Number(str);
            if (num >= 1 && num <= choices.length) {
              index = num - 1;
              cleanup();
              draw(true);
              resolve(choices[index]!.value);
            }
          }
        };
        input.on("keypress", onKey);
      });
    } finally {
      try {
        input.setRawMode(Boolean(wasRaw));
      } catch {
        // ignore if stdin is already torn down
      }
      input.pause();
      output.write("\x1b[?25h");
    }
  };

  const select = async <T extends string>(
    question: string,
    choices: Choice<T>[],
    defaultIndex = 0,
    help?: string,
  ): Promise<T> => {
    if (choices.length === 0) {
      throw new MemarError("USAGE", "No choices available.");
    }
    if (process.stdin.isTTY && process.stdout.isTTY && typeof process.stdin.setRawMode === "function") {
      return await selectWithArrows(question, choices, defaultIndex, help);
    }
    if (help) console.log(dim(`  ${help}`));
    const safeDefault = Math.min(Math.max(defaultIndex, 0), Math.max(choices.length - 1, 0));
    choices.forEach((choice, i) => {
      const number = gold(String(i + 1).padStart(2));
      const marker = i === safeDefault ? teal("●") : dim("○");
      const hint = choice.hint ? ` ${dim(`— ${choice.hint}`)}` : "";
      console.log(`  ${number} ${marker} ${choice.label}${hint}`);
    });
    for (;;) {
      const iface = ensureOpen();
      let answer: string;
      try {
        answer = (await iface.question(`${teal("?")} ${bold(question)} ${dim(`[1-${choices.length}]`)} ${dim("›")} `)).trim();
      } catch {
        throw new MemarError("USAGE", "Input ended before all questions were answered.");
      }
      if (answer === "") return choices[safeDefault]!.value;
      const numeric = Number(answer);
      if (Number.isInteger(numeric) && numeric >= 1 && numeric <= choices.length) {
        return choices[numeric - 1]!.value;
      }
      const byValue = choices.find((choice) => choice.value.toLowerCase() === answer.toLowerCase());
      if (byValue) return byValue.value;
      console.log(dim(`  Enter a number between 1 and ${choices.length}, or the value itself.`));
    }
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    rl?.close();
    rl = undefined;
    if (activePrompter === prompter) activePrompter = undefined;
  };

  const prompter: Prompter = { ask, confirm, select, close };
  activePrompter = prompter;
  return prompter;
}
