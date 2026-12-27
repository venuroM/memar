import { homedir } from "node:os";
import { join } from "node:path";
import { errorMessage } from "../core/errors.ts";
import { planScaffold, type ScaffoldPlan } from "../core/scaffold.ts";
import type { LoadedBlueprint, TemplateSummary } from "../core/template.ts";
import { summarizeBlueprint } from "../core/template.ts";
import { buildTreeLines, sampleOverrides } from "./model.ts";
import { fit, formatBytes, plural, wrapText } from "./text.ts";
import { THEME as T } from "./theme.ts";
import { Panel, Rule } from "./ui.tsx";

export interface ChooseViewProps {
  /** Blueprints after applying the search query. */
  blueprints: LoadedBlueprint[];
  selected: LoadedBlueprint | undefined;
  total: number;
  query: string;
  searchFocused: boolean;
  /** Optional single-line notice shown above the search row. */
  notice?: string;
  cursor: number;
  listTop: number;
  visibleItems: number;
  leftWidth: number;
  rightWidth: number;
  mainHeight: number;
  author: string;
  now: Date;
  onSearchInput: (value: string) => void;
  onSearchFocus: () => void;
  onRowClick: (index: number) => void;
  onWheel: (direction: 1 | -1) => void;
  onNewBlueprint?: () => void;
}

const LINE = { height: 1, flexShrink: 0 } as const;

function summarize(blueprint: LoadedBlueprint): TemplateSummary {
  return summarizeBlueprint(blueprint);
}

