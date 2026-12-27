import type { ReactNode } from "react";
import type { DetectedAgent } from "../core/agents.ts";
import { collapseHome } from "../core/config.ts";
import type { LoadedBlueprint, VarDef } from "../core/template.ts";
import {
  createReadiness,
  existingModeLabel,
  existingModeOf,
  type EvaluateDraftResult,
  type Step2Draft,
  type Step2Field,
  type TargetInspection,
} from "./model.ts";
import { clamp, fit, formatBytes, plural, wrapText } from "./text.ts";
import { THEME as T } from "./theme.ts";
import { Panel, Rule } from "./ui.tsx";

const LINE = { height: 1, flexShrink: 0 } as const;

/* ---------------------------------- helpers ---------------------------------- */

function existingColor(mode: "off" | "skip" | "overwrite"): string {
  if (mode === "overwrite") return T.terra;
  if (mode === "skip") return T.teal;
  return T.gold;
}

interface StatusChip {
  text: string;
  color: string;
}

function targetStatus(target: TargetInspection, draft: Pick<Step2Draft, "into" | "force">): StatusChip {
  if (target.parentProblem) return { text: `✕ ${target.parentProblem}`, color: T.err };
  if (target.isFile) return { text: "✕ a file exists at this path", color: T.err };
  if (target.nonEmpty) {
    const mode = existingModeOf(draft);
    const how = mode === "overwrite" ? "overwrite conflicts" : mode === "skip" ? "add into · skip existing" : "not adding yet";
    return {
      text: `● ${target.itemCount} existing ${plural(target.itemCount, "item")} · ${how}`,
      color: existingColor(mode),
    };
  }
  if (target.exists && target.isDirectory) return { text: "○ folder exists · empty", color: T.teal };
  return { text: "◆ new folder", color: T.teal };
}

function optionLabel(def: VarDef, value: string): string {
  const option = def.options?.find((entry) => entry.value === value);
  return option?.label ?? value;
}

/* ---------------------------------- left pane --------------------------------- */

export interface ShapeViewProps {
  blueprint: LoadedBlueprint;
  draft: Step2Draft;
  evaluation: EvaluateDraftResult;
  fields: Step2Field[];
  focus: number;
  help: string;
  availableAgent?: DetectedAgent;
  agentPreference: string;
  submitError?: string | null;
  leftWidth: number;
  rightWidth: number;
  mainHeight: number;
  onNameInput: (value: string) => void;
  onLocationInput: (value: string) => void;
  onVarInput: (key: string, value: string) => void;
  onFieldClick: (index: number) => void;
}

/**
 * Text fields render as static, left-aligned text when not focused (so long defaults show their
 * beginning) and swap to a real single-line <input> only while focused.
 */
function TextControl(props: {
  focused: boolean;
  value: string;
  placeholder: string;
  width: number;
  onInput: (value: string) => void;
}) {
  if (!props.focused) {
    const hasValue = props.value.length > 0;
    const shown = fit(hasValue ? props.value : props.placeholder, props.width);
    return (
      <text style={{ height: 1, width: props.width, flexShrink: 0 }} wrapMode="none" fg={hasValue ? T.text : T.faint}>
        {shown}
      </text>
    );
  }
  return (
    <input
      focused
      value={props.value}
      placeholder={props.placeholder}
      maxLength={260}
      onInput={props.onInput}
      style={{
        width: props.width,
        flexShrink: 0,
        backgroundColor: T.inputFocus,
        focusedBackgroundColor: T.inputFocus,
        textColor: T.white,
        focusedTextColor: T.white,
        placeholderColor: T.faint,
      }}
    />
  );
}

/* --------------------------------- right pane --------------------------------- */

