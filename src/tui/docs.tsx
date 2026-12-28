import { DOCS, renderMarkdownForTerminal } from "../core/docs.ts";
import { fit, wrapText } from "./text.ts";
import { THEME as T } from "./theme.ts";
import { Panel, Rule } from "./ui.tsx";

export interface DocsViewProps {
  docIndex: number;
  scroll: number;
  leftWidth: number;
  rightWidth: number;
  mainHeight: number;
  onSelectDoc: (index: number) => void;
}

const LINE = { height: 1, flexShrink: 0 } as const;

export function DocsView(props: DocsViewProps) {
  const { docIndex, scroll, leftWidth, rightWidth, mainHeight } = props;
  const safeIdx = Math.max(0, Math.min(docIndex, DOCS.length - 1));
  const doc = DOCS[safeIdx]!;
  const navW = Math.max(18, Math.min(28, leftWidth - 4));
  const contentW = Math.max(24, leftWidth + rightWidth - navW - 8);
  const innerH = Math.max(8, mainHeight - 2);

  const plain = renderMarkdownForTerminal(doc.content, { color: false });
  const wrapped: string[] = [];
  for (const line of plain.split(/\r?\n/)) {
    if (line === "") wrapped.push("");
    else wrapped.push(...wrapText(line, contentW, 8));
  }
  const bodyBudget = Math.max(3, innerH - 3);
  const safeScroll = Math.max(0, Math.min(scroll, Math.max(0, wrapped.length - bodyBudget)));
  const visible = wrapped.slice(safeScroll, safeScroll + bodyBudget);

  return (
    <box style={{ flexDirection: "row", gap: 1, height: mainHeight, width: "100%" }}>
      <Panel title="Docs (docs/*.md)" width={navW + 4} height={mainHeight} borderColor={T.teal}>
        <box style={{ height: innerH, width: navW, flexDirection: "column", overflow: "hidden" }}>
          {DOCS.map((item, i) => {
            const active = i === safeIdx;
            return (
              <box
                key={item.slug}
                style={{ height: 1, width: navW, backgroundColor: active ? T.teal : undefined }}
                onMouseDown={() => props.onSelectDoc(i)}
              >
                <text style={LINE} wrapMode="none" fg={active ? T.bg : T.text}>
                  <b>{fit(`${active ? "▸ " : "  "}${item.title}`, navW)}</b>
                </text>
              </box>
            );
          })}
          <box style={{ flexGrow: 1 }} />
          <text style={LINE} wrapMode="none" fg={T.faint}>
            {fit("←/→ topic · ↑/↓ scroll", navW)}
          </text>
          <text style={LINE} wrapMode="none" fg={T.faint}>
            {fit("Esc / ? close", navW)}
          </text>
        </box>
      </Panel>

      <Panel title={doc.title} width={contentW + 4} height={mainHeight} borderColor={T.border}>
        <box style={{ height: innerH, width: contentW, flexDirection: "column", overflow: "hidden" }}>
          <text style={LINE} wrapMode="none" fg={T.dim}>
            {fit(`docs/${doc.slug}.md  ·  line ${safeScroll + 1}/${Math.max(1, wrapped.length)}`, contentW)}
          </text>
          <Rule width={contentW} />
          {visible.map((line, i) => (
            <text key={`dl-${i}`} style={LINE} wrapMode="none" fg={line.startsWith("◆") ? T.teal : T.text}>
              {fit(line, contentW)}
            </text>
          ))}
        </box>
      </Panel>
    </box>
  );
}
