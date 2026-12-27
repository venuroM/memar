import type { ReactNode } from "react";
import { THEME as T } from "./theme.ts";
import { fit } from "./text.ts";

export function Panel(props: {
  title?: string;
  width?: number;
  height?: number;
  flexGrow?: number;
  borderColor?: string;
  titleColor?: string;
  backgroundColor?: string;
  paddingX?: number;
  children?: ReactNode;
}) {
  return (
    <box
      title={props.title ? ` ${fit(props.title, Math.max(8, (props.width ?? 40) - 8))} ` : undefined}
      titleColor={props.titleColor ?? T.teal}
      style={{
        width: props.width,
        height: props.height,
        flexGrow: props.flexGrow,
        flexShrink: 1,
        flexDirection: "column",
        border: true,
        borderStyle: "rounded",
        borderColor: props.borderColor ?? T.border,
        backgroundColor: props.backgroundColor ?? T.panel,
        paddingX: props.paddingX ?? 1,
        overflow: "hidden",
      }}
    >
      {props.children}
    </box>
  );
}

export function Rule({ width, color = T.border }: { width: number; color?: string }) {
  return (
    <text fg={color} style={{ height: 1, flexShrink: 0 }} wrapMode="none">
      {"─".repeat(Math.max(0, Math.floor(width)))}
    </text>
  );
}

export function TopBar({ step }: { step: 1 | 2 | 3 }) {
  const steps: Array<{ n: 1 | 2 | 3; label: string }> = [
    { n: 1, label: "Blueprint" },
    { n: 2, label: "Shape" },
    { n: 3, label: "Done" },
  ];
  return (
    <box
      style={{
        height: 1,
        flexShrink: 0,
        flexDirection: "row",
        justifyContent: "space-between",
        backgroundColor: T.bgDeep,
        paddingX: 2,
      }}
    >
      <text wrapMode="none">
        <span fg={T.gold}>
          <b>معمار</b>
        </span>
        <span fg={T.teal}>{" ◆ "}</span>
        <span fg={T.text}>
          <b>MEMAR</b>
        </span>
        <span fg={T.faint}>{"  architecture studio"}</span>
      </text>
      <text wrapMode="none">
        {steps.map((entry, index) => {
          const active = entry.n === step;
          const done = entry.n < step;
          return (
            <span key={entry.n}>
              {index > 0 ? <span fg={T.faint}>{"  "}</span> : null}
              {active ? (
                <span fg={T.bgDeep} bg={T.teal}>
                  <b>{` ${entry.n} ${entry.label} `}</b>
                </span>
              ) : done ? (
                <span fg={T.gold}>{`✓ ${entry.n} ${entry.label}`}</span>
              ) : (
                <span fg={T.faint}>{`○ ${entry.n} ${entry.label}`}</span>
              )}
            </span>
          );
        })}
      </text>
    </box>
  );
}

export function Footer({ hints }: { hints: Array<[string, string]> }) {
  return (
    <box style={{ height: 1, flexShrink: 0, backgroundColor: T.bgDeep, paddingX: 2 }}>
      <text wrapMode="none" truncate>
        {hints.map(([key, label], index) => (
          <span key={`${key}-${index}`}>
            {index > 0 ? <span fg={T.faint}>{"   "}</span> : null}
            <span fg={T.gold}>{key}</span>
            <span fg={T.dim}>{` ${label}`}</span>
          </span>
        ))}
      </text>
    </box>
  );
}