function PreviewPanel(props: {
  blueprint: LoadedBlueprint;
  draft: Step2Draft;
  evaluation: EvaluateDraftResult;
  rightWidth: number;
  mainHeight: number;
}) {
  const { draft, evaluation, rightWidth, mainHeight } = props;
  const innerW = Math.max(12, rightWidth - 4);
  const innerH = Math.max(6, mainHeight - 2);
  const target = evaluation.target;
  const plan = evaluation.plan;
  const chip = targetStatus(target, draft);
  const shownTarget = target.targetDir && !target.parentProblem ? collapseHome(target.targetDir) : "—";
  const targetLines = wrapText(shownTarget, innerW, 2);
  const after = plan?.after ?? [];
  const afterLine = after.length > 0 ? fit(`↳ After  ${after.join("  ·  ")}`, innerW) : "";
  const fixedRows = 1 + Math.max(1, targetLines.length) + 1 + 1 + 1 + 1 + 1;
  const bottomRows = afterLine ? 1 : 0;
  const treeRows = Math.max(0, innerH - fixedRows - bottomRows);

  let tree: Array<{ text: string; color: string; prefix?: string }> = [];
  if (treeRows > 0) {
    if (!plan) {
      const message = evaluation.varsError ?? evaluation.planError ?? "Preview is not available yet.";
      tree = wrapText(message, innerW, treeRows).map((line) => ({ text: line, color: T.err }));
    } else if (evaluation.treeLines.length === 0) {
      tree = [{ text: "(no files)", color: T.faint }];
    } else if (evaluation.treeLines.length > treeRows) {
      const keep = Math.max(0, treeRows - 1);
      tree = [
        ...evaluation.treeLines.slice(0, keep).map((line) => ({ text: fit(line, innerW), color: T.text })),
        { text: `… +${evaluation.treeLines.length - keep} more`, color: T.faint },
      ];
    } else {
      tree = evaluation.treeLines.map((line) => ({ text: fit(line, innerW), color: T.text }));
    }
  }

  const bodyH = Math.max(4, innerH - (afterLine ? 1 : 0));

  return (
    <Panel title="Live preview" width={rightWidth} height={mainHeight} borderColor={T.border}>
      <box style={{ height: bodyH, width: innerW, flexDirection: "column", overflow: "hidden" }}>
        <text style={LINE} wrapMode="none">
          <span fg={T.teal}>
            <b>Target folder</b>
          </span>
        </text>
        {targetLines.map((line, index) => (
          <text key={`target-${index}`} style={LINE} wrapMode="none" fg={T.text}>
            {line}
          </text>
        ))}
        <text style={LINE} wrapMode="none" fg={chip.color}>
          {fit(chip.text, innerW)}
        </text>
        <Rule width={innerW} />
        <text style={LINE} wrapMode="none">
          {plan ? (
            <>
              <span fg={T.gold}>{`${plan.files.length} ${plural(plan.files.length, "file")}`}</span>
              <span fg={T.faint}>{"  ·  "}</span>
              <span fg={T.dim}>{`${plan.directories.length} ${plural(plan.directories.length, "folder")}`}</span>
              <span fg={T.faint}>{"  ·  "}</span>
              <span fg={T.dim}>{formatBytes(plan.totalBytes)}</span>
            </>
          ) : (
            <span fg={T.faint}>Nothing planned yet</span>
          )}
        </text>
        <Rule width={innerW} />
        <text style={LINE} wrapMode="none">
          <span fg={T.teal}>
            <b>Architecture</b>
          </span>
          <span fg={T.faint}>{"  ·  dry-run, nothing written"}</span>
        </text>
        {tree.map((entry, index) => {
          const match = /^([│ ]*[├└]─ )(.+)$/.exec(entry.text);
          if (match && entry.color === T.text) {
            const rest = match[2]!;
            const isDir = rest.endsWith("/");
            return (
              <text key={`t-${index}`} style={LINE} wrapMode="none">
                <span fg={T.faint}>{match[1]}</span>
                <span fg={isDir ? T.teal : T.text}>{rest}</span>
              </text>
            );
          }
          return (
            <text key={`t-${index}`} style={LINE} wrapMode="none" fg={entry.color}>
              {entry.text}
            </text>
          );
        })}
      </box>
      {afterLine ? (
        <text style={LINE} wrapMode="none" fg={T.goldSoft}>
          {afterLine}
        </text>
      ) : null}
    </Panel>
  );
}

/* ---------------------------------- shape view -------------------------------- */

