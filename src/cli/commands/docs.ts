import { flagBool, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { bold, colorsEnabled, dim, teal } from "../ui.ts";
import { DOCS, findDoc, renderMarkdownForTerminal } from "../../core/docs.ts";
import { MemarError } from "../../core/errors.ts";

export function runDocsCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "raw", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("docs"));
    return 0;
  }

  const slug = positionals[0];
  if (!slug) {
    if (flagBool(flags, "json")) {
      console.log(JSON.stringify({ ok: true, docs: DOCS.map(({ slug, title, summary }) => ({ slug, title, summary })) }, null, 2));
      return 0;
    }
    console.log(`\n${teal("◆")} ${bold("Memar Documentation")} ${dim("· rendered from docs/")}\n`);
    for (const doc of DOCS) {
      console.log(`  ${teal(doc.slug.padEnd(18))} ${bold(doc.title)}`);
      console.log(`  ${" ".repeat(18)} ${dim(doc.summary)}`);
    }
    console.log(dim("\n  Open a page: memar docs <topic>   (e.g. memar docs mcp)"));
    return 0;
  }

  const doc = findDoc(slug);
  if (!doc) {
    throw new MemarError("NOT_FOUND", `Unknown documentation topic "${slug}".`, {
      hint: `Available topics: ${DOCS.map((d) => d.slug).join(", ")}.`,
    });
  }
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ ok: true, doc }, null, 2));
    return 0;
  }
  if (flagBool(flags, "raw")) {
    process.stdout.write(doc.content.endsWith("\n") ? doc.content : `${doc.content}\n`);
    return 0;
  }
  console.log(renderMarkdownForTerminal(doc.content, { color: colorsEnabled() }));
  console.log("");
  return 0;
}
