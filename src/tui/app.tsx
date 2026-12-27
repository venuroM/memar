import { useMemo, useRef, useState } from "react";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import {
  detectAgents,
  openInFileExplorer,
  type DetectedAgent,
} from "../core/agents.ts";
import { defaultProjectsDirectory, loadConfig, type MemarConfig } from "../core/config.ts";
import { detectEditors, openInEditor, selectEditor } from "../core/editors.ts";
import { errorMessage } from "../core/errors.ts";
import { loadRegistry, removeCustomBlueprint, saveCustomBlueprint, type Registry } from "../core/registry.ts";
import { classifyCommand } from "../core/runner.ts";
import { applyPlan, type PlanAfterStep } from "../core/scaffold.ts";
import { getDefaultBlueprintInfo, recordProjectCreated, setDefaultBlueprint } from "../core/state.ts";
import type { LoadedBlueprint } from "../core/template.ts";
import { checkBlueprintToolchains } from "../core/toolchain.ts";
import {
  BUILDER_TABS,
  BuilderView,
  builderFieldCount,
  buildYamlFromTuiDraft,
  createTuiBuilderDraft,
  draftFromLoadedBlueprint,
  type BuilderTab,
  type TuiBuilderDraft,
} from "./builder.tsx";
import {
  FolderPickerView,
  availableWindowsDrives,
  createSubfolder,
  listFolderEntries,
} from "./folder-picker.tsx";
import { ChooseView } from "./choose.tsx";
import { DocsView } from "./docs.tsx";
import { DoneView } from "./done.tsx";
import { DOCS } from "../core/docs.ts";
import {
  buildStep2Fields,
  chooseAgent,
  chooseVisibleItems,
  createDraft,
  createReadiness,
  cycleExistingMode,
  defaultStep3Focus,
  effectiveProjectName,
  evaluateDraft,
  existingModeOf,
  fieldHelp,
  filterBlueprints,
  isTextInputField,
  step3Actions,
  withVarValue,
  type Step2Draft,
  type Step2Field,
  type Step3Action,
  type TuiOutcome,
  type TuiProjectResult,
  type TuiResumeInfo,
} from "./model.ts";
import { ShapeView } from "./shape.tsx";
import { clamp } from "./text.ts";
import { THEME as T } from "./theme.ts";
import { Footer, TopBar } from "./ui.tsx";

export const MIN_WIDTH = 80;
export const MIN_HEIGHT = 24;

export interface MemarTuiProps {
  /** Blueprint library. Defaults to the user's registry (built-ins + custom). */
  registry?: Registry;
  /** Preferences (author, default directory, agent, launch toggle). */
  config?: MemarConfig;
  /** Coding agents on PATH. Defaults to `detectAgents()`. */
  agents?: DetectedAgent[];
  /** Timestamp used for `{{year}}`, `{{date}}` and the manifest. */
  now?: Date;
  /** Start with this blueprint selected in the library. */
  initialBlueprintId?: string;
  /** Re-open on step 3 after an attached agent session ended. */
  resume?: TuiResumeInfo;
  /** Called once when the studio wants to quit or hand the terminal to an agent. */
  onOutcome: (outcome: TuiOutcome) => void;
  /** Injection point for "Open folder" (defaults to the OS file manager). */
  openFolder?: (dir: string) => void;
}

export interface Layout {
  mainHeight: number;
  leftWidth: number;
  rightWidth: number;
}

/** Split the terminal between the form/list column and the preview column. */
export function computeLayout(width: number, height: number): Layout {
  const mainHeight = Math.max(6, height - 2);
  const leftWidth = clamp(Math.floor((width - 1) * 0.5), 38, 68);
  const rightWidth = Math.max(24, width - leftWidth - 1);
  return { mainHeight, leftWidth, rightWidth };
}

function initialLibrary(
  registry: Registry,
  blueprintId: string | undefined,
  config: MemarConfig,
): { cursor: number; notice?: string } {
  if (!blueprintId) {
    const defaultInfo = getDefaultBlueprintInfo(undefined, config);
    if (defaultInfo) {
      const index = registry.blueprints.findIndex((entry) => entry.id === defaultInfo.blueprintId);
      if (index >= 0) {
        const bp = registry.blueprints[index]!;
        const reason =
          defaultInfo.source === "pinned"
            ? "your default"
            : `your usual (${defaultInfo.count} builds)`;
        return { cursor: index, notice: `★ Selected ${bp.name} (${reason}).` };
      }
    }
    return { cursor: 0 };
  }
  const needle = blueprintId.trim().toLowerCase();
  if (!needle) return { cursor: 0 };
  const index = registry.blueprints.findIndex(
    (entry) => entry.id.toLowerCase() === needle || entry.name.toLowerCase() === needle,
  );
  if (index >= 0) return { cursor: index };
  return { cursor: 0, notice: `Blueprint "${blueprintId}" was not found — showing the full library.` };
}