export function ShapeView(props: ShapeViewProps) {
  const {
    blueprint,
    draft,
    evaluation,
    fields,
    focus,
    help,
    availableAgent,
    agentPreference,
    submitError,
    leftWidth,
    rightWidth,
    mainHeight,
    onNameInput,
    onLocationInput,
    onVarInput,
    onFieldClick,
  } = props;

  const innerW = Math.max(14, leftWidth - 4);
  const innerH = Math.max(8, mainHeight - 2);
  const labelW = clamp(Math.floor(innerW * 0.42), 10, 18);
  const controlW = Math.max(8, innerW - 2 - labelW);
  const readiness = createReadiness(evaluation, draft);
  const canCreate = readiness.canCreate;
  const mode = existingModeOf(draft);

  /* Status message shown under the form: submit errors first, then the blocker or existing-folder note. */
  let status: { text: string; color: string } | null = null;
  if (submitError) {
    status = { text: submitError, color: T.err };
  } else if (!canCreate) {
    status = { text: readiness.reason ?? "Not ready yet.", color: readiness.tone === "gold" ? T.gold : T.err };
  } else if (readiness.info) {
    const tone = readiness.info.tone;
    status = {
      text: readiness.info.text,
      color: tone === "terra" ? T.terra : tone === "teal" ? T.teal : tone === "gold" ? T.gold : T.err,
    };
  }

  const helpLines = wrapText(help, innerW, 3);
  const statusLines = status ? wrapText(status.text, innerW, 2) : [];
  const belowRows = 1 + helpLines.length + statusLines.length;
  const fieldRows = Math.max(1, innerH - 2 - belowRows);
  const top = clamp(focus - Math.floor((fieldRows - 1) / 2), 0, Math.max(0, fields.length - fieldRows));
  const visible = fields.slice(top, top + fieldRows);
  const summaryMeta = `${blueprint.language}${blueprint.runtime ? ` · ${blueprint.runtime}` : ""}`;
  const nameBudget = Math.max(8, Math.min(26, Math.floor(innerW * 0.45)));
  const headName = fit(blueprint.name, nameBudget);
  const headMeta = fit(summaryMeta, Math.max(0, innerW - headName.length - 2 - 5));

  function renderField(field: Step2Field, index: number): ReactNode {
    const isFocused = index === focus;

    if (field.kind === "create") {
      const fileCount = evaluation.plan?.files.length ?? 0;
      const targetText = collapseHome(evaluation.target.targetDir || "");
      const background = canCreate ? (isFocused ? T.teal : T.panelHi) : isFocused ? T.panelHi : T.panel;
      const textColor = canCreate ? (isFocused ? T.dark : T.teal) : isFocused ? T.terra : T.faint;
      const text = canCreate
        ? `${isFocused ? "▸ " : "  "}Create project  ⏎   ${fileCount} ${plural(fileCount, "file")} → ${targetText}`
        : `${isFocused ? "▸ " : "  "}Create project  ·  blocked`;
      return (
        <box
          key="create"
          style={{ height: 1, width: innerW, flexShrink: 0, flexDirection: "row", backgroundColor: background }}
          onMouseDown={() => onFieldClick(index)}
        >
          <text style={LINE} wrapMode="none">
            <span fg={textColor}>
              <b>{fit(text, innerW)}</b>
            </span>
          </text>
        </box>
      );
    }

    const labelText = fit(field.label, labelW - 1);

    let control: ReactNode;
    switch (field.kind) {
      case "name":
        control = (
          <TextControl
            focused={isFocused}
            value={draft.name}
            placeholder="my-app"
            width={controlW}
            onInput={onNameInput}
          />
        );
        break;
      case "location":
        control = (
          <TextControl
            focused={isFocused}
            value={draft.parentDir}
            placeholder="~/projects"
            width={controlW}
            onInput={onLocationInput}
          />
        );
        break;
      case "existing": {
        const text = `‹ ${existingModeLabel(mode)} ›`;
        control = (
          <text style={{ height: 1, width: controlW, flexShrink: 0 }} wrapMode="none" fg={existingColor(mode)}>
            {isFocused ? <b>{fit(text, controlW)}</b> : fit(text, controlW)}
          </text>
        );
        break;
      }
      case "var": {
        const def = field.varDef;
        if (def.type === "boolean") {
          const on = evaluation.vars[def.key] === true;
          control = (
            <text style={{ height: 1, width: controlW, flexShrink: 0 }} wrapMode="none">
              <span fg={on ? T.teal : T.faint}>
                <b>{on ? "[✓]" : "[ ]"}</b>
              </span>
              <span fg={isFocused ? (on ? T.white : T.dim) : on ? T.text : T.faint}>{` ${on ? "On" : "Off"}`}</span>
            </text>
          );
        } else if (def.type === "select") {
          const value = String(evaluation.vars[def.key] ?? "");
          const text = `‹ ${optionLabel(def, value)} ›`;
          control = (
            <text style={{ height: 1, width: controlW, flexShrink: 0 }} wrapMode="none" fg={T.gold}>
              {isFocused ? <b>{fit(text, controlW)}</b> : fit(text, controlW)}
            </text>
          );
        } else {
          control = (
            <TextControl
              focused={isFocused}
              value={String(evaluation.vars[def.key] ?? "")}
              placeholder={def.placeholder ?? def.label}
              width={controlW}
              onInput={(value) => onVarInput(def.key, value)}
            />
          );
        }
        break;
      }
      case "launch": {
        if (availableAgent) {
          const on = draft.launch;
          control = (
            <text style={{ height: 1, width: controlW, flexShrink: 0 }} wrapMode="none">
              <span fg={on ? T.teal : T.faint}>
                <b>{on ? "[✓]" : "[ ]"}</b>
              </span>
              <span fg={isFocused ? T.white : on ? T.text : T.faint}>{` ${fit(availableAgent.name, controlW - 4)}`}</span>
            </text>
          );
        } else {
          const text = agentPreference !== "auto" ? `"${agentPreference}" is not installed` : "No agent detected";
          control = (
            <text style={{ height: 1, width: controlW, flexShrink: 0 }} wrapMode="none" fg={T.faint}>
              {fit(text, controlW)}
            </text>
          );
        }
        break;
      }
    }

    return (
      <box
        key={field.key}
        style={{
          height: 1,
          width: innerW,
          flexShrink: 0,
          flexDirection: "row",
          backgroundColor: isFocused ? T.panelHi : T.panel,
        }}
        onMouseDown={() => onFieldClick(index)}
      >
        <text style={{ height: 1, width: 2, flexShrink: 0 }} wrapMode="none" fg={isFocused ? T.teal : T.faint}>
          <b>{isFocused ? "▌ " : "  "}</b>
        </text>
        <text
          style={{ height: 1, width: labelW, flexShrink: 0 }}
          wrapMode="none"
          fg={isFocused ? T.white : T.dim}
        >
          {isFocused ? <b>{labelText}</b> : labelText}
        </text>
        {control}
      </box>
    );
  }

  return (
    <box style={{ flexDirection: "row", gap: 1, height: mainHeight, width: "100%" }}>
      <Panel title={`Shape · ${fit(blueprint.name, Math.max(8, leftWidth - 20))}`} width={leftWidth} height={mainHeight}>
        <box style={{ height: innerH, width: innerW, flexDirection: "column", overflow: "hidden" }}>
          <box style={{ height: 1, width: innerW, flexShrink: 0, flexDirection: "row", justifyContent: "space-between" }}>
            <text style={LINE} wrapMode="none">
              <span fg={T.gold}>
                <b>{headName}</b>
              </span>
              <span fg={T.faint}>{headMeta ? `  ${headMeta}` : ""}</span>
            </text>
            <text style={LINE} wrapMode="none" fg={T.faint}>
              {`${focus + 1}/${fields.length}`}
            </text>
          </box>
          <Rule width={innerW} />
          <box style={{ flexGrow: 1, width: innerW, flexDirection: "column", overflow: "hidden" }}>
            {visible.map((field, offset) => renderField(field, top + offset))}
          </box>
          <Rule width={innerW} />
          {helpLines.map((line, index) => (
            <text key={`help-${index}`} style={LINE} wrapMode="none" fg={T.dim}>
              {line}
            </text>
          ))}
          {statusLines.map((line, index) => (
            <text key={`status-${index}`} style={LINE} wrapMode="none" fg={status!.color}>
              {index === 0 ? <b>{line}</b> : line}
            </text>
          ))}
        </box>
      </Panel>
      <PreviewPanel
        blueprint={blueprint}
        draft={draft}
        evaluation={evaluation}
        rightWidth={rightWidth}
        mainHeight={mainHeight}
      />
    </box>
  );
}
