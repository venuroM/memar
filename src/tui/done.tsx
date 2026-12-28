import type { DetectedAgent } from "../core/agents.ts";
import { collapseHome } from "../core/config.ts";
import {
  type Step3Action,
  type TuiProjectResult,
  type TuiResumeInfo,
} from "./model.ts";
import { fit, formatBytes, plural, wrapText } from "./text.ts";
import { THEME as T } from "./theme.ts";
import { Panel, Rule } from "./ui.tsx";

const LINE = { height: 1, flexShrink: 0 } as const;

export interface DoneViewProps {
  project: TuiProjectResult;
  agent?: DetectedAgent;
  resume?: TuiResumeInfo;
  actions: Step3Action[];
  actionFocus: number;
  note?: string | null;
  noteTone?: "teal" | "err";
  leftWidth: number;
  rightWidth: number;
  mainHeight: number;
  onActionClick: (index: number) => void;
}

interface ListRow {
  kind: "header" | "item" | "more";
  text: string;
  color: string;
  marker?: string;
  markerColor?: string;
}

const ACTION_HINTS: Record<Step3Action["id"], string> = {
  agent: "run",
  editor: "code",
  commands: "exec",
  "install-tool": "install",
  "pin-default": "default",
  folder: "open",
  new: "library",
  quit: "exit",
};

/* --------------------------------- left panel --------------------------------- */