export function MemarTui(props: MemarTuiProps) {
  const [registryState, setRegistryState] = useState<Registry>(() => props.registry ?? loadRegistry());
  const registry = props.registry ?? registryState;
  const config = useMemo(() => props.config ?? loadConfig(), [props.config]);
  const agents = useMemo(() => props.agents ?? detectAgents(), [props.agents]);
  const now = useMemo(() => props.now ?? new Date(), [props.now]);
  const openFolder = props.openFolder ?? openInFileExplorer;
  const allBlueprints = registry.blueprints;
  const availableAgent = useMemo(() => chooseAgent(config, agents), [config, agents]);
  const preferredEditor = useMemo(() => selectEditor(config.editor, detectEditors()), [config.editor]);

  const { width, height } = useTerminalDimensions();
  const fits = width >= MIN_WIDTH && height >= MIN_HEIGHT;
  const { mainHeight, leftWidth, rightWidth } = computeLayout(width, height);

  /* ------------------------------- initial state ------------------------------ */

  const [boot] = useState(() => {
    const library = initialLibrary(registry, props.initialBlueprintId, config);
    return {
      cursor: library.cursor,
      notice: library.notice,
      step: (props.resume?.project ? 3 : 1) as 1 | 2 | 3,
      resume: props.resume,
    };
  });

  const [step, setStep] = useState<1 | 2 | 3>(boot.step);

  /* ---------------------------------- step 1 ---------------------------------- */

  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [cursor, setCursor] = useState(boot.cursor);
  const [notice, setNotice] = useState<string | undefined>(boot.notice);

  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderEditingId, setBuilderEditingId] = useState<string | null>(null);
  const [builderTab, setBuilderTab] = useState<BuilderTab>("basics");
  const [builderDraft, setBuilderDraft] = useState<TuiBuilderDraft>(() => createTuiBuilderDraft());
  const [builderFocus, setBuilderFocus] = useState(0);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [docsOpen, setDocsOpen] = useState(false);
  const [docsIndex, setDocsIndex] = useState(0);
  const [docsScroll, setDocsScroll] = useState(0);

  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [pickerDir, setPickerDir] = useState("");
  const [pickerCursor, setPickerCursor] = useState(0);
  const [pickerCreating, setPickerCreating] = useState(false);
  const [pickerNewName, setPickerNewName] = useState("");
  const [pickerError, setPickerError] = useState<string | null>(null);

  const pickerListing = useMemo(
    () => (folderPickerOpen ? listFolderEntries(pickerDir) : { resolved: "", entries: [] }),
    [folderPickerOpen, pickerDir],
  );

  function openFolderPicker() {
    const start = draft?.parentDir || defaultProjectsDirectory(config);
    setPickerDir(start);
    setPickerCursor(0);
    setPickerCreating(false);
    setPickerNewName("");
    setPickerError(null);
    setFolderPickerOpen(true);
  }

  function confirmPickedFolder(dir: string) {
    setDraft((prev) => (prev ? { ...prev, parentDir: dir } : prev));
    setSubmitError(null);
    setFolderPickerOpen(false);
  }

  const builderYaml = useMemo(() => buildYamlFromTuiDraft(builderDraft), [builderDraft]);

  function openBuilder(existing?: LoadedBlueprint) {
    setConfirmDeleteId(null);
    if (existing) {
      setBuilderDraft(draftFromLoadedBlueprint(existing));
      setBuilderEditingId(existing.source === "custom" ? existing.id : null);
    } else {
      setBuilderDraft(createTuiBuilderDraft());
      setBuilderEditingId(null);
    }
    setBuilderTab("basics");
    setBuilderFocus(0);
    setBuilderError(null);
    setSearchFocused(false);
    setBuilderOpen(true);
  }

  function requestDeleteSelected() {
    if (!selected) return;
    if (selected.source !== "custom") {
      setNotice(`"${selected.name}" is built-in and cannot be deleted. Press e to remix a copy.`);
      return;
    }
    setConfirmDeleteId(selected.id);
    setNotice(`Delete custom blueprint "${selected.name}"? Press y to confirm, any other key to cancel.`);
  }

  function performDelete(id: string) {
    try {
      removeCustomBlueprint(id);
      const refreshed = loadRegistry();
      setRegistryState(refreshed);
      setCursor((c) => Math.max(0, Math.min(c, refreshed.blueprints.length - 1)));
      setNotice(`✓ Deleted custom blueprint "${id}".`);
    } catch (error) {
      setNotice(`✗ ${errorMessage(error)}`);
    } finally {
      setConfirmDeleteId(null);
    }
  }

  function saveBuilderBlueprint() {
    if (!builderDraft.name.trim()) {
      setBuilderTab("basics");
      setBuilderError("Name is required.");
      setBuilderFocus(0);
      return;
    }
    const validFiles = builderDraft.files.filter((f) => f.path.trim());
    if (validFiles.length === 0) {
      setBuilderTab("structure");
      setBuilderError("Add at least one file path.");
      setBuilderFocus(0);
      return;
    }
    try {
      const overwrite = Boolean(builderEditingId && builderEditingId === builderDraft.id.trim());
      const saved = saveCustomBlueprint(builderYaml, { format: "yaml", overwrite });
      const refreshed = loadRegistry();
      setRegistryState(refreshed);
      const idx = refreshed.blueprints.findIndex((bp) => bp.id === saved.blueprint.id);
      setQuery("");
      setCursor(idx >= 0 ? idx : 0);
      setNotice(`✓ ${overwrite ? "Updated" : "Created"} blueprint "${saved.blueprint.name}" (${saved.blueprint.id})`);
      setBuilderEditingId(null);
      setBuilderOpen(false);
    } catch (error) {
      setBuilderError(errorMessage(error));
    }
  }

  const filtered = useMemo(() => filterBlueprints(allBlueprints, query), [allBlueprints, query]);
  const safeCursor = clamp(cursor, 0, Math.max(0, filtered.length - 1));
  const selected = filtered[safeCursor];
  const visibleItems = chooseVisibleItems(mainHeight, Boolean(notice));
  const listTop = clamp(
    safeCursor - Math.floor(visibleItems / 2),
    0,
    Math.max(0, filtered.length - visibleItems),
  );

  /* ---------------------------------- step 2 ---------------------------------- */

  const [draft, setDraft] = useState<Step2Draft | null>(null);
  const [focusKey, setFocusKey] = useState("name");
  const [submitError, setSubmitError] = useState<string | null>(null);

  const activeBlueprint = draft ? allBlueprints.find((entry) => entry.id === draft.blueprintId) : undefined;
  const evaluation = useMemo(
    () => (draft && activeBlueprint ? evaluateDraft(activeBlueprint, draft, config, now) : null),
    [draft, activeBlueprint, config, now],
  );
  const fields = useMemo(
    () =>
      activeBlueprint && evaluation
        ? buildStep2Fields({ blueprint: activeBlueprint, evaluation, availableAgent, agentPreference: config.agent })
        : [],
    [activeBlueprint, evaluation, availableAgent, config.agent],
  );
  const focusIndex = Math.max(
    0,
    fields.findIndex((field) => field.key === focusKey),
  );
  const focusedField = fields[focusIndex];
  const help =
    focusedField && activeBlueprint && draft && evaluation
      ? fieldHelp(focusedField, {
          blueprint: activeBlueprint,
          draft,
          evaluation,
          availableAgent,
          agentPreference: config.agent,
          config,
        })
      : "";

  /* ---------------------------------- step 3 ---------------------------------- */

  const [project, setProject] = useState<TuiProjectResult | null>(boot.resume?.project ?? null);
  const [resumeInfo, setResumeInfo] = useState<TuiResumeInfo | undefined>(boot.resume);
  const [statusNote, setStatusNote] = useState<{ text: string; tone: "teal" | "err" } | null>(null);
  const [pinnedDefaultId, setPinnedDefaultId] = useState<string>(config.defaultBlueprint);

  const projectBlueprint = project ? allBlueprints.find((entry) => entry.id === project.blueprintId) : undefined;
  const projectSetupCommands = useMemo(() => {
    if (!project) return [];
    const steps: PlanAfterStep[] = project.plan.afterSteps ?? project.plan.after.map((command) => ({ command }));
    return steps
      .filter((step) => step.auto === true || !classifyCommand(step.command).longRunning)
      .map((step) => step.command);
  }, [project]);
  const projectMissingTool = useMemo(() => {
    if (!project || !projectBlueprint) return undefined;
    const tools = checkBlueprintToolchains(
      {
        language: projectBlueprint.language,
        runtime: projectBlueprint.runtime,
        requires: projectBlueprint.requires,
        after: project.plan.after,
      },
      { includeVersion: false },
    );
    const missing = tools.find((tool) => !tool.installed && tool.canAutoInstall);
    return missing ? { id: missing.id, name: missing.name } : undefined;
  }, [project, projectBlueprint]);

  const actions = useMemo(
    () =>
      step3Actions(availableAgent, Boolean(resumeInfo?.agentName), {
        setupCommandCount: projectSetupCommands.length,
        missingTool: projectMissingTool,
        editorName: preferredEditor && !preferredEditor.terminal ? preferredEditor.name : undefined,
        isDefaultBlueprint: project ? pinnedDefaultId === project.blueprintId : false,
      }),
    [availableAgent, resumeInfo?.agentName, projectSetupCommands.length, projectMissingTool, preferredEditor, project, pinnedDefaultId],
  );
  const [actionIndex, setActionIndex] = useState(() => {
    if (!boot.resume) return 0;
    if (boot.resume.error) {
      const retry = actions.findIndex((action) => action.id === "agent");
      if (retry >= 0) return retry;
      return 0;
    }
    return defaultStep3Focus(actions, false, Boolean(availableAgent));
  });
  const safeActionIndex = clamp(actionIndex, 0, Math.max(0, actions.length - 1));

  const emittedRef = useRef(false);

  /* ---------------------------------- actions --------------------------------- */

  function emit(outcome: TuiOutcome) {
    if (emittedRef.current) return;
    emittedRef.current = true;
    props.onOutcome(outcome);
  }

  function quit(code: number) {
    emit({ kind: "exit", code });
  }

  function enterBlueprint(blueprint: LoadedBlueprint) {
    setDraft(createDraft(blueprint, config));
    setFocusKey("name");
    setSubmitError(null);
    setSearchFocused(false);
    setNotice(undefined);
    setStep(2);
  }

  function backToLibrary() {
    setDraft(null);
    setSubmitError(null);
    setSearchFocused(false);
    setStep(1);
  }

  function moveCursor(delta: number) {
    setCursor(clamp(safeCursor + delta, 0, Math.max(0, filtered.length - 1)));
  }

  function updateDraft(patch: Partial<Step2Draft>) {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setSubmitError(null);
  }

  function changeVar(key: string, value: string | boolean) {
    if (!activeBlueprint) return;
    setDraft((prev) =>
      prev ? withVarValue(prev, activeBlueprint, config, now, key, value) : prev,
    );
    setSubmitError(null);
  }

  function moveFocus(delta: number, wrap = false) {
    if (fields.length === 0) return;
    let next = focusIndex + delta;
    next = wrap ? (next + fields.length) % fields.length : clamp(next, 0, fields.length - 1);
    setFocusKey(fields[next]!.key);
  }

  function toggleLaunch() {
    if (!availableAgent) return;
    setDraft((prev) => (prev ? { ...prev, launch: !prev.launch } : prev));
    setSubmitError(null);
  }

  function cycleExisting(dir: 1 | -1) {
    if (!draft) return;
    const next = cycleExistingMode(existingModeOf(draft), dir);
    updateDraft({ into: next !== "off", force: next === "overwrite" });
  }

  function cycleSelect(field: Step2Field, dir: 1 | -1) {
    if (field.kind !== "var" || !evaluation) return;
    const def = field.varDef;
    const values = def.options?.map((option) => option.value) ?? [];
    if (values.length === 0) return;
    const current = String(evaluation.vars[def.key] ?? values[0]);
    const index = Math.max(0, values.indexOf(current));
    const next = values[(index + dir + values.length) % values.length]!;
    changeVar(def.key, next);
  }

  function toggleBoolean(field: Step2Field) {
    if (field.kind !== "var" || !evaluation) return;
    changeVar(field.key, !(evaluation.vars[field.key] === true));
  }

  /** Left/right (and Space via activate) on choice fields. Returns false when the field ignores it. */
  function cycleField(field: Step2Field, dir: 1 | -1): boolean {
    switch (field.kind) {
      case "existing":
        cycleExisting(dir);
        return true;
      case "launch":
        toggleLaunch();
        return true;
      case "var":
        if (field.varDef.type === "boolean") {
          toggleBoolean(field);
          return true;
        }
        if (field.varDef.type === "select") {
          cycleSelect(field, dir);
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  function createProjectNow() {
    if (!draft || !activeBlueprint || !evaluation) return;
    const readiness = createReadiness(evaluation, draft);
    if (!readiness.canCreate || !evaluation.plan) {
      setSubmitError(readiness.reason ?? "Not ready yet.");
      return;
    }
    const mode = existingModeOf(draft);
    let result;
    try {
      result = applyPlan(evaluation.plan, { into: mode !== "off", force: mode === "overwrite" });
    } catch (error) {
      setSubmitError(errorMessage(error));
      return;
    }
    const usage = recordProjectCreated(
      { blueprintId: activeBlueprint.id, name: effectiveProjectName(draft.name), targetDir: result.targetDir, now },
      config,
    );
    const created: TuiProjectResult = {
      name: effectiveProjectName(draft.name),
      targetDir: result.targetDir,
      blueprintId: activeBlueprint.id,
      blueprintName: activeBlueprint.name,
      plan: evaluation.plan,
      result,
      overrides: draft.overrides,
    };
    const launchRequested = draft.launch;
    const shouldLaunch = launchRequested && Boolean(availableAgent);
    if (shouldLaunch && availableAgent) {
      emit({ kind: "agent", dir: created.targetDir, agent: availableAgent, project: created });
      return;
    }
    const nextSteps: PlanAfterStep[] = created.plan.afterSteps ?? created.plan.after.map((command) => ({ command }));
    const nextSetupCommands = nextSteps
      .filter((step) => step.auto === true || !classifyCommand(step.command).longRunning)
      .map((step) => step.command);
    const nextTools = checkBlueprintToolchains(
      {
        language: activeBlueprint.language,
        runtime: activeBlueprint.runtime,
        requires: activeBlueprint.requires,
        after: created.plan.after,
      },
      { includeVersion: false },
    );
    const nextMissing = nextTools.find((tool) => !tool.installed && tool.canAutoInstall);
    const nextActions = step3Actions(availableAgent, false, {
      setupCommandCount: nextSetupCommands.length,
      missingTool: nextMissing ? { id: nextMissing.id, name: nextMissing.name } : undefined,
      editorName: preferredEditor && !preferredEditor.terminal ? preferredEditor.name : undefined,
      isDefaultBlueprint: pinnedDefaultId === created.blueprintId,
    });
    setProject(created);
    setResumeInfo(undefined);
    setStatusNote(
      usage.shouldSuggestDefault
        ? { text: `Built ${usage.count}× with ${activeBlueprint.name} — pin it as your default below!`, tone: "teal" }
        : null,
    );
    setActionIndex(defaultStep3Focus(nextActions, launchRequested, Boolean(availableAgent)));
    setSubmitError(null);
    setStep(3);
  }

  function activateField(field: Step2Field) {
    switch (field.kind) {
      case "existing":
        cycleExisting(1);
        break;
      case "launch":
        toggleLaunch();
        break;
      case "var":
        if (field.varDef.type === "boolean") toggleBoolean(field);
        else if (field.varDef.type === "select") cycleSelect(field, 1);
        break;
      case "create":
        createProjectNow();
        break;
      default:
        break;
    }
  }

  function handleFieldClick(index: number) {
    const field = fields[index];
    if (!field) return;
    if (index !== focusIndex) {
      setFocusKey(field.key);
      return;
    }
    if (!isTextInputField(field)) activateField(field);
  }

  function moveAction(delta: number, wrap = false) {
    if (actions.length === 0) return;
    let next = safeActionIndex + delta;
    next = wrap
      ? (next + actions.length) % actions.length
      : clamp(next, 0, actions.length - 1);
    setActionIndex(next);
  }

  function startOver() {
    // Keep the library cursor on the blueprint just used so repeating work stays close by.
    const lastId = draft?.blueprintId ?? project?.blueprintId;
    const lastIndex = lastId
      ? allBlueprints.findIndex((entry) => entry.id === lastId)
      : -1;
    setStep(1);
    setQuery("");
    setCursor(lastIndex >= 0 ? lastIndex : 0);
    setNotice(undefined);
    setSearchFocused(false);
    setDraft(null);
    setSubmitError(null);
    setFocusKey("name");
    setProject(null);
    setResumeInfo(undefined);
    setStatusNote(null);
    setActionIndex(0);
  }

  function activateAction(action: Step3Action) {
    if (!project) return;
    switch (action.id) {
      case "quit":
        quit(0);
        break;
      case "agent":
        if (availableAgent) {
          emit({ kind: "agent", dir: project.targetDir, agent: availableAgent, project });
        }
        break;
      case "editor":
        if (preferredEditor) {
          try {
            openInEditor(project.targetDir, preferredEditor);
            setStatusNote({ text: `Opened in ${preferredEditor.name}.`, tone: "teal" });
          } catch (error) {
            setStatusNote({ text: `Could not open ${preferredEditor.name}: ${errorMessage(error)}`, tone: "err" });
          }
        }
        break;
      case "commands":
        if (projectSetupCommands.length > 0) {
          emit({ kind: "commands", dir: project.targetDir, commands: projectSetupCommands, project });
        }
        break;
      case "install-tool":
        if (projectMissingTool) {
          emit({
            kind: "install-tool",
            toolId: projectMissingTool.id,
            toolName: projectMissingTool.name,
            project,
          });
        }
        break;
      case "pin-default":
        try {
          const next = pinnedDefaultId === project.blueprintId ? "" : project.blueprintId;
          setDefaultBlueprint(next);
          setPinnedDefaultId(next);
          setStatusNote({
            text: next ? `${project.blueprintName} pinned as your default blueprint.` : "Default blueprint cleared.",
            tone: "teal",
          });
        } catch (error) {
          setStatusNote({ text: `Could not update default: ${errorMessage(error)}`, tone: "err" });
        }
        break;
      case "folder":
        try {
          openFolder(project.targetDir);
          setStatusNote({ text: "Opened the project folder.", tone: "teal" });
        } catch (error) {
          setStatusNote({ text: `Could not open folder: ${errorMessage(error)}`, tone: "err" });
        }
        break;
      case "new":
        startOver();
        break;
    }
  }

  function handleActionClick(index: number) {
    const action = actions[index];
    if (!action) return;
    if (index !== safeActionIndex) {
      setActionIndex(index);
      return;
    }
    activateAction(action);
  }

  /* --------------------------------- keyboard --------------------------------- */

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    const name = key.name;
    const lower = name.length === 1 ? name.toLowerCase() : name;
    const ctrl = key.ctrl || key.meta;

    if (ctrl && lower === "c") {
      key.preventDefault();
      quit(130);
      return;
    }

    if (docsOpen) {
      if (name === "escape" || key.sequence === "?" || lower === "q") {
        key.preventDefault();
        setDocsOpen(false);
        return;
      }
      if (name === "left" || lower === "h") {
        key.preventDefault();
        setDocsIndex((prev) => (prev - 1 + DOCS.length) % DOCS.length);
        setDocsScroll(0);
        return;
      }
      if (name === "right" || lower === "l") {
        key.preventDefault();
        setDocsIndex((prev) => (prev + 1) % DOCS.length);
        setDocsScroll(0);
        return;
      }
      if (name === "down" || lower === "j") {
        key.preventDefault();
        setDocsScroll((prev) => prev + 2);
        return;
      }
      if (name === "up" || lower === "k") {
        key.preventDefault();
        setDocsScroll((prev) => Math.max(0, prev - 2));
        return;
      }
      if (name === "pagedown") {
        key.preventDefault();
        setDocsScroll((prev) => prev + 12);
        return;
      }
      if (name === "pageup") {
        key.preventDefault();
        setDocsScroll((prev) => Math.max(0, prev - 12));
        return;
      }
      return;
    }

    if (key.sequence === "?" && !searchFocused && !builderOpen && !folderPickerOpen && step !== 2) {
      key.preventDefault();
      setDocsOpen(true);
      return;
    }

    const intercept = (run: () => void) => {
      key.preventDefault();
      run();
    };

    if (!fits) {
      if (!ctrl && lower === "q") intercept(() => quit(0));
      return;
    }

    /* ---------------------------------- folder picker ---------------------------------- */
    if (folderPickerOpen) {
      if (pickerCreating) {
        if (name === "escape") return intercept(() => { setPickerCreating(false); setPickerNewName(""); setPickerError(null); });
        if (name === "return" || name === "enter") {
          return intercept(() => {
            const res = createSubfolder(pickerListing.resolved, pickerNewName);
            if (!res.ok) {
              setPickerError(res.error);
              return;
            }
            setPickerDir(res.path);
            setPickerCursor(0);
            setPickerCreating(false);
            setPickerNewName("");
            setPickerError(null);
          });
        }
        return;
      }
      if (name === "escape") return intercept(() => setFolderPickerOpen(false));
      if (name === "up" || lower === "k") return intercept(() => setPickerCursor((c) => Math.max(0, c - 1)));
      if (name === "down" || lower === "j") return intercept(() => setPickerCursor((c) => Math.min(Math.max(0, pickerListing.entries.length - 1), c + 1)));
      if (name === "backspace" || name === "left") {
        const parentEntry = pickerListing.entries.find((e) => e.kind === "parent");
        if (parentEntry) return intercept(() => { setPickerDir(parentEntry.path); setPickerCursor(0); setPickerError(null); });
        return;
      }
      if (lower === "s") return intercept(() => confirmPickedFolder(pickerListing.resolved));
      if (lower === "n") return intercept(() => { setPickerCreating(true); setPickerNewName(""); setPickerError(null); });
      if (lower === "d") {
        const drives = availableWindowsDrives();
        const curIdx = drives.findIndex((d) => pickerListing.resolved.toLowerCase().startsWith(d.toLowerCase()));
        const nextDrive = drives[(curIdx + 1) % drives.length]!;
        return intercept(() => { setPickerDir(nextDrive); setPickerCursor(0); setPickerError(null); });
      }
      if (name === "return" || name === "enter") {
        const entry = pickerListing.entries[pickerCursor];
        if (!entry) return;
        if (entry.kind === "select") return intercept(() => confirmPickedFolder(entry.path));
        return intercept(() => { setPickerDir(entry.path); setPickerCursor(0); setPickerError(null); });
      }
      return;
    }

    /* ---------------------------------- builder ---------------------------------- */
    if (builderOpen) {
      const count = builderFieldCount(builderTab);
      if (name === "escape") return intercept(() => setBuilderOpen(false));
      if (ctrl && lower === "s") return intercept(() => saveBuilderBlueprint());
      if (ctrl && ["1", "2", "3", "4"].includes(name)) {
        const target = BUILDER_TABS[Number(name) - 1]!;
        return intercept(() => { setBuilderTab(target.id); setBuilderFocus(0); setBuilderError(null); });
      }
      if (name === "tab") {
        return intercept(() => setBuilderFocus((prev) => (prev + (key.shift ? -1 : 1) + count) % count));
      }
      if (name === "up") return intercept(() => setBuilderFocus((prev) => Math.max(0, prev - 1)));
      if (name === "down") return intercept(() => setBuilderFocus((prev) => Math.min(count - 1, prev + 1)));
      if (ctrl && (name === "left" || name === "right")) {
        const dir = name === "left" ? -1 : 1;
        return intercept(() => {
          setBuilderDraft((d) => {
            if (builderTab === "structure") {
              const items: Array<{ kind: "folder" | "file"; index: number }> = [
                ...d.folders.map((_, index) => ({ kind: "folder" as const, index })),
                ...d.files.map((_, index) => ({ kind: "file" as const, index })),
              ];
              if (items.length === 0) return d;
              const curPos = Math.max(
                0,
                items.findIndex(
                  (it) =>
                    it.kind === d.structureKind &&
                    (it.kind === "folder" ? it.index === d.selectedFolder : it.index === d.selectedFile),
                ),
              );
              const next = items[(curPos + dir + items.length) % items.length]!;
              return next.kind === "folder"
                ? { ...d, structureKind: "folder", selectedFolder: next.index }
                : { ...d, structureKind: "file", selectedFile: next.index };
            }
            if (builderTab === "vars" && d.vars.length > 0) {
              return { ...d, selectedVar: (d.selectedVar + dir + d.vars.length) % d.vars.length };
            }
            if (builderTab === "commands" && d.commands.length > 0) {
              return { ...d, selectedCmd: (d.selectedCmd + dir + d.commands.length) % d.commands.length };
            }
            return d;
          });
        });
      }
      if (name === "return" || name === "enter") {
        if (builderTab === "basics" && builderFocus === 6) return intercept(() => saveBuilderBlueprint());
        if (builderTab === "structure") {
          if (builderFocus === 4) {
            return intercept(() =>
              setBuilderDraft((d) => ({
                ...d,
                folders: [...d.folders, { path: `src/folder-${d.folders.length + 1}`, summary: "", when: "" }],
                selectedFolder: d.folders.length,
                structureKind: "folder",
              })),
            );
          }
          if (builderFocus === 5) {
            return intercept(() =>
              setBuilderDraft((d) => ({
                ...d,
                files: [...d.files, { path: `src/file-${d.files.length + 1}.txt`, summary: "", when: "", content: "" }],
                selectedFile: d.files.length,
                structureKind: "file",
              })),
            );
          }
          if (builderFocus === 6) return intercept(() => saveBuilderBlueprint());
        }
        if (builderTab === "vars") {
          if (builderFocus === 2) {
            return intercept(() =>
              setBuilderDraft((d) => ({
                ...d,
                vars: d.vars.map((item, i) =>
                  i === d.selectedVar ? { ...item, type: item.type === "string" ? "boolean" : item.type === "boolean" ? "select" : "string" } : item,
                ),
              })),
            );
          }
          if (builderFocus === 5) {
            return intercept(() =>
              setBuilderDraft((d) => ({
                ...d,
                vars: d.vars.map((item, i) =>
                  i === d.selectedVar ? { ...item, required: !item.required } : item,
                ),
              })),
            );
          }
          if (builderFocus === 6) {
            return intercept(() =>
              setBuilderDraft((d) => ({
                ...d,
                vars: [...d.vars, { key: `option_${d.vars.length + 1}`, label: "New option", type: "string", defaultValue: "", description: "", required: false }],
                selectedVar: d.vars.length,
              })),
            );
          }
          if (builderFocus === 7) {
            return intercept(() =>
              setBuilderDraft((d) => {
                if (d.vars.length === 0) return d;
                const next = d.vars.filter((_, i) => i !== d.selectedVar);
                return { ...d, vars: next, selectedVar: Math.max(0, Math.min(d.selectedVar, next.length - 1)) };
              }),
            );
          }
        }
        if (builderTab === "commands") {
          if (builderFocus === 1) {
            return intercept(() =>
              setBuilderDraft((d) => ({
                ...d,
                commands: d.commands.map((c, i) => (i === d.selectedCmd ? { ...c, auto: !c.auto } : c)),
              })),
            );
          }
          if (builderFocus === 2) {
            return intercept(() =>
              setBuilderDraft((d) => ({
                ...d,
                commands: [...d.commands, { run: "", auto: true }],
                selectedCmd: d.commands.length,
              })),
            );
          }
          if (builderFocus === 3) return intercept(() => saveBuilderBlueprint());
        }
        return intercept(() => setBuilderFocus((prev) => Math.min(count - 1, prev + 1)));
      }
      return;
    }

    /* ---------------------------------- step 1 ---------------------------------- */
    if (step === 1) {
      if (searchFocused) {
        // Printable keys, backspace, arrows left/right... stay with the live <input>.
        if (name === "escape") return intercept(() => setSearchFocused(false));
        if (name === "tab") return intercept(() => setSearchFocused(false));
        if (name === "up") return intercept(() => moveCursor(-1));
        if (name === "down") return intercept(() => moveCursor(1));
        if (name === "return" || name === "enter") {
          if (selected) return intercept(() => enterBlueprint(selected));
          key.preventDefault();
          return;
        }
        return;
      }
      if (confirmDeleteId) {
        if (!ctrl && lower === "y") return intercept(() => performDelete(confirmDeleteId));
        return intercept(() => {
          setConfirmDeleteId(null);
          setNotice(undefined);
        });
      }
      if (!ctrl && lower === "q") return intercept(() => quit(0));
      if (name === "escape") {
        if (query) {
          return intercept(() => {
            setQuery("");
            setCursor(0);
          });
        }
        return;
      }
      if (name === "/") {
        return intercept(() => {
          setNotice(undefined);
          setSearchFocused(true);
        });
      }
      if (!ctrl && lower === "n") {
        return intercept(() => openBuilder());
      }
      if (!ctrl && lower === "e" && selected) {
        return intercept(() => openBuilder(selected));
      }
      if ((!ctrl && lower === "d") || name === "delete") {
        return intercept(() => requestDeleteSelected());
      }
      if (name === "up" || lower === "k") return intercept(() => moveCursor(-1));
      if (name === "down" || lower === "j") return intercept(() => moveCursor(1));
      if (name === "home") return intercept(() => setCursor(0));
      if (name === "end") return intercept(() => setCursor(Math.max(0, filtered.length - 1)));
      if (name === "pageup") return intercept(() => moveCursor(-visibleItems));
      if (name === "pagedown") return intercept(() => moveCursor(visibleItems));
      if (name === "tab") return intercept(() => setSearchFocused(true));
      if (name === "return" || name === "enter") {
        if (selected) return intercept(() => enterBlueprint(selected));
        return;
      }
      return;
    }

    /* ---------------------------------- step 2 ---------------------------------- */
    if (step === 2) {
      if (!draft || !activeBlueprint || !evaluation) return;
      const field = focusedField;
      if (name === "escape") return intercept(() => backToLibrary());
      if (name === "tab") return intercept(() => moveFocus(key.shift ? -1 : 1, true));
      if (name === "up") return intercept(() => moveFocus(-1));
      if (name === "down") return intercept(() => moveFocus(1));
      if (!field) return;

      // Text fields own every printable key, Space, Backspace, ←→ and Home/End; Enter moves on.
      if (ctrl && lower === "o" && field.kind === "location") {
        return intercept(() => openFolderPicker());
      }
      if (isTextInputField(field)) {
        if (name === "return" || name === "enter") return intercept(() => moveFocus(1));
        return;
      }

      // ⏎ moves to the next field (and creates on the final Create row); Space / ←→ change choices.
      if (name === "return" || name === "enter") {
        if (field.kind === "create") return intercept(() => activateField(field));
        return intercept(() => moveFocus(1));
      }
      if (name === "space") return intercept(() => activateField(field));
      if (name === "left" || name === "right") {
        const dir = name === "left" ? -1 : 1;
        if (cycleField(field, dir)) key.preventDefault();
        return;
      }
      return;
    }

    /* ---------------------------------- step 3 ---------------------------------- */
    if (step === 3) {
      if (!project) return;
      if (name === "escape" || (!ctrl && lower === "q")) return intercept(() => quit(0));
      if (name === "up" || lower === "k") return intercept(() => moveAction(-1, true));
      if (name === "down" || lower === "j") return intercept(() => moveAction(1, true));
      if (name === "tab") return intercept(() => moveAction(key.shift ? -1 : 1, true));
      if (name === "return" || name === "enter" || name === "space") {
        const action = actions[safeActionIndex];
        if (action) return intercept(() => activateAction(action));
        key.preventDefault();
        return;
      }
      return;
    }
  });

  /* ---------------------------------- render ---------------------------------- */

  if (!fits) {
    return (
      <box
        style={{
          width: "100%",
          height: "100%",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: T.bg,
        }}
      >
        <text wrapMode="none" fg={T.gold}>
          <b>Terminal is too small for Memar Studio</b>
        </text>
        <text wrapMode="none" fg={T.dim}>
          {`Current size ${width}×${height} — need at least ${MIN_WIDTH}×${MIN_HEIGHT}.`}
        </text>
        <text wrapMode="none" fg={T.faint}>
          Resize the window, or press q to quit.
        </text>
      </box>
    );
  }

  const hints: Array<[string, string]> = folderPickerOpen
    ? [
        ["↑↓", "navigate"],
        ["⏎", "open/select"],
        ["s", "use current"],
        ["n", "new folder"],
        ["d", "drive"],
        ["esc", "cancel"],
      ]
    : builderOpen
      ? [
          ["ctrl+1..4", "tab"],
          ["↑↓", "field"],
          ["ctrl+←→", "item"],
          ["ctrl+s", "save"],
          ["esc", "cancel"],
        ]
      : step === 1
        ? searchFocused
          ? [
              ["type", "search"],
              ["↑↓", "move"],
              ["⏎", "shape project"],
              ["esc", "close search"],
            ]
          : [
              ["/", "search"],
              ["n", "new"],
              ["e", "edit"],
              ["d", "delete"],
              ["?", "docs"],
              ["↑↓", "browse"],
              ["⏎", "create"],
              ["q", "quit"],
            ]
        : step === 2
          ? [
              ["tab", "field"],
              ["ctrl+o", "browse folder"],
              ["↑↓", "move"],
              ["←→/␣", "change"],
              ["⏎", "next / create"],
              ["esc", "back"],
            ]
          : [
              ["↑↓", "action"],
              ["⏎", "run"],
              ["q", "quit"],
            ];

  return (
    <box style={{ width: "100%", height: "100%", flexDirection: "column", backgroundColor: T.bg }}>
      <TopBar step={step} />
      {docsOpen ? (
        <DocsView
          docIndex={docsIndex}
          scroll={docsScroll}
          leftWidth={leftWidth}
          rightWidth={rightWidth}
          mainHeight={mainHeight}
          onSelectDoc={(i) => { setDocsIndex(i); setDocsScroll(0); }}
        />
      ) : folderPickerOpen ? (
        <FolderPickerView
          currentDir={pickerListing.resolved}
          entries={pickerListing.entries}
          cursor={pickerCursor}
          creatingFolder={pickerCreating}
          newFolderName={pickerNewName}
          error={pickerError ?? pickerListing.error}
          width={width}
          mainHeight={mainHeight}
          onRowClick={(index) => {
            const entry = pickerListing.entries[index];
            if (!entry) return;
            if (entry.kind === "select") confirmPickedFolder(entry.path);
            else { setPickerDir(entry.path); setPickerCursor(0); setPickerError(null); }
          }}
          onNewFolderInput={setPickerNewName}
        />
      ) : builderOpen ? (
        <BuilderView
          draft={builderDraft}
          tab={builderTab}
          focusIndex={builderFocus}
          error={builderError}
          previewYaml={builderYaml}
          leftWidth={leftWidth}
          rightWidth={rightWidth}
          mainHeight={mainHeight}
          onTabChange={(nextTab) => { setBuilderTab(nextTab); setBuilderFocus(0); setBuilderError(null); }}
          onFieldFocus={setBuilderFocus}
          onUpdateDraft={(updater) => { setBuilderError(null); setBuilderDraft(updater); }}
          onSave={saveBuilderBlueprint}
        />
      ) : step === 1 ? (
        <ChooseView
          blueprints={filtered}
          selected={selected}
          total={allBlueprints.length}
          query={query}
          searchFocused={searchFocused}
          notice={notice}
          cursor={safeCursor}
          listTop={listTop}
          visibleItems={visibleItems}
          leftWidth={leftWidth}
          rightWidth={rightWidth}
          mainHeight={mainHeight}
          author={config.author}
          now={now}
          onSearchInput={(value) => {
            setQuery(value);
            setCursor(0);
            setNotice(undefined);
          }}
          onSearchFocus={() => {
            setNotice(undefined);
            setSearchFocused(true);
          }}
          onRowClick={(index) => {
            setSearchFocused(false);
            setCursor(clamp(index, 0, Math.max(0, filtered.length - 1)));
          }}
          onWheel={(direction) => {
            setSearchFocused(false);
            moveCursor(direction);
          }}
          onNewBlueprint={() => openBuilder()}
        />
      ) : step === 2 && draft && activeBlueprint && evaluation ? (
        <ShapeView
          blueprint={activeBlueprint}
          draft={draft}
          evaluation={evaluation}
          fields={fields}
          focus={focusIndex}
          help={help}
          availableAgent={availableAgent}
          agentPreference={config.agent}
          submitError={submitError}
          leftWidth={leftWidth}
          rightWidth={rightWidth}
          mainHeight={mainHeight}
          onNameInput={(value) => updateDraft({ name: value })}
          onLocationInput={(value) => updateDraft({ parentDir: value })}
          onVarInput={(key, value) => changeVar(key, value)}
          onFieldClick={handleFieldClick}
        />
      ) : step === 3 && project ? (
        <DoneView
          project={project}
          agent={availableAgent}
          resume={resumeInfo}
          actions={actions}
          actionFocus={safeActionIndex}
          note={statusNote?.text ?? null}
          noteTone={statusNote?.tone ?? "teal"}
          leftWidth={leftWidth}
          rightWidth={rightWidth}
          mainHeight={mainHeight}
          onActionClick={handleActionClick}
        />
      ) : null}
      <Footer hints={hints} />
    </box>
  );
}

export default MemarTui;