function PreviewPanel(props: {
  blueprint: LoadedBlueprint | undefined;
  rightWidth: number;
  mainHeight: number;
  author: string;
  now: Date;
}) {
  const { blueprint, rightWidth, mainHeight, author, now } = props;
  const innerW = Math.max(10, rightWidth - 4);
  const innerH = Math.max(4, mainHeight - 2);

  if (!blueprint) {
    return (
      <Panel title="Preview" width={rightWidth} height={mainHeight}>
        <box style={{ height: innerH, flexDirection: "column", justifyContent: "center", alignItems: "center" }}>
          <text fg={T.faint}>Nothing selected</text>
        </box>
      </Panel>
    );
  }

  let plan: ScaffoldPlan | undefined;
  let planError: string | undefined;
  try {
    plan = planScaffold({
      blueprint,
      targetDir: join(homedir(), "my-app"),
      name: "my-app",
      author,
      overrides: sampleOverrides(blueprint),
      now,
    });
  } catch (error) {
    planError = errorMessage(error);
  }
  const treeLines = plan ? buildTreeLines(plan.files, plan.directories) : [];
  const summary = summarize(blueprint);

  const description = plan?.description ?? blueprint.description;
  const descLines = wrapText(description, innerW, 3);
  const typeLine = fit(`${blueprint.language}${blueprint.runtime ? ` · ${blueprint.runtime}` : ""}`, innerW);
  const statsText = `${blueprint.category} · ${summary.fileCount} ${plural(summary.fileCount, "file")} · ${summary.vars.length} ${plural(summary.vars.length, "var")}${plan ? ` · ${formatBytes(plan.totalBytes)}` : ""}`;
  const tagsLine = blueprint.tags.length > 0 ? fit(blueprint.tags.map((tag) => `#${tag}`).join("  "), innerW) : "";
  const afterLine = plan && plan.after.length > 0 ? fit(`After: ${plan.after.join("  ·  ")}`, innerW) : "";

  const topRows = 2 + 1 + Math.max(1, descLines.length) + 1 + 2 + (tagsLine ? 1 : 0) + 1 + 1;
  const bottomRows = afterLine ? 1 : 0;
  const treeBudget = Math.max(0, innerH - topRows - bottomRows);
  const bodyH = innerH - bottomRows;

  let tree: string[] = [];
  if (treeBudget > 0) {
    if (planError) {
      tree = wrapText(planError, innerW, treeBudget);
    } else if (treeLines.length > treeBudget) {
      const keep = Math.max(0, treeBudget - 1);
      tree = [...treeLines.slice(0, keep).map((line) => fit(line, innerW)), `… +${treeLines.length - keep} more`];
    } else {
      tree = treeLines.map((line) => fit(line, innerW));
    }
  }

  return (
    <Panel title="Architecture preview" width={rightWidth} height={mainHeight}>
      <box style={{ height: bodyH, flexDirection: "column", overflow: "hidden" }}>
        <text style={LINE} wrapMode="none">
          <span fg={T.gold}>
            <b>{fit(blueprint.name, innerW)}</b>
          </span>
        </text>
        <text style={LINE} wrapMode="none">
          <span fg={T.faint}>{fit(blueprint.id, innerW)}</span>
          <span fg={blueprint.source === "custom" ? T.gold : T.faint}>{blueprint.source === "custom" ? "  ·  custom" : ""}</span>
        </text>
        <text style={LINE} wrapMode="none"> </text>
        {(descLines.length > 0 ? descLines : [""]).map((line, index) => (
          <text key={`desc-${index}`} style={LINE} wrapMode="none" fg={T.dim}>
            {line}
          </text>
        ))}
        <text style={LINE} wrapMode="none"> </text>
        <text style={LINE} wrapMode="none" fg={T.teal}>
          {typeLine}
        </text>
        <text style={LINE} wrapMode="none" fg={T.dim}>
          {fit(statsText, innerW)}
        </text>
        {tagsLine ? (
          <text style={LINE} wrapMode="none" fg={T.faint}>
            {tagsLine}
          </text>
        ) : null}
        <Rule width={innerW} />
        <text style={LINE} wrapMode="none">
          <span fg={T.teal}>
            <b>Architecture preview</b>
          </span>
          <span fg={T.faint}>{"  ·  dry-run as my-app"}</span>
        </text>
        {tree.map((line, index) => {
          if (line === "…" || line.startsWith("… +")) {
            return (
              <text key={`tree-${index}`} style={LINE} wrapMode="none" fg={T.faint}>
                {fit(line, innerW)}
              </text>
            );
          }
          if (!plan && planError) {
            return (
              <text key={`tree-${index}`} style={LINE} wrapMode="none" fg={T.err}>
                {line}
              </text>
            );
          }
          const match = /^([│ ]*[├└]─ )(.+)$/.exec(line);
          if (match) {
            const rest = match[2]!;
            const isDir = rest.endsWith("/");
            return (
              <text key={`tree-${index}`} style={LINE} wrapMode="none">
                <span fg={T.faint}>{match[1]}</span>
                <span fg={isDir ? T.teal : T.text}>{rest}</span>
              </text>
            );
          }
          return (
            <text key={`tree-${index}`} style={LINE} wrapMode="none" fg={T.text}>
              {line}
            </text>
          );
        })}
      </box>
      {afterLine ? (
        <text style={LINE} wrapMode="none" fg={T.faint}>
          <span fg={T.goldSoft}>{"› "}</span>
          {afterLine}
        </text>
      ) : null}
    </Panel>
  );
}