function ProjectPanel(props: {
  project: TuiProjectResult;
  resume?: TuiResumeInfo;
  leftWidth: number;
  mainHeight: number;
}) {
  const { project, resume, leftWidth, mainHeight } = props;
  const innerW = Math.max(12, leftWidth - 4);
  const innerH = Math.max(6, mainHeight - 2);
  const { plan, result } = project;

  const titleText = fit(`✓ ${project.name}`, innerW - Math.min(18, Math.floor(innerW * 0.4)) - 2);
  const blueprintText = fit(`· ${project.blueprintName}`, Math.max(0, innerW - titleText.length - 1));
  const targetLines = wrapText(collapseHome(project.targetDir), innerW, 2);

  const resumeLines: Array<{ text: string; color: string }> = [];
  if (resume) {
    if (resume.error) {
      for (const line of wrapText(`✕ ${resume.error}`, innerW, 2)) resumeLines.push({ text: line, color: T.err });
    } else if (resume.summary) {
      for (const line of wrapText(`✓ ${resume.summary}`, innerW, 2)) resumeLines.push({ text: line, color: T.ok });
    } else if (resume.agentName) {
      const code = resume.exitCode ?? 0;
      const text =
        code === 0
          ? `● ${resume.agentName} session finished · exit code 0`
          : `● ${resume.agentName} session exited with code ${code}`;
      for (const line of wrapText(text, innerW, 2)) {
        resumeLines.push({ text: line, color: code === 0 ? T.ok : T.terra });
      }
    }
  }

  const created = result.created;
  const skipped = result.skipped;
  const fixed = 1 + targetLines.length + resumeLines.length + 1 + 2 + 1;
  const listBudget = Math.max(0, innerH - fixed);

  const allRows: ListRow[] = [];
  allRows.push({ kind: "header", text: `Created · ${created.length} ${plural(created.length, "file")}`, color: T.teal });
  for (const file of created) allRows.push({ kind: "item", text: file, color: T.text, marker: "✓", markerColor: T.teal });
  if (skipped.length > 0) {
    allRows.push({ kind: "header", text: `Skipped · ${skipped.length} kept untouched`, color: T.gold });
    for (const file of skipped) allRows.push({ kind: "item", text: file, color: T.dim, marker: "·", markerColor: T.faint });
  }

  let rows: ListRow[] = [];
  if (listBudget > 0) {
    if (allRows.length <= listBudget) {
      rows = allRows;
    } else {
      const keep = Math.max(0, listBudget - 1);
      const hidden = allRows.length - keep;
      rows = [
        ...allRows.slice(0, keep),
        {
          kind: "more",
          // Hide the count of the varying kinds; describe what's left.
          text: `… +${hidden} more ${plural(hidden, "line")} · see .memar/manifest.json`,
          color: T.faint,
        },
      ];
    }
  }

  return (
    <Panel title="Project ready" width={leftWidth} height={mainHeight}>
      <box style={{ height: innerH, width: innerW, flexDirection: "column", overflow: "hidden" }}>
        <text style={LINE} wrapMode="none">
          <span fg={T.gold}>
            <b>{titleText}</b>
          </span>
          <span fg={T.dim}>{` ${blueprintText}`}</span>
        </text>
        {targetLines.map((line, index) => (
          <text key={`target-${index}`} style={LINE} wrapMode="none" fg={T.dim}>
            {line}
          </text>
        ))}
        {resumeLines.map((line, index) => (
          <text key={`resume-${index}`} style={LINE} wrapMode="none" fg={line.color}>
            {line.text}
          </text>
        ))}
        <Rule width={innerW} />
        <text style={LINE} wrapMode="none">
          <span fg={T.teal}>
            <b>{`${created.length} created`}</b>
          </span>
          <span fg={T.faint}>{" · "}</span>
          <span fg={skipped.length > 0 ? T.gold : T.dim}>{`${skipped.length} skipped`}</span>
        </text>
        <text style={LINE} wrapMode="none">
          <span fg={T.dim}>{`${result.directories.length} ${plural(result.directories.length, "folder")}`}</span>
          <span fg={T.faint}>{" · "}</span>
          <span fg={T.dim}>{formatBytes(result.bytes)}</span>
          <span fg={T.faint}>{" · "}</span>
          <span fg={T.dim}>{`${Math.max(0, Math.round(result.durationMs))} ms`}</span>
          <span fg={T.faint}>{` · ${plan.files.length} planned`}</span>
        </text>
        <Rule width={innerW} />
        {rows.map((row, index) => {
          if (row.kind === "header") {
            return (
              <text key={`row-${index}`} style={LINE} wrapMode="none" fg={row.color}>
                <b>{fit(row.text, innerW)}</b>
              </text>
            );
          }
          if (row.kind === "more") {
            return (
              <text key={`row-${index}`} style={LINE} wrapMode="none" fg={row.color}>
                {fit(row.text, innerW)}
              </text>
            );
          }
          return (
            <text key={`row-${index}`} style={LINE} wrapMode="none">
              <span fg={row.markerColor ?? T.faint}>{`${row.marker ?? " "} `}</span>
              <span fg={row.color}>{fit(row.text, innerW - 2)}</span>
            </text>
          );
        })}
      </box>
    </Panel>
  );
}

/* --------------------------------- right panel -------------------------------- */