export function ChooseView(props: ChooseViewProps) {
  const {
    blueprints,
    selected,
    query,
    searchFocused,
    cursor,
    listTop,
    visibleItems,
    leftWidth,
    rightWidth,
    mainHeight,
    onSearchInput,
    onSearchFocus,
    onRowClick,
    onWheel,
  } = props;

  const contentW = Math.max(12, leftWidth - 4);
  const innerH = Math.max(6, mainHeight - 2);
  const visible = blueprints.slice(listTop, listTop + visibleItems);
  const windowEnd = Math.min(blueprints.length, listTop + visibleItems);

  return (
    <box style={{ flexDirection: "row", gap: 1, height: mainHeight, width: "100%" }}>
      <Panel title={`Blueprints · ${props.total}`} width={leftWidth} height={mainHeight}>
        <box style={{ height: innerH, flexDirection: "column", overflow: "hidden" }}>
          {props.notice ? (
            <text style={LINE} wrapMode="none" fg={T.gold}>
              {fit(`! ${props.notice}`, contentW)}
            </text>
          ) : null}
          <box style={{ height: 1, flexShrink: 0, flexDirection: "row", gap: 1 }}>
            {searchFocused ? (
              <box
                style={{ height: 1, flexGrow: 1, flexDirection: "row", backgroundColor: T.inputFocus }}
                onMouseDown={onSearchFocus}
              >
                <text fg={T.teal} style={{ height: 1, width: 3 }} wrapMode="none">
                  {" ⌕ "}
                </text>
                <input
                  focused
                  value={query}
                  placeholder="Search…"
                  onInput={onSearchInput}
                  style={{
                    flexGrow: 1,
                    backgroundColor: T.inputFocus,
                    focusedBackgroundColor: T.inputFocus,
                    textColor: T.white,
                    focusedTextColor: T.white,
                    placeholderColor: T.faint,
                  }}
                />
              </box>
            ) : (
              <box
                style={{ height: 1, flexGrow: 1, flexDirection: "row", backgroundColor: T.input }}
                onMouseDown={onSearchFocus}
              >
                <text style={LINE} wrapMode="none">
                  <span fg={T.teal}>{" ⌕ "}</span>
                  {query ? <span fg={T.text}>{fit(query, Math.max(6, contentW - 18))}</span> : <span fg={T.faint}>{fit("Search… (/)", Math.max(6, contentW - 18))}</span>}
                </text>
              </box>
            )}
            {props.onNewBlueprint ? (
              <box
                style={{ height: 1, width: 12, flexShrink: 0, backgroundColor: T.panelHi }}
                onMouseDown={props.onNewBlueprint}
              >
                <text style={LINE} wrapMode="none" fg={T.teal}>
                  <b>{" + New [n] "}</b>
                </text>
              </box>
            ) : null}
          </box>
          <Rule width={contentW} />
          <box
            style={{ flexGrow: 1, flexDirection: "column", overflow: "hidden" }}
            onMouseScroll={(event) => {
              const direction = event.scroll?.direction;
              if (direction === "up") onWheel(-1);
              else if (direction === "down") onWheel(1);
            }}
          >
            {blueprints.length === 0 ? (
              <box style={{ height: Math.max(4, innerH - 2), flexDirection: "column", justifyContent: "center", alignItems: "center" }}>
                <text fg={T.gold}>
                  <b>No blueprints match</b>
                </text>
                <text fg={T.dim}>{fit(`“${query}”`, Math.max(8, contentW - 6))}</text>
                <text fg={T.faint}>Backspace to edit · Esc to clear</text>
              </box>
            ) : (
              visible.map((blueprint, offset) => {
                const index = listTop + offset;
                const isSelected = index === cursor;
                const custom = blueprint.source === "custom";
                const badge = custom ? "  ◆ custom" : "";
                const name = fit(blueprint.name, contentW - 4 - badge.length);
                const summary = summarize(blueprint);
                const meta = `  ${summary.language}${summary.runtime ? ` · ${summary.runtime}` : ""} · ${summary.fileCount} ${plural(summary.fileCount, "file")}${summary.vars.length ? ` · ${summary.vars.length} ${plural(summary.vars.length, "var")}` : ""}`;
                return (
                  <box
                    key={blueprint.id}
                    style={{
                      height: 2,
                      flexShrink: 0,
                      flexDirection: "column",
                      backgroundColor: isSelected ? T.panelHi : T.panel,
                    }}
                    onMouseDown={() => onRowClick(index)}
                  >
                    <box style={{ height: 1, paddingX: 1 }}>
                      <text style={LINE} wrapMode="none">
                        <span fg={isSelected ? T.teal : T.faint}>
                          <b>{isSelected ? "▌ " : "  "}</b>
                        </span>
                        <span fg={isSelected ? T.white : T.text}>
                          <b>{name}</b>
                        </span>
                        {custom ? <span fg={T.gold}>{badge}</span> : null}
                      </text>
                    </box>
                    <box style={{ height: 1, paddingX: 1 }}>
                      <text style={LINE} wrapMode="none" fg={isSelected ? T.dim : T.faint}>
                        {fit(meta, contentW - 2)}
                      </text>
                    </box>
                  </box>
                );
              })
            )}
          </box>
          {blueprints.length > visibleItems ? (
            <text style={LINE} wrapMode="none" fg={T.faint}>
              {` ${listTop + 1}–${windowEnd} of ${blueprints.length}`}
            </text>
          ) : null}
        </box>
      </Panel>

      <PreviewPanel
        blueprint={selected}
        rightWidth={rightWidth}
        mainHeight={mainHeight}
        author={props.author}
        now={props.now}
      />
    </box>
  );
}