function NextPanel(props: {
  project: TuiProjectResult;
  agent?: DetectedAgent;
  actions: Step3Action[];
  actionFocus: number;
  note?: string | null;
  noteTone: "teal" | "err";
  rightWidth: number;
  mainHeight: number;
  onActionClick: (index: number) => void;
}) {
  const { project, agent, actions, actionFocus, note, noteTone, rightWidth, mainHeight, onActionClick } = props;
  const innerW = Math.max(12, rightWidth - 4);
  const innerH = Math.max(6, mainHeight - 2);

  const noteLines = note ? wrapText(note, innerW, 2) : [];
  const bottomRows = 1 + 1 + actions.length + noteLines.length;
  const topBudget = Math.max(0, innerH - bottomRows);

  const topLines: Array<{ text: string; color: string; bold?: boolean }> = [];
  const commands = project.plan.after;
  if (topBudget > 0) {
    if (commands.length > 0) {
      topLines.push({ text: "After creating", color: T.teal, bold: true });
      let full = false;
      for (const command of commands) {
        for (const line of wrapText(`› ${command}`, innerW, 2)) {
          if (topLines.length >= topBudget) {
            full = true;
            break;
          }
          topLines.push({ text: line, color: T.text });
        }
        if (full) break;
      }
    }
    if (agent) {
      const needsGap = topLines.length > 0;
      const remaining = topBudget - topLines.length - (needsGap ? 1 : 0);
      const text = `AGENTS.md briefs ${agent.name} on this project's architecture, commands and conventions.`;
      const lines = remaining > 0 ? wrapText(text, innerW, Math.min(3, remaining)) : [];
      if (lines.length > 0) {
        if (needsGap) topLines.push({ text: "", color: T.faint });
        for (const line of lines) topLines.push({ text: line, color: T.dim });
      }
    }
    if (topLines.length === 0) {
      topLines.push({ text: "Everything is in place.", color: T.dim });
      const manifest = wrapText("AGENTS.md and .memar/manifest.json describe what Memar wrote.", innerW, Math.min(2, Math.max(0, topBudget - 1)));
      for (const line of manifest) topLines.push({ text: line, color: T.faint });
    }
  }

  return (
    <Panel title="Next steps" width={rightWidth} height={mainHeight} borderColor={T.border}>
      <box style={{ height: innerH, width: innerW, flexDirection: "column", overflow: "hidden" }}>
        <box style={{ flexGrow: 1, width: innerW, flexDirection: "column", overflow: "hidden" }}>
          {topLines.map((line, index) => (
            <text key={`top-${index}`} style={LINE} wrapMode="none" fg={line.color}>
              {line.bold ? <b>{line.text}</b> : line.text}
            </text>
          ))}
        </box>
        <Rule width={innerW} />
        <text style={LINE} wrapMode="none" fg={T.teal}>
          <b>Actions</b>
        </text>
        {actions.map((action, index) => {
          const focused = index === actionFocus;
          const hint = ACTION_HINTS[action.id];
          const labelMax = Math.max(4, innerW - 2 - hint.length - 1);
          const label = fit(action.label, labelMax);
          const pad = " ".repeat(Math.max(0, innerW - 2 - label.length - hint.length));
          return (
            <box
              key={action.id}
              style={{
                height: 1,
                width: innerW,
                flexShrink: 0,
                flexDirection: "row",
                backgroundColor: focused ? T.panelHi : T.panel,
              }}
              onMouseDown={() => onActionClick(index)}
            >
              <text style={{ height: 1, width: innerW, flexShrink: 0 }} wrapMode="none">
                <span fg={focused ? T.teal : T.faint}>
                  <b>{focused ? "▸ " : "  "}</b>
                </span>
                <span fg={focused ? T.white : T.text}>{focused ? <b>{label}</b> : label}</span>
                <span fg={focused ? T.gold : T.faint}>{`${pad}${hint}`}</span>
              </text>
            </box>
          );
        })}
        {noteLines.map((line, index) => (
          <text key={`note-${index}`} style={LINE} wrapMode="none" fg={noteTone === "err" ? T.err : T.teal}>
            {line}
          </text>
        ))}
      </box>
    </Panel>
  );
}

/* ---------------------------------- done view ---------------------------------- */

export function DoneView(props: DoneViewProps) {
  return (
    <box style={{ flexDirection: "row", gap: 1, height: props.mainHeight, width: "100%" }}>
      <ProjectPanel
        project={props.project}
        resume={props.resume}
        leftWidth={props.leftWidth}
        mainHeight={props.mainHeight}
      />
      <NextPanel
        project={props.project}
        agent={props.agent}
        actions={props.actions}
        actionFocus={props.actionFocus}
        note={props.note}
        noteTone={props.noteTone ?? "teal"}
        rightWidth={props.rightWidth}
        mainHeight={props.mainHeight}
        onActionClick={props.onActionClick}
      />
    </box>
  );
}
