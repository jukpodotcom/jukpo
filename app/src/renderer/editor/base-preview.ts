// Live Obsidian Base view (Table, Board, Cards, or List) with full & inline-compact modes, Filter/Sort/Group/Properties
// popovers, active filter chips, unsaved view-changes bar (Save to view / Save as new / Reset), + New View,
// Board column + Add, drag-and-drop, column sorting, and two-way cell editing.
import type { BaseViewType } from "@jukpo/core/bases";
import type { PropertyType, PropertyValue } from "@jukpo/core/note-doc";
import type {
  BaseCardOptions,
  BaseCellValue,
  BaseColumnSpec,
  BaseQueryResponse,
  BaseResultGroup,
  BaseResultRow,
} from "../../bridge";
import { publicImageUrl } from "../../external-image-url";
import { openModeForEvent, type OpenMode } from "../tabs";
import { attachTooltip } from "../tooltip-dom";
import {
  appendViewToYaml,
  applyDraftFilters,
  applyViewDraftToYaml,
  cellToText,
  computeSummaryLabel,
  createEmptyDraft,
  deleteFormulaFromYaml,
  deleteViewFromYaml,
  isDraftDirty,
  renameViewInYaml,
  rowsToCsv,
  setFormulaInYaml,
  type BaseFilterOp,
  type BaseSortOverride,
  type BaseViewDraft,
} from "./base-yaml-ops";

export type BaseDraftSnapshot = {
  readonly dirty: boolean;
  readonly previewYaml: string;
};

export type BasePreviewOptions = {
  /** Evaluates the `.base` YAML `source` against the active Space, optionally for a named view. */
  query: (source: string, viewName?: string) => Promise<BaseQueryResponse>;
  /** Opens a matched or linked Page in the current pane or a new tab. */
  open: (noteId: string, mode: OpenMode) => void;
  /** Returns whether the active Account may edit Pages in this Space. */
  canEdit: () => boolean;
  /** Writes a property edit back to a target Page's Y.Map("properties") through notes.saveUpdate. */
  editProperty: (noteId: string, key: string, value: PropertyValue | null) => Promise<void>;
  /** Subscribes to Space/Page changes that should re-run the Base; returns an unsubscribe callback. */
  watchChanges: (refresh: () => void) => () => void;
  /** When false, hides the YAML toggle button (e.g. for Readers). */
  showSourceToggle?: boolean;
  /** Optional external handler for the YAML toggle button (used by standalone BaseEditor). */
  onToggleSource?: (editing: boolean) => void;
  /** Initial state of the YAML source panel (defaults to visible for inline blocks, hidden for standalone Bases). */
  initialSourceHidden?: boolean;
  /** Persists updated `.base` YAML when the user saves view changes or adds a new view. */
  onSaveYaml?: (nextYaml: string) => void;
  /** Creates a new Page in the active Space, optionally seeded with initial properties (e.g. Board column). */
  onCreatePage?: (initialProperties?: Readonly<Record<string, PropertyValue>>) => Promise<void>;
  /** Notifies the host (e.g. BaseEditor's slide-over YAML drawer) when draft dirty state or preview YAML changes. */
  onDraftChange?: (snapshot: BaseDraftSnapshot) => void;
  /** When set (e.g. 4 for inline Markdown embeds), caps initial rows with a Show all / Collapse toggle. */
  rowLimit?: number;
  /** Optional initial view name (e.g. from `![[MyBase#Active Board]]` transclusion). */
  initialViewName?: string;
};

export type BasePreview = {
  readonly element: HTMLElement;
  show(source: string): void;
  refresh(): void;
  setSourceOpen(open: boolean): void;
  destroy(): void;
};

type SuccessResponse = Extract<BaseQueryResponse, { ok: true }>;
type PopoverKind = "filter" | "sort" | "group" | "props" | "summary";
type PropertyChoice = { readonly id: string; readonly label: string };

const summaryChoices: readonly { readonly id: string; readonly label: string }[] = [
  { id: "", label: "None" },
  { id: "Filled", label: "Filled" },
  { id: "Empty", label: "Empty" },
  { id: "Unique", label: "Unique" },
  { id: "Sum", label: "Sum" },
  { id: "Average", label: "Average" },
  { id: "Min", label: "Min" },
  { id: "Max", label: "Max" },
  { id: "Range", label: "Range" },
  { id: "Checked", label: "Checked" },
  { id: "Unchecked", label: "Unchecked" },
  { id: "Earliest", label: "Earliest" },
  { id: "Latest", label: "Latest" },
];

const settleMs = 200;
const layoutOptions: readonly { readonly id: BaseViewType; readonly label: string }[] = [
  { id: "table", label: "Table" },
  { id: "board", label: "Board" },
  { id: "cards", label: "Cards" },
  { id: "list", label: "List" },
];

/** Creates a live Base preview panel mounted below a ```base code block or inside BaseEditor. */
export function basePreview(options: BasePreviewOptions): BasePreview {
  const rowLimit = options.rowLimit;
  const element = document.createElement("section");
  element.className = "base-preview base-preview-compact";
  element.contentEditable = "false";
  element.dataset.state = "empty";
  element.setAttribute("aria-label", "Base view");

  // Single-row header: YAML toggle + multi-view tabs on left, compact icon controls on right.
  const toolbar = document.createElement("div");
  toolbar.className = "base-inline-header";

  const leftGroup = document.createElement("div");
  leftGroup.className = "base-toolbar-group";
  const tabs = document.createElement("div");
  tabs.className = "base-inline-tabs";
  tabs.setAttribute("role", "tablist");
  tabs.hidden = true;

  const rightGroup = document.createElement("div");
  rightGroup.className = "base-toolbar-group";

  // Ephemeral Quick Search (icon button that expands into a dashed input).
  const filterWrap = document.createElement("div");
  filterWrap.className = "base-filter-wrap";
  const filterIcon = createSvgIcon("search", "base-filter-icon");
  const filterInput = document.createElement("input");
  filterInput.type = "text";
  filterInput.className = "base-filter-input";
  filterInput.placeholder = "Search…";
  filterInput.setAttribute("aria-label", "Filter base rows");

  const filterSuffix = document.createElement("span");
  filterSuffix.className = "base-filter-suffix";
  const tempBadge = document.createElement("span");
  tempBadge.className = "base-temp-badge";
  tempBadge.textContent = "Temp";
  tempBadge.hidden = true;
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "base-filter-clear";
  clearBtn.setAttribute("aria-label", "Clear filter");
  clearBtn.textContent = "×";
  filterSuffix.append(tempBadge, clearBtn);
  filterWrap.append(filterIcon, filterInput, filterSuffix);

  const openSearchBtn = document.createElement("button");
  openSearchBtn.type = "button";
  openSearchBtn.className = "base-ctrl-btn base-ctrl-icon";
  openSearchBtn.setAttribute("aria-label", "Quick search");
  openSearchBtn.append(createSvgIcon("search"));
  attachTooltip(openSearchBtn, { label: "Quick search", keys: "/" });

  const switcher = document.createElement("div");
  switcher.className = "base-layout-switcher";
  switcher.setAttribute("role", "radiogroup");
  switcher.setAttribute("aria-label", "Display layout");

  // Config popover icon buttons (Filter, Sort, Group, Properties).
  const filterBtn = createToolbarButton("filter", "Filter", true);
  const sortBtn = createToolbarButton("sort", "Sort", true);
  const groupBtn = createToolbarButton("group", "Group", true);
  const propsBtn = createToolbarButton("props", "Properties", true);

  let sourceHidden = options.initialSourceHidden ?? false;
  const sourceToggle = document.createElement("button");
  sourceToggle.type = "button";
  sourceToggle.className = "base-source-toggle";
  sourceToggle.textContent = "YAML";
  sourceToggle.setAttribute("aria-pressed", String(!sourceHidden));
  attachTooltip(sourceToggle, () => (sourceHidden ? "Open YAML" : "Close YAML"));
  if (options.showSourceToggle === false) sourceToggle.hidden = true;

  leftGroup.append(sourceToggle, tabs);
  rightGroup.append(switcher, openSearchBtn, filterWrap, filterBtn, sortBtn, groupBtn, propsBtn);
  toolbar.append(leftGroup, rightGroup);

  // Unsaved view modifications bar (Save to view / Save as new / Reset view).
  const unsavedBar = document.createElement("div");
  unsavedBar.className = "base-unsaved-bar";
  unsavedBar.hidden = true;

  const unsavedLabel = document.createElement("span");
  unsavedLabel.className = "base-unsaved-label";
  const unsavedDot = document.createElement("span");
  unsavedDot.className = "base-amber-dot";
  const unsavedText = document.createElement("span");
  unsavedLabel.append(unsavedDot, unsavedText);

  const unsavedActions = document.createElement("div");
  unsavedActions.className = "base-unsaved-actions";
  const saveViewBtn = document.createElement("button");
  saveViewBtn.type = "button";
  saveViewBtn.className = "base-unsaved-save";
  saveViewBtn.textContent = "Save to view";
  const saveAsNewBtn = document.createElement("button");
  saveAsNewBtn.type = "button";
  saveAsNewBtn.className = "base-unsaved-secondary";
  saveAsNewBtn.textContent = "Save as new";
  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "base-unsaved-reset";
  resetBtn.textContent = "Reset view";
  unsavedActions.append(saveViewBtn, saveAsNewBtn, resetBtn);
  unsavedBar.append(unsavedLabel, unsavedActions);

  // Active filter chips bar.
  const filterChipsBar = document.createElement("div");
  filterChipsBar.className = "base-filter-chips";
  filterChipsBar.hidden = true;

  const body = document.createElement("div");
  body.className = "base-body";
  body.hidden = true;

  const status = document.createElement("p");
  status.className = "base-status";

  // Card footer ("Showing 4 of N pages" / "N pages", "Show all N pages", "+ New page").
  const inlineFooter = document.createElement("div");
  inlineFooter.className = "base-inline-footer";
  inlineFooter.hidden = true;

  element.append(toolbar, unsavedBar, filterChipsBar, body, status, inlineFooter);

  // Floating popover & prompt modal (mounted lazily to document.body, removed on destroy).
  const popoverEl = document.createElement("div");
  popoverEl.className = "base-popover";
  popoverEl.hidden = true;
  popoverEl.addEventListener("click", (event) => event.stopPropagation());
  document.body.append(popoverEl);

  let promptBackdrop: HTMLElement | undefined;

  let currentSource = "";
  let selectedViewName: string | undefined = options.initialViewName;
  let draft: BaseViewDraft = createEmptyDraft();
  let filterText = "";
  let inlineSearchOpen = false;
  let inlineCollapsed = true;
  let activePopover: { kind: PopoverKind; anchor: HTMLElement; summaryColId?: string } | undefined;
  let lastResponse: SuccessResponse | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  let destroyed = false;
  let draggingNoteId: string | undefined;

  if (sourceHidden) element.dataset.sourceHidden = "true";

  const updateSearchChrome = (): void => {
    const hasQuery = filterText !== "";
    const showInput = inlineSearchOpen || hasQuery;
    filterWrap.hidden = !showInput;
    openSearchBtn.hidden = showInput;
    tempBadge.hidden = !hasQuery;
    clearBtn.hidden = false;
  };
  updateSearchChrome();

  const closePopover = (): void => {
    activePopover = undefined;
    popoverEl.hidden = true;
    popoverEl.replaceChildren();
  };

  const closePrompt = (): void => {
    promptBackdrop?.remove();
    promptBackdrop = undefined;
  };

  const openNamePrompt = (title: string, defaultValue: string, onConfirm: (name: string) => void): void => {
    closePrompt();
    const backdrop = document.createElement("div");
    backdrop.className = "base-prompt-backdrop";
    const card = document.createElement("div");
    card.className = "base-prompt-card";
    const heading = document.createElement("div");
    heading.className = "base-prompt-title";
    heading.textContent = title;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "base-field-input";
    input.value = defaultValue;
    const actions = document.createElement("div");
    actions.className = "base-prompt-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "base-unsaved-reset";
    cancelBtn.textContent = "Cancel";
    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "base-new-page-btn";
    okBtn.textContent = "Confirm";
    actions.append(cancelBtn, okBtn);
    card.append(heading, input, actions);
    backdrop.append(card);

    const submit = (): void => {
      const name = input.value.trim();
      closePrompt();
      if (name !== "") onConfirm(name);
    };
    cancelBtn.addEventListener("click", closePrompt);
    okBtn.addEventListener("click", submit);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) closePrompt();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closePrompt();
      }
    });
    document.body.append(backdrop);
    promptBackdrop = backdrop;
    input.focus();
    input.select();
  };

  const openFormulaModal = (
    initialName: string,
    initialExpr: string,
    onConfirm: (name: string, expr: string) => void,
  ): void => {
    closePrompt();
    const backdrop = document.createElement("div");
    backdrop.className = "base-prompt-backdrop";
    const card = document.createElement("div");
    card.className = "base-prompt-card";
    const heading = document.createElement("div");
    heading.className = "base-prompt-title";
    heading.textContent = initialName === "" ? "Add formula" : `Edit formula: ${initialName}`;

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "base-field-input";
    nameInput.placeholder = "Formula name (e.g. days_open)";
    nameInput.value = initialName;
    nameInput.setAttribute("aria-label", "Formula name");

    const exprInput = document.createElement("input");
    exprInput.type = "text";
    exprInput.className = "base-field-input base-formula-expr-input";
    exprInput.placeholder = 'Expression (e.g. if(status == "Done", "✓", "○"))';
    exprInput.value = initialExpr;
    exprInput.setAttribute("aria-label", "Formula expression");

    const actions = document.createElement("div");
    actions.className = "base-prompt-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "base-unsaved-reset";
    cancelBtn.textContent = "Cancel";
    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "base-new-page-btn";
    okBtn.textContent = "Save formula";
    actions.append(cancelBtn, okBtn);
    card.append(heading, nameInput, exprInput, actions);
    backdrop.append(card);

    const submit = (): void => {
      const name = nameInput.value.trim();
      const expr = exprInput.value.trim();
      if (name === "" || expr === "") return;
      closePrompt();
      onConfirm(name, expr);
    };
    cancelBtn.addEventListener("click", closePrompt);
    okBtn.addEventListener("click", submit);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) closePrompt();
    });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closePrompt();
      }
    };
    nameInput.addEventListener("keydown", onKey);
    exprInput.addEventListener("keydown", onKey);
    document.body.append(backdrop);
    promptBackdrop = backdrop;
    (initialName === "" ? nameInput : exprInput).focus();
  };

  const notifyDraftChange = (response: SuccessResponse | undefined): void => {
    if (options.onDraftChange === undefined) return;
    if (response === undefined) {
      options.onDraftChange({ dirty: false, previewYaml: currentSource });
      return;
    }
    const dirty = isDraftDirty(draft, response.activeView.type, response.groupByProperty ?? null);
    const previewYaml = dirty ? applyViewDraftToYaml(currentSource, response.activeView.name, draft) : currentSource;
    options.onDraftChange({ dirty, previewYaml });
  };

  const onDocumentClick = (): void => {
    if (activePopover !== undefined) closePopover();
  };
  const onDocumentKeydown = (event: KeyboardEvent): void => {
    if (destroyed) return;
    const active = document.activeElement;
    const isTyping =
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      (active instanceof HTMLElement && active.isContentEditable);

    if (event.key === "/" && !isTyping && element.offsetParent !== null) {
      event.preventDefault();
      if (!inlineSearchOpen) {
        inlineSearchOpen = true;
        updateSearchChrome();
      }
      filterInput.focus();
      return;
    }

    if (event.key === "Escape") {
      if (promptBackdrop !== undefined) {
        closePrompt();
      } else if (activePopover !== undefined) {
        closePopover();
      } else if (filterText !== "" && active === filterInput) {
        filterText = "";
        filterInput.value = "";
        inlineSearchOpen = false;
        updateSearchChrome();
        if (lastResponse !== undefined) renderResult(lastResponse);
      }
    }
  };
  document.addEventListener("click", onDocumentClick);
  document.addEventListener("keydown", onDocumentKeydown);

  sourceToggle.addEventListener("mousedown", (event) => event.preventDefault());
  sourceToggle.addEventListener("click", () => {
    sourceHidden = !sourceHidden;
    element.dataset.sourceHidden = sourceHidden ? "true" : "false";
    sourceToggle.setAttribute("aria-pressed", String(!sourceHidden));
    options.onToggleSource?.(!sourceHidden);
  });

  openSearchBtn.addEventListener("mousedown", (event) => event.preventDefault());
  openSearchBtn.addEventListener("click", () => {
    inlineSearchOpen = true;
    updateSearchChrome();
    filterInput.focus();
  });

  filterInput.addEventListener("input", () => {
    filterText = filterInput.value;
    updateSearchChrome();
    if (lastResponse !== undefined) renderResult(lastResponse);
  });

  clearBtn.addEventListener("mousedown", (event) => event.preventDefault());
  clearBtn.addEventListener("click", () => {
    filterText = "";
    filterInput.value = "";
    inlineSearchOpen = false;
    updateSearchChrome();
    if (lastResponse !== undefined) renderResult(lastResponse);
  });

  resetBtn.addEventListener("mousedown", (event) => event.preventDefault());
  resetBtn.addEventListener("click", () => {
    draft = createEmptyDraft();
    closePopover();
    if (lastResponse !== undefined) renderResult(lastResponse);
  });

  saveViewBtn.addEventListener("mousedown", (event) => event.preventDefault());
  saveViewBtn.addEventListener("click", () => {
    if (lastResponse === undefined || options.onSaveYaml === undefined) return;
    const nextYaml = applyViewDraftToYaml(currentSource, lastResponse.activeView.name, draft);
    draft = createEmptyDraft();
    currentSource = nextYaml;
    closePopover();
    options.onSaveYaml(nextYaml);
    void run();
  });

  saveAsNewBtn.addEventListener("mousedown", (event) => event.preventDefault());
  saveAsNewBtn.addEventListener("click", () => {
    if (lastResponse === undefined || options.onSaveYaml === undefined) return;
    const currentView = lastResponse.activeView;
    openNamePrompt("Save as new view", `${currentView.name} (Copy)`, (newName) => {
      if (options.onSaveYaml === undefined) return;
      const nextYaml = appendViewToYaml(currentSource, newName, draft, currentView.type);
      draft = createEmptyDraft();
      selectedViewName = newName;
      currentSource = nextYaml;
      closePopover();
      options.onSaveYaml(nextYaml);
      void run();
    });
  });

  const bindPopoverTrigger = (btn: HTMLButtonElement, kind: PopoverKind): void => {
    btn.addEventListener("mousedown", (event) => event.preventDefault());
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      if (activePopover?.kind === kind) {
        closePopover();
        return;
      }
      if (lastResponse === undefined) return;
      activePopover = { kind, anchor: btn };
      renderPopover(lastResponse);
    });
  };
  bindPopoverTrigger(filterBtn, "filter");
  bindPopoverTrigger(sortBtn, "sort");
  bindPopoverTrigger(groupBtn, "group");
  bindPopoverTrigger(propsBtn, "props");

  const renderStatus = (message: string, state: "empty" | "loading" | "error"): void => {
    lastResponse = undefined;
    closePopover();
    body.replaceChildren();
    body.hidden = true;
    tabs.replaceChildren();
    switcher.replaceChildren();
    toolbar.hidden = true;
    unsavedBar.hidden = true;
    filterChipsBar.hidden = true;
    inlineFooter.hidden = true;
    status.textContent = message;
    status.hidden = false;
    element.dataset.state = state;
    notifyDraftChange(undefined);
  };

  const openPageButton = (noteId: string, label: string, className: string, withIcon = false): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    if (withIcon) button.append(createSvgIcon("doc", "base-page-icon"));
    const span = document.createElement("span");
    span.textContent = label || "Untitled";
    button.append(span);
    const open = (event: MouseEvent) => {
      event.preventDefault();
      options.open(noteId, openModeForEvent(event));
    };
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", open);
    button.addEventListener("auxclick", (event) => {
      if (event.button === 1) open(event);
    });
    return button;
  };

  const commitEdit = (noteId: string, key: string, value: PropertyValue | null): void => {
    void options.editProperty(noteId, key, value).then(
      () => scheduleRun(20),
      () => scheduleRun(20),
    );
  };

  const createCheckbox = (
    row: BaseResultRow,
    col: BaseColumnSpec,
    checked: boolean,
    editableKey: string | null,
  ): HTMLInputElement => {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "base-checkbox";
    input.checked = checked;
    const enabled = editableKey !== null && options.canEdit();
    input.disabled = !enabled;
    input.setAttribute("aria-label", `${col.label} for ${row.name}`);
    if (enabled && editableKey !== null) {
      input.addEventListener("change", () => {
        commitEdit(row.noteId, editableKey, { type: "checkbox", value: input.checked });
      });
    }
    return input;
  };

  const buildCellContent = (row: BaseResultRow, col: BaseColumnSpec): Node => {
    const cell: BaseCellValue = row.cells[col.id] ?? { kind: "empty" };
    if (col.id === "file.name") {
      return openPageButton(row.noteId, row.name, "base-page-link", true);
    }

    const editableKey = col.editableKey;
    const canEditCell = editableKey !== null && options.canEdit();

    if (cell.kind === "error") {
      const span = document.createElement("span");
      span.className = "base-cell-error";
      span.textContent = cell.message;
      return span;
    }

    if (cell.kind === "boolean") {
      return createCheckbox(row, col, cell.value, editableKey);
    }

    if (cell.kind === "link") {
      if (cell.noteId !== null) return openPageButton(cell.noteId, cell.label, "base-page-link", false);
      const span = document.createElement("span");
      span.textContent = cell.label;
      return span;
    }

    if (cell.kind === "list") {
      const wrap = document.createElement("span");
      wrap.className = "base-pills";
      for (const item of cell.items) {
        const pill = document.createElement("span");
        pill.className = "base-pill";
        pill.textContent = item;
        wrap.append(pill);
      }
      return wrap;
    }

    const displayText = cellToText(cell);
    const propType: PropertyType =
      (editableKey !== null ? row.propertyTypes[editableKey] : undefined) ??
      (cell.kind === "number" ? "number" : cell.kind === "date" ? "date" : "text");

    if (canEditCell && propType === "checkbox") {
      return createCheckbox(row, col, false, editableKey);
    }

    const toneClass = cell.kind === "string" ? semanticPillClass(displayText) : undefined;

    if (!canEditCell || propType === "list" || propType === "tags" || propType === "page") {
      if (toneClass !== undefined) {
        return createSemanticPill(displayText, toneClass);
      }
      const span = document.createElement("span");
      span.className =
        displayText === "" ? "base-cell-empty" : cell.kind === "date" ? "base-mono-date" : "base-cell-text";
      span.textContent = displayText === "" ? "—" : displayText;
      return span;
    }

    const button = document.createElement("button");
    button.type = "button";
    if (toneClass !== undefined) {
      button.className = `base-status-pill ${toneClass}`;
      const dot = document.createElement("span");
      dot.className = "base-pill-dot";
      button.append(dot, document.createTextNode(displayText));
    } else {
      button.className =
        displayText === ""
          ? "base-cell-edit empty"
          : cell.kind === "date"
            ? "base-cell-edit base-mono-date"
            : "base-cell-edit";
      button.textContent = displayText === "" ? "—" : displayText;
    }
    button.setAttribute("aria-label", `Edit ${col.label} for ${row.name}`);

    button.addEventListener("click", () => {
      const input = document.createElement("input");
      input.className = "base-cell-input";
      input.type = propType === "number" ? "number" : propType === "date" ? "date" : "text";
      input.value = cell.kind === "date" ? cell.iso : displayText;
      input.setAttribute("aria-label", `${col.label} for ${row.name}`);
      const parent = button.parentNode;
      if (parent === null) return;
      parent.replaceChild(input, button);
      input.focus();
      input.select();

      let finished = false;
      const commit = () => {
        if (finished) return;
        finished = true;
        const raw = input.value.trim();
        const next = parseEditedValue(raw, propType);
        if (next === "invalid") {
          parent.replaceChild(button, input);
          return;
        }
        button.textContent = raw === "" ? "—" : raw;
        button.className = raw === "" ? "base-cell-edit empty" : "base-cell-edit";
        parent.replaceChild(button, input);
        commitEdit(row.noteId, editableKey, next);
      };
      const cancel = () => {
        if (finished) return;
        finished = true;
        parent.replaceChild(button, input);
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      });
      input.addEventListener("blur", commit);
    });

    return button;
  };

  const renderTable = (columns: readonly BaseColumnSpec[], rows: readonly BaseResultRow[]): HTMLElement => {
    const wrap = document.createElement("div");
    wrap.className = "base-table-wrap";
    const table = document.createElement("table");
    const rowHeight = lastResponse?.tableOptions?.rowHeight;
    table.className = rowHeight !== undefined ? `base-table base-row-${rowHeight}` : "base-table";
    const savedColSizes = lastResponse?.tableOptions?.columnSize ?? {};

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    const primarySort = draft.sort !== undefined && draft.sort !== null ? draft.sort[0] : undefined;
    for (const col of columns) {
      const th = document.createElement("th");
      th.scope = "col";
      const colWidth = draft.columnSize?.[col.id] ?? savedColSizes[col.id];
      if (colWidth !== undefined) {
        th.style.width = `${colWidth}px`;
        th.style.minWidth = `${colWidth}px`;
      }
      const sortBtn = document.createElement("button");
      sortBtn.type = "button";
      sortBtn.className = "base-sort-btn";
      const activeSort = primarySort?.colId === col.id ? primarySort.direction : undefined;
      if (activeSort !== undefined) {
        th.setAttribute("aria-sort", activeSort === "asc" ? "ascending" : "descending");
        sortBtn.dataset.sort = activeSort;
      }
      const label = document.createElement("span");
      label.textContent = col.label;
      sortBtn.append(label);
      if (activeSort !== undefined) {
        const arrow = document.createElement("span");
        arrow.className = "base-sort-arrow";
        arrow.textContent = activeSort === "asc" ? "↑" : "↓";
        sortBtn.append(arrow);
      }
      sortBtn.addEventListener("mousedown", (event) => event.preventDefault());
      sortBtn.addEventListener("click", () => {
        if (primarySort === undefined || primarySort.colId !== col.id) {
          draft.sort = [{ colId: col.id, direction: "asc" }];
        } else if (primarySort.direction === "asc") {
          draft.sort = [{ colId: col.id, direction: "desc" }];
        } else {
          draft.sort = undefined;
        }
        if (lastResponse !== undefined) renderResult(lastResponse);
      });
      th.append(sortBtn);

      const resizeHandle = document.createElement("span");
      resizeHandle.className = "base-col-resize";
      resizeHandle.setAttribute("aria-hidden", "true");
      resizeHandle.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startWidth = th.getBoundingClientRect().width || colWidth || 140;
        let latestWidth = Math.round(startWidth);
        const onMove = (moveEvent: MouseEvent): void => {
          latestWidth = Math.max(60, Math.min(800, Math.round(startWidth + (moveEvent.clientX - startX))));
          th.style.width = `${latestWidth}px`;
          th.style.minWidth = `${latestWidth}px`;
        };
        const onUp = (): void => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          draft.columnSize = { ...(draft.columnSize ?? {}), [col.id]: latestWidth };
          if (lastResponse !== undefined) renderResult(lastResponse);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
      th.append(resizeHandle);
      headRow.append(th);
    }
    thead.append(headRow);

    const tbody = document.createElement("tbody");
    for (const row of rows) {
      const tr = document.createElement("tr");
      for (const col of columns) {
        const td = document.createElement("td");
        td.append(buildCellContent(row, col));
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);

    const savedSummaries = lastResponse?.summaries ?? {};
    const effectiveSummary = (colId: string): string | undefined => {
      if (draft.summaries !== undefined && Object.prototype.hasOwnProperty.call(draft.summaries, colId)) {
        return draft.summaries[colId] ?? undefined;
      }
      return savedSummaries[colId];
    };
    const hasAnySummary = columns.some((col) => effectiveSummary(col.id) !== undefined);
    const canConfigureSummary = options.onSaveYaml !== undefined && options.canEdit();

    if (hasAnySummary || canConfigureSummary) {
      const tfoot = document.createElement("tfoot");
      const footRow = document.createElement("tr");
      footRow.className = hasAnySummary ? "base-summary-row has-summary" : "base-summary-row";
      for (const col of columns) {
        const td = document.createElement("td");
        const activeKind = effectiveSummary(col.id);
        const colCells: BaseCellValue[] = rows.map((row) =>
          col.id === "file.name"
            ? ({ kind: "string", value: row.name } as const)
            : (row.cells[col.id] ?? { kind: "empty" }),
        );
        const text =
          activeKind !== undefined
            ? computeSummaryLabel(colCells, activeKind) || lastResponse?.customSummaryValues?.[col.id] || ""
            : "";
        if (canConfigureSummary) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = text !== "" ? "base-summary-btn active" : "base-summary-btn";
          btn.textContent = text !== "" ? text : "Calculate";
          btn.setAttribute("aria-label", `Summary for ${col.label}`);
          btn.addEventListener("mousedown", (event) => event.preventDefault());
          btn.addEventListener("click", (event) => {
            event.stopPropagation();
            if (activePopover?.kind === "summary" && activePopover.summaryColId === col.id) {
              closePopover();
              return;
            }
            if (lastResponse === undefined) return;
            activePopover = { kind: "summary", anchor: btn, summaryColId: col.id };
            renderPopover(lastResponse);
          });
          td.append(btn);
        } else if (text !== "") {
          const span = document.createElement("span");
          span.className = "base-summary-text";
          span.textContent = text;
          td.append(span);
        }
        footRow.append(td);
      }
      tfoot.append(footRow);
      table.append(tfoot);
    }

    wrap.append(table);

    return wrap;
  };

  const renderCard = (
    row: BaseResultRow,
    detailCols: readonly BaseColumnSpec[],
    draggable: boolean,
    cardOptions?: BaseCardOptions,
  ): HTMLElement => {
    const card = document.createElement("article");
    card.className = "base-card";
    if (draggable) {
      card.draggable = true;
      card.classList.add("draggable");
      card.addEventListener("dragstart", (event) => {
        draggingNoteId = row.noteId;
        event.dataTransfer?.setData("text/plain", row.noteId);
        card.classList.add("dragging");
      });
      card.addEventListener("dragend", () => {
        draggingNoteId = undefined;
        card.classList.remove("dragging");
      });
    }

    if (cardOptions?.image !== undefined) {
      const rawUrl = cellToText(row.cells[cardOptions.image] ?? { kind: "empty" });
      const parsed = publicImageUrl(rawUrl);
      if (parsed !== undefined) {
        const cover = document.createElement("div");
        cover.className = "base-card-cover";
        const img = document.createElement("img");
        img.src = parsed.href;
        img.alt = row.name;
        img.loading = "lazy";
        img.className = cardOptions.imageFit === "contain" ? "base-card-img contain" : "base-card-img";
        if (cardOptions.imageAspectRatio !== undefined) {
          img.style.aspectRatio = String(cardOptions.imageAspectRatio);
          img.style.height = "auto";
        }
        cover.append(img);
        card.append(cover);
      }
    }

    const title = document.createElement("div");
    title.className = "base-card-title";
    title.append(openPageButton(row.noteId, row.name, "base-page-link", true));
    card.append(title);

    if (detailCols.length > 0) {
      const dl = document.createElement("dl");
      dl.className = "base-card-fields";
      for (const col of detailCols) {
        const field = document.createElement("div");
        field.className = "base-card-field";
        const dt = document.createElement("dt");
        dt.textContent = col.label;
        const dd = document.createElement("dd");
        dd.append(buildCellContent(row, col));
        field.append(dt, dd);
        dl.append(field);
      }
      card.append(dl);
    }
    return card;
  };

  const renderCards = (
    columns: readonly BaseColumnSpec[],
    rows: readonly BaseResultRow[],
    cardOptions?: BaseCardOptions,
  ): HTMLElement => {
    const grid = document.createElement("div");
    grid.className = "base-cards";
    if (cardOptions?.cardSize !== undefined) {
      grid.style.setProperty("--base-card-min", `${cardOptions.cardSize}px`);
    }
    const detailCols = columns.filter((col) => col.id !== "file.name" && col.id !== cardOptions?.image);
    for (const row of rows) grid.append(renderCard(row, detailCols, false, cardOptions));
    return grid;
  };

  const renderBoard = (
    response: SuccessResponse,
    columns: readonly BaseColumnSpec[],
    rows: readonly BaseResultRow[],
    effectiveGroupBy: string | null,
  ): HTMLElement => {
    const board = document.createElement("div");
    board.className = "base-board";

    const { groups, editableGroupKey, groupColId } = buildBoardGroups(response, columns, rows, effectiveGroupBy);
    const detailCols = columns.filter((col) => col.id !== "file.name" && col.id !== groupColId);
    const canDrag = editableGroupKey !== null && options.canEdit();

    for (const group of groups) {
      const colEl = document.createElement("div");
      colEl.className = "base-board-col";

      const head = document.createElement("div");
      head.className = "base-board-col-head";
      const title = document.createElement("span");
      title.textContent = group.label === "" ? "Uncategorized" : group.label;
      const count = document.createElement("span");
      count.className = "base-group-count";
      count.textContent = String(group.rows.length);
      head.append(title, count);

      const cardsWrap = document.createElement("div");
      cardsWrap.className = "base-board-cards";
      for (const row of group.rows) {
        cardsWrap.append(renderCard(row, detailCols, canDrag));
      }

      if (canDrag && editableGroupKey !== null) {
        colEl.addEventListener("dragover", (event) => {
          if (draggingNoteId === undefined) return;
          event.preventDefault();
          colEl.classList.add("drop-target");
        });
        colEl.addEventListener("dragleave", () => {
          colEl.classList.remove("drop-target");
        });
        colEl.addEventListener("drop", (event) => {
          event.preventDefault();
          colEl.classList.remove("drop-target");
          const movedId = draggingNoteId ?? event.dataTransfer?.getData("text/plain");
          draggingNoteId = undefined;
          if (!movedId) return;
          const nextValue: PropertyValue | null = group.label === "" ? null : { type: "text", value: group.label };
          commitEdit(movedId, editableGroupKey, nextValue);
        });
      }

      colEl.append(head, cardsWrap);

      if (options.onCreatePage !== undefined && options.canEdit()) {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "base-board-add-btn";
        addBtn.textContent = "+ Add";
        addBtn.addEventListener("mousedown", (event) => event.preventDefault());
        addBtn.addEventListener("click", () => {
          const seed: Record<string, PropertyValue> | undefined =
            editableGroupKey !== null && group.label !== ""
              ? { [editableGroupKey]: { type: "text", value: group.label } }
              : undefined;
          void options.onCreatePage?.(seed).then(() => scheduleRun(20));
        });
        colEl.append(addBtn);
      }

      board.append(colEl);
    }
    return board;
  };

  const renderList = (columns: readonly BaseColumnSpec[], rows: readonly BaseResultRow[]): HTMLElement => {
    const wrap = document.createElement("div");
    wrap.className = "base-list-wrap";
    const ul = document.createElement("ul");
    ul.className = "base-list";
    const detailCols = columns.filter((col) => col.id !== "file.name");

    for (const row of rows) {
      const li = document.createElement("li");
      li.className = "base-list-item";
      li.append(openPageButton(row.noteId, row.name, "base-page-link", true));

      if (detailCols.length > 0) {
        const fields = document.createElement("span");
        fields.className = "base-list-fields";
        for (const col of detailCols) {
          const field = document.createElement("span");
          field.className = "base-list-field";
          field.append(buildCellContent(row, col));
          fields.append(field);
        }
        li.append(fields);
      }
      ul.append(li);
    }
    wrap.append(ul);
    return wrap;
  };

  const renderRowsForLayout = (
    layout: BaseViewType,
    response: SuccessResponse,
    columns: readonly BaseColumnSpec[],
    rows: readonly BaseResultRow[],
    effectiveGroupBy: string | null,
  ): HTMLElement => {
    if (layout === "board") return renderBoard(response, columns, rows, effectiveGroupBy);
    if (layout === "cards") return renderCards(columns, rows, response.cardOptions);
    if (layout === "list") return renderList(columns, rows);
    return renderTable(columns, rows);
  };

  const renderPopover = (response: SuccessResponse): void => {
    if (activePopover === undefined) return;
    const { kind, anchor } = activePopover;
    const choices = collectPropertyChoices(response);
    popoverEl.replaceChildren();
    popoverEl.hidden = false;

    if (kind === "filter") {
      popoverEl.style.width = "340px";
      const header = createPopoverTitle("Filter Rules (YAML)", draft.filters.length > 0 ? "Clear" : undefined, () => {
        draft.filters = [];
        renderResult(response);
        renderPopover(response);
      });
      popoverEl.append(header);

      if (draft.filters.length === 0) {
        const empty = document.createElement("p");
        empty.className = "base-popover-empty";
        empty.textContent = "No filter rules applied.";
        popoverEl.append(empty);
      } else {
        draft.filters.forEach((rule, index) => {
          const row = document.createElement("div");
          row.className = "base-rule-row";

          const propSel = document.createElement("select");
          propSel.className = "base-field-select";
          for (const choice of choices) {
            const opt = document.createElement("option");
            opt.value = choice.id;
            opt.textContent = choice.label;
            opt.selected = rule.property === choice.id;
            propSel.append(opt);
          }
          propSel.addEventListener("change", () => {
            const target = draft.filters[index];
            if (target === undefined) return;
            target.property = propSel.value;
            renderResult(response);
          });

          const opSel = document.createElement("select");
          opSel.className = "base-field-select";
          const ops: readonly { id: BaseFilterOp; label: string }[] = [
            { id: "is", label: "is" },
            { id: "is_not", label: "is not" },
            { id: "contains", label: "contains" },
          ];
          for (const op of ops) {
            const opt = document.createElement("option");
            opt.value = op.id;
            opt.textContent = op.label;
            opt.selected = rule.op === op.id;
            opSel.append(opt);
          }
          opSel.addEventListener("change", () => {
            const target = draft.filters[index];
            if (target === undefined) return;
            if (opSel.value === "is" || opSel.value === "is_not" || opSel.value === "contains") {
              target.op = opSel.value;
            }
            renderResult(response);
          });

          const valInput = document.createElement("input");
          valInput.type = "text";
          valInput.className = "base-field-input";
          valInput.placeholder = "Value…";
          valInput.value = rule.value;
          valInput.addEventListener("input", () => {
            const target = draft.filters[index];
            if (target === undefined) return;
            target.value = valInput.value;
            renderResult(response);
          });

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "base-rule-remove";
          delBtn.textContent = "×";
          delBtn.setAttribute("aria-label", "Remove filter rule");
          delBtn.addEventListener("click", () => {
            draft.filters.splice(index, 1);
            renderResult(response);
            renderPopover(response);
          });

          row.append(propSel, opSel, valInput, delBtn);
          popoverEl.append(row);
        });
      }

      if (draft.filters.length >= 2) {
        const combRow = document.createElement("div");
        combRow.className = "base-combinator-row";
        const combLabel = document.createElement("span");
        combLabel.textContent = "Match";
        const combSel = document.createElement("select");
        combSel.className = "base-field-select";
        combSel.setAttribute("aria-label", "Filter combinator");
        const andOpt = document.createElement("option");
        andOpt.value = "and";
        andOpt.textContent = "All rules (AND)";
        andOpt.selected = draft.filterCombinator === "and";
        const orOpt = document.createElement("option");
        orOpt.value = "or";
        orOpt.textContent = "Any rule (OR)";
        orOpt.selected = draft.filterCombinator === "or";
        combSel.append(andOpt, orOpt);
        combSel.addEventListener("change", () => {
          draft.filterCombinator = combSel.value === "or" ? "or" : "and";
          renderResult(response);
        });
        combRow.append(combLabel, combSel);
        popoverEl.append(combRow);
      }

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "base-popover-add";
      addBtn.textContent = "+ Add filter rule";
      addBtn.addEventListener("click", () => {
        const defaultProp = choices.find((c) => c.id !== "file.name")?.id ?? "file.name";
        draft.filters.push({ property: defaultProp, op: "contains", value: "" });
        renderResult(response);
        renderPopover(response);
      });
      popoverEl.append(addBtn);
    } else if (kind === "sort") {
      popoverEl.style.width = "280px";
      const rules = draft.sort ?? [];
      const header = createPopoverTitle("Sort Order", rules.length > 0 ? "Clear" : undefined, () => {
        draft.sort = null;
        renderResult(response);
        closePopover();
      });
      popoverEl.append(header);

      if (rules.length === 0) {
        const empty = document.createElement("p");
        empty.className = "base-popover-empty";
        empty.textContent = "No sort rules applied.";
        popoverEl.append(empty);
      } else {
        rules.forEach((rule, index) => {
          const row = document.createElement("div");
          row.className = "base-rule-row";

          const propSel = document.createElement("select");
          propSel.className = "base-field-select base-flex-1";
          for (const choice of choices) {
            const opt = document.createElement("option");
            opt.value = choice.id;
            opt.textContent = choice.label;
            opt.selected = rule.colId === choice.id;
            propSel.append(opt);
          }

          const dirSel = document.createElement("select");
          dirSel.className = "base-field-select";
          const ascOpt = document.createElement("option");
          ascOpt.value = "asc";
          ascOpt.textContent = "Asc ↑";
          ascOpt.selected = rule.direction === "asc";
          const descOpt = document.createElement("option");
          descOpt.value = "desc";
          descOpt.textContent = "Desc ↓";
          descOpt.selected = rule.direction === "desc";
          dirSel.append(ascOpt, descOpt);

          const updateRule = (): void => {
            const next = [...(draft.sort ?? [])];
            next[index] = { colId: propSel.value, direction: dirSel.value === "desc" ? "desc" : "asc" };
            draft.sort = next;
            renderResult(response);
          };
          propSel.addEventListener("change", updateRule);
          dirSel.addEventListener("change", updateRule);

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "base-rule-remove";
          delBtn.textContent = "×";
          delBtn.setAttribute("aria-label", "Remove sort rule");
          delBtn.addEventListener("click", () => {
            const next = (draft.sort ?? []).filter((_, i) => i !== index);
            draft.sort = next.length > 0 ? next : null;
            renderResult(response);
            renderPopover(response);
          });

          row.append(propSel, dirSel, delBtn);
          popoverEl.append(row);
        });
      }

      const addSortBtn = document.createElement("button");
      addSortBtn.type = "button";
      addSortBtn.className = "base-popover-add";
      addSortBtn.textContent = "+ Add sort rule";
      addSortBtn.addEventListener("click", () => {
        const used = new Set((draft.sort ?? []).map((r) => r.colId));
        const nextCol = choices.find((c) => !used.has(c.id))?.id ?? choices[0]?.id ?? "file.name";
        draft.sort = [...(draft.sort ?? []), { colId: nextCol, direction: "asc" }];
        renderResult(response);
        renderPopover(response);
      });
      popoverEl.append(addSortBtn);
    } else if (kind === "group") {
      popoverEl.style.width = "210px";
      popoverEl.append(createPopoverTitle("Group By"));
      const currentGroup =
        draft.groupBy !== undefined ? (draft.groupBy ?? "none") : (response.groupByProperty ?? "none");
      const groupChoices: PropertyChoice[] = [
        { id: "none", label: "None" },
        ...choices.filter((c) => c.id !== "file.name"),
      ];
      for (const choice of groupChoices) {
        const opt = document.createElement("button");
        opt.type = "button";
        const active = currentGroup === choice.id;
        opt.className = active ? "base-popover-option active" : "base-popover-option";
        const name = document.createElement("span");
        name.textContent = choice.label;
        opt.append(name);
        if (active) {
          const check = document.createElement("span");
          check.textContent = "✓";
          opt.append(check);
        }
        opt.addEventListener("click", () => {
          const saved = response.groupByProperty ?? null;
          if (choice.id === "none") {
            draft.groupBy = saved === null ? undefined : null;
          } else {
            draft.groupBy = choice.id === saved ? undefined : choice.id;
          }
          closePopover();
          renderResult(response);
        });
        popoverEl.append(opt);
      }
    } else if (kind === "props") {
      popoverEl.style.width = "240px";
      popoverEl.append(createPopoverTitle("Visible Properties"));
      const allCols = response.availableColumns ?? response.columns;
      const baseToggleable = allCols.filter((c) => c.id !== "file.name");
      const defaultVisibleIds = response.columns.filter((c) => c.id !== "file.name").map((c) => c.id);
      const currentOrder = draft.order ?? defaultVisibleIds;
      const activeIds = new Set(currentOrder);
      // Display active columns first in their chosen order, followed by unchecked columns.
      const colById = new Map(baseToggleable.map((c) => [c.id, c]));
      const orderedCols: BaseColumnSpec[] = [];
      for (const id of currentOrder) {
        const found = colById.get(id);
        if (found !== undefined) orderedCols.push(found);
      }
      for (const col of baseToggleable) {
        if (!activeIds.has(col.id)) orderedCols.push(col);
      }

      let draggingColId: string | undefined;
      for (const col of orderedCols) {
        const label = document.createElement("label");
        label.className = "base-popover-option base-prop-option";
        label.draggable = true;
        label.addEventListener("dragstart", (event) => {
          draggingColId = col.id;
          event.dataTransfer?.setData("text/plain", col.id);
          label.classList.add("dragging");
        });
        label.addEventListener("dragend", () => {
          draggingColId = undefined;
          label.classList.remove("dragging");
        });
        label.addEventListener("dragover", (event) => {
          if (draggingColId === undefined || draggingColId === col.id) return;
          event.preventDefault();
          label.classList.add("drop-target");
        });
        label.addEventListener("dragleave", () => label.classList.remove("drop-target"));
        label.addEventListener("drop", (event) => {
          event.preventDefault();
          label.classList.remove("drop-target");
          const fromId = draggingColId;
          draggingColId = undefined;
          if (fromId === undefined || fromId === col.id) return;
          const visibleList = [...(draft.order ?? defaultVisibleIds)];
          if (!visibleList.includes(fromId)) visibleList.push(fromId);
          if (!visibleList.includes(col.id)) visibleList.push(col.id);
          const fromIdx = visibleList.indexOf(fromId);
          const toIdx = visibleList.indexOf(col.id);
          if (fromIdx === -1 || toIdx === -1) return;
          visibleList.splice(fromIdx, 1);
          visibleList.splice(toIdx, 0, fromId);
          draft.order = visibleList;
          renderResult(response);
          renderPopover(response);
        });

        const left = document.createElement("span");
        left.className = "base-prop-left";
        const grip = document.createElement("span");
        grip.className = "base-prop-grip";
        grip.textContent = "⋮⋮";
        grip.setAttribute("aria-hidden", "true");
        const text = document.createElement("span");
        text.textContent = col.label;
        left.append(grip, text);

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "base-checkbox";
        cb.checked = activeIds.has(col.id);
        cb.addEventListener("change", () => {
          const current = [...(draft.order ?? defaultVisibleIds)];
          const next = cb.checked
            ? current.includes(col.id)
              ? current
              : [...current, col.id]
            : current.filter((id) => id !== col.id);
          const sameAsDefault =
            next.length === defaultVisibleIds.length && next.every((id, idx) => id === defaultVisibleIds[idx]);
          draft.order = sameAsDefault ? undefined : next;
          renderResult(response);
          renderPopover(response);
        });
        label.append(left, cb);
        popoverEl.append(label);
      }

      if (options.onSaveYaml !== undefined && options.canEdit()) {
        const divider = document.createElement("div");
        divider.className = "base-popover-divider";
        popoverEl.append(divider, createPopoverTitle("Formulas"));

        const formulaEntries = Object.entries(response.formulas ?? {});
        for (const [fname, fexpr] of formulaEntries) {
          const frow = document.createElement("div");
          frow.className = "base-formula-row";
          const fbtn = document.createElement("button");
          fbtn.type = "button";
          fbtn.className = "base-popover-option base-flex-1";
          fbtn.textContent = fname;
          attachTooltip(fbtn, fexpr);
          fbtn.addEventListener("click", () => {
            closePopover();
            openFormulaModal(fname, fexpr, (nextName, nextExpr) => {
              if (options.onSaveYaml === undefined) return;
              let nextYaml = currentSource;
              if (nextName !== fname) nextYaml = deleteFormulaFromYaml(nextYaml, fname);
              nextYaml = setFormulaInYaml(nextYaml, nextName, nextExpr);
              currentSource = nextYaml;
              options.onSaveYaml(nextYaml);
              void run();
            });
          });
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "base-rule-remove";
          delBtn.textContent = "×";
          delBtn.setAttribute("aria-label", `Delete formula ${fname}`);
          delBtn.addEventListener("click", () => {
            if (options.onSaveYaml === undefined) return;
            const nextYaml = deleteFormulaFromYaml(currentSource, fname);
            currentSource = nextYaml;
            options.onSaveYaml(nextYaml);
            closePopover();
            void run();
          });
          frow.append(fbtn, delBtn);
          popoverEl.append(frow);
        }

        const addFormulaBtn = document.createElement("button");
        addFormulaBtn.type = "button";
        addFormulaBtn.className = "base-popover-add";
        addFormulaBtn.textContent = "+ Add formula";
        addFormulaBtn.addEventListener("click", () => {
          closePopover();
          openFormulaModal("", "", (nextName, nextExpr) => {
            if (options.onSaveYaml === undefined) return;
            const nextYaml = setFormulaInYaml(currentSource, nextName, nextExpr);
            currentSource = nextYaml;
            options.onSaveYaml(nextYaml);
            void run();
          });
        });
        popoverEl.append(addFormulaBtn);
      }
    } else if (kind === "summary" && activePopover.summaryColId !== undefined) {
      const colId = activePopover.summaryColId;
      popoverEl.style.width = "190px";
      popoverEl.append(createPopoverTitle(`Summary · ${labelForProperty(response, colId)}`));
      const saved = response.summaries?.[colId];
      const current =
        draft.summaries !== undefined && Object.prototype.hasOwnProperty.call(draft.summaries, colId)
          ? (draft.summaries[colId] ?? "")
          : (saved ?? "");
      for (const choice of summaryChoices) {
        const opt = document.createElement("button");
        opt.type = "button";
        const active = current.toLowerCase() === choice.id.toLowerCase();
        opt.className = active ? "base-popover-option active" : "base-popover-option";
        const name = document.createElement("span");
        name.textContent = choice.label;
        opt.append(name);
        if (active) {
          const check = document.createElement("span");
          check.textContent = "✓";
          opt.append(check);
        }
        opt.addEventListener("click", () => {
          const nextSummaries = { ...(draft.summaries ?? {}) };
          if (choice.id === "") {
            if (saved === undefined) delete nextSummaries[colId];
            else nextSummaries[colId] = null;
          } else if (saved === choice.id) {
            delete nextSummaries[colId];
          } else {
            nextSummaries[colId] = choice.id;
          }
          draft.summaries = Object.keys(nextSummaries).length > 0 ? nextSummaries : undefined;
          closePopover();
          renderResult(response);
        });
        popoverEl.append(opt);
      }
    }

    const rect = anchor.getBoundingClientRect();
    const popWidth = popoverEl.offsetWidth || 240;
    const popHeight = popoverEl.offsetHeight || 200;
    const left = Math.min(rect.left, window.innerWidth - popWidth - 12);
    const fitsBelow = rect.bottom + 6 + popHeight <= window.innerHeight - 12;
    const rawTop = fitsBelow ? rect.bottom + 6 : rect.top - popHeight - 6;
    const top = Math.max(12, Math.min(rawTop, Math.max(12, window.innerHeight - popHeight - 12)));
    popoverEl.style.left = `${Math.max(12, left)}px`;
    popoverEl.style.top = `${top}px`;
  };

  const renderResult = (response: SuccessResponse): void => {
    lastResponse = response;
    toolbar.hidden = false;

    const savedGroupBy = response.groupByProperty ?? null;
    const activeLayout: BaseViewType = draft.type ?? response.activeView.type;
    const layoutDirty = draft.type !== undefined && draft.type !== response.activeView.type;
    const activeFilterCount = draft.filters.filter((f) => f.value.trim() !== "").length;
    const filtersDirty = activeFilterCount > 0;
    const sortDirty = draft.sort !== undefined;
    const groupDirty =
      draft.groupBy !== undefined && (draft.groupBy === null ? savedGroupBy !== null : draft.groupBy !== savedGroupBy);
    const orderDirty = draft.order !== undefined;
    const summariesDirty = draft.summaries !== undefined && Object.keys(draft.summaries).length > 0;
    const colSizeDirty = draft.columnSize !== undefined && Object.keys(draft.columnSize).length > 0;
    const dirty =
      layoutDirty || filtersDirty || sortDirty || groupDirty || orderDirty || summariesDirty || colSizeDirty;

    // Effective groupBy property.
    const effectiveGroupBy = draft.groupBy !== undefined ? draft.groupBy : savedGroupBy;

    // Always show saved view tab(s) + "+" button (when editable); clicking the active tab renames it inline.
    const canModifyViews = options.onSaveYaml !== undefined && options.canEdit();
    tabs.replaceChildren();
    tabs.hidden = false;
    for (const view of response.views) {
      const active = view.name === response.activeView.name;
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "base-tab base-inline-tab";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(active));
      tab.dataset.active = active ? "true" : "false";
      if (active && canModifyViews) attachTooltip(tab, "Click to rename view");

      const labelSpan = document.createElement("span");
      labelSpan.className = "base-tab-label";
      labelSpan.textContent = view.name;
      tab.append(createLayoutIcon(active ? activeLayout : view.type), labelSpan);

      if (active && dirty) {
        const dot = document.createElement("span");
        dot.className = "base-amber-dot";
        attachTooltip(dot, "Unsaved view changes");
        tab.append(dot);
      }

      if (canModifyViews && response.views.length > 1) {
        const removeBtn = document.createElement("span");
        removeBtn.className = "base-tab-remove";
        removeBtn.setAttribute("role", "button");
        removeBtn.setAttribute("aria-label", `Delete view ${view.name}`);
        attachTooltip(removeBtn, "Delete view");
        removeBtn.textContent = "×";
        removeBtn.addEventListener("mousedown", (event) => event.preventDefault());
        removeBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          if (options.onSaveYaml === undefined) return;
          const nextYaml = deleteViewFromYaml(currentSource, view.name);
          if (nextYaml === currentSource) return;
          if (active) {
            const fallback = response.views.find((v) => v.name !== view.name);
            selectedViewName = fallback?.name;
            draft = createEmptyDraft();
          }
          currentSource = nextYaml;
          options.onSaveYaml(nextYaml);
          void run();
        });
        tab.append(removeBtn);
      }

      const startInlineRename = (): void => {
        if (!canModifyViews || options.onSaveYaml === undefined) return;
        const input = document.createElement("input");
        input.type = "text";
        input.className = "base-tab-rename-input";
        input.value = view.name;
        input.setAttribute("aria-label", "Rename view");
        const parent = labelSpan.parentNode;
        if (parent === null) return;
        parent.replaceChild(input, labelSpan);
        input.focus();
        input.select();

        let done = false;
        const commit = (): void => {
          if (done) return;
          done = true;
          const nextName = input.value.trim();
          parent.replaceChild(labelSpan, input);
          if (nextName === "" || nextName === view.name || options.onSaveYaml === undefined) return;
          const nextYaml = renameViewInYaml(currentSource, view.name, nextName);
          if (nextYaml === currentSource) return;
          selectedViewName = nextName;
          currentSource = nextYaml;
          options.onSaveYaml(nextYaml);
          void run();
        };
        const cancel = (): void => {
          if (done) return;
          done = true;
          parent.replaceChild(labelSpan, input);
        };
        input.addEventListener("click", (event) => event.stopPropagation());
        input.addEventListener("keydown", (event) => {
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        });
        input.addEventListener("blur", commit);
      };

      tab.addEventListener("mousedown", (event) => {
        if (event.target instanceof HTMLInputElement) return;
        event.preventDefault();
      });
      tab.addEventListener("click", () => {
        if (active) {
          startInlineRename();
          return;
        }
        selectedViewName = view.name;
        draft = createEmptyDraft();
        closePopover();
        void run();
      });
      tabs.append(tab);
    }

    if (canModifyViews) {
      const addViewBtn = document.createElement("button");
      addViewBtn.type = "button";
      addViewBtn.className = "base-inline-tab base-tab-plus";
      addViewBtn.textContent = "+";
      addViewBtn.setAttribute("aria-label", "New view");
      attachTooltip(addViewBtn, "New view");
      addViewBtn.addEventListener("mousedown", (event) => event.preventDefault());
      addViewBtn.addEventListener("click", () => {
        openNamePrompt("New view", "New View", (newName) => {
          if (options.onSaveYaml === undefined) return;
          const nextYaml = appendViewToYaml(currentSource, newName, createEmptyDraft(), "table");
          draft = createEmptyDraft();
          selectedViewName = newName;
          currentSource = nextYaml;
          options.onSaveYaml(nextYaml);
          void run();
        });
      });
      tabs.append(addViewBtn);
    }

    // Layout segmented switcher (compact icon-only).
    switcher.classList.toggle("is-dirty", layoutDirty);
    switcher.replaceChildren();
    for (const opt of layoutOptions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "base-layout-btn";
      btn.setAttribute("role", "radio");
      const checked = activeLayout === opt.id;
      btn.setAttribute("aria-checked", String(checked));
      btn.dataset.active = checked ? "true" : "false";
      btn.setAttribute("aria-label", opt.label);
      attachTooltip(btn, `${opt.label} view`);
      btn.append(createLayoutIcon(opt.id));
      btn.addEventListener("mousedown", (event) => event.preventDefault());
      btn.addEventListener("click", () => {
        if (activeLayout === opt.id) return;
        draft.type = opt.id === response.activeView.type ? undefined : opt.id;
        renderResult(response);
      });
      switcher.append(btn);
    }

    // Update config icon button badges & dirty indicators.
    updateToolbarButtonState(filterBtn, "Filter", filtersDirty, activeFilterCount, true);
    updateToolbarButtonState(sortBtn, "Sort", sortDirty, 0, true);
    const groupLabel = effectiveGroupBy !== null ? `Group: ${labelForProperty(response, effectiveGroupBy)}` : "Group";
    updateToolbarButtonState(groupBtn, groupLabel, groupDirty, 0, true);
    updateToolbarButtonState(propsBtn, "Properties", orderDirty, 0, true);

    // Unsaved bar.
    if (dirty) {
      unsavedText.textContent = "Unsaved view changes (previewing locally)";
      const canSave = options.onSaveYaml !== undefined && options.canEdit();
      saveViewBtn.hidden = !canSave;
      saveAsNewBtn.hidden = !canSave;
      unsavedBar.hidden = false;
    } else {
      unsavedBar.hidden = true;
    }

    // Active filter chips bar.
    const activeRules = draft.filters
      .map((rule, index) => ({ rule, index }))
      .filter(({ rule }) => rule.value.trim() !== "");
    if (activeRules.length > 0) {
      filterChipsBar.replaceChildren();
      const opLabels: Record<BaseFilterOp, string> = { is: "is", is_not: "is not", contains: "contains" };
      for (const { rule, index } of activeRules) {
        const chip = document.createElement("span");
        chip.className = "base-filter-chip";
        const text = document.createElement("span");
        text.textContent = `${labelForProperty(response, rule.property)} ${opLabels[rule.op]} `;
        const val = document.createElement("strong");
        val.textContent = rule.value;
        const rm = document.createElement("button");
        rm.type = "button";
        rm.textContent = "×";
        rm.setAttribute("aria-label", "Remove filter");
        rm.addEventListener("click", () => {
          draft.filters.splice(index, 1);
          renderResult(response);
        });
        chip.append(text, val, rm);
        filterChipsBar.append(chip);
      }
      filterChipsBar.hidden = false;
    } else {
      filterChipsBar.hidden = true;
      filterChipsBar.replaceChildren();
    }

    // Visible columns (respecting draft.order & custom drag order across all available properties).
    const allColumns = response.availableColumns ?? response.columns;
    let visibleColumns: readonly BaseColumnSpec[];
    if (draft.order === undefined) {
      visibleColumns = response.columns;
    } else {
      const byId = new Map(allColumns.map((col) => [col.id, col]));
      const ordered: BaseColumnSpec[] = [];
      const nameCol = byId.get("file.name");
      if (nameCol !== undefined) ordered.push(nameCol);
      for (const id of draft.order) {
        if (id === "file.name") continue;
        const col = byId.get(id);
        if (col !== undefined) ordered.push(col);
      }
      visibleColumns = ordered;
    }

    // Data pipeline: Draft Filters -> Quick Search -> Multi-Column Sort.
    const draftFiltered = applyDraftFilters(response.rows, draft.filters, draft.filterCombinator);
    const searchedRows = applyQuickFilter(draftFiltered, filterText);
    const orderedRows = applyColumnSort(searchedRows, draft.sort ?? undefined);

    const shown = orderedRows.length;
    const total = response.totalMatched;

    // Optional row limiting (e.g. 4 rows for inline Markdown embeds unless expanded or board layout).
    const displayRows =
      rowLimit !== undefined && inlineCollapsed && activeLayout !== "board"
        ? orderedRows.slice(0, rowLimit)
        : orderedRows;

    if (orderedRows.length === 0) {
      body.replaceChildren();
      body.hidden = true;
      status.textContent =
        filterText.trim() !== "" || filtersDirty ? "No matching pages for filter." : "No matching pages.";
      status.hidden = false;
    } else if (activeLayout === "board") {
      body.replaceChildren(renderBoard(response, visibleColumns, displayRows, effectiveGroupBy));
      body.hidden = false;
      status.hidden = true;
    } else if (effectiveGroupBy !== null) {
      const grouped = groupRowsByProperty(displayRows, effectiveGroupBy);
      const groupNodes = grouped.map((group) => {
        const section = document.createElement("div");
        section.className = "base-group";
        const heading = document.createElement("div");
        heading.className = "base-group-title";
        const name = document.createElement("span");
        name.textContent = group.label === "" ? "Uncategorized" : group.label;
        const count = document.createElement("span");
        count.className = "base-group-count";
        count.textContent = String(group.rows.length);
        heading.append(name, count);
        section.append(heading, renderRowsForLayout(activeLayout, response, visibleColumns, group.rows, null));
        return section;
      });
      body.replaceChildren(...groupNodes);
      body.hidden = false;
      status.hidden = true;
    } else {
      body.replaceChildren(renderRowsForLayout(activeLayout, response, visibleColumns, displayRows, null));
      body.hidden = false;
      status.hidden = true;
    }

    // Unified card footer.
    inlineFooter.replaceChildren();
    const summary = document.createElement("span");
    summary.className = "base-count";
    if (displayRows.length < orderedRows.length) {
      summary.textContent = `Showing ${displayRows.length} of ${orderedRows.length} pages${
        filterText.trim() !== "" ? " (session search)" : ""
      }`;
    } else if (shown !== total) {
      summary.textContent = `${shown} of ${total} pages`;
    } else {
      summary.textContent = total === 1 ? "1 page" : `${total} pages`;
    }
    const footerActions = document.createElement("div");
    footerActions.className = "base-inline-footer-actions";
    if (rowLimit !== undefined && activeLayout !== "board" && orderedRows.length > rowLimit) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "base-inline-expand-link";
      toggleBtn.textContent = inlineCollapsed ? `Show all ${orderedRows.length} pages` : `Collapse to ${rowLimit} rows`;
      toggleBtn.addEventListener("click", () => {
        inlineCollapsed = !inlineCollapsed;
        renderResult(response);
      });
      footerActions.append(toggleBtn);
    }
    if (orderedRows.length > 0) {
      const csvBtn = document.createElement("button");
      csvBtn.type = "button";
      csvBtn.className = "base-inline-expand-link muted";
      csvBtn.textContent = "Copy CSV";
      csvBtn.addEventListener("click", () => {
        const csv = rowsToCsv(visibleColumns, orderedRows);
        const clipboard = navigator.clipboard;
        if (typeof clipboard?.writeText !== "function") return;
        void clipboard.writeText(csv).then(() => {
          csvBtn.textContent = "Copied CSV";
          setTimeout(() => {
            csvBtn.textContent = "Copy CSV";
          }, 1500);
        });
      });
      footerActions.append(csvBtn);
    }
    if (options.onCreatePage !== undefined && options.canEdit()) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "base-inline-expand-link muted";
      addBtn.textContent = "+ New page";
      addBtn.addEventListener("click", () => {
        void options.onCreatePage?.().then(() => scheduleRun(20));
      });
      footerActions.append(addBtn);
    }
    inlineFooter.append(summary, footerActions);
    inlineFooter.hidden = false;

    element.dataset.state = "drawn";
    notifyDraftChange(response);
  };

  const run = async (): Promise<void> => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (destroyed) return;
    const asked = ++latest;
    if (element.dataset.state === "empty") renderStatus("Loading base…", "loading");
    try {
      const response = await options.query(currentSource, selectedViewName);
      if (asked !== latest || destroyed) return;
      if (!response.ok) {
        renderStatus(`Base error: ${response.errors[0] ?? "Invalid YAML"}`, "error");
        return;
      }
      renderResult(response);
    } catch (error) {
      if (asked !== latest || destroyed) return;
      const reason = error instanceof Error ? error.message : String(error);
      renderStatus(`Base error: ${reason.split("\n", 1)[0] ?? "Query failed"}`, "error");
    }
  };

  const scheduleRun = (delayMs = settleMs): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void run(), delayMs);
  };

  const stopWatch = options.watchChanges(() => {
    if (destroyed) return;
    scheduleRun();
  });

  renderStatus("Write a .base YAML definition above.", "empty");

  return {
    element,
    show(source: string): void {
      if (destroyed) return;
      const changed = source !== currentSource;
      currentSource = source;
      if (!changed && (element.dataset.state !== "empty" || timer !== undefined)) return;
      scheduleRun();
    },
    refresh(): void {
      if (destroyed) return;
      void run();
    },
    setSourceOpen(open: boolean): void {
      sourceHidden = !open;
      element.dataset.sourceHidden = sourceHidden ? "true" : "false";
      sourceToggle.setAttribute("aria-pressed", String(open));
    },
    destroy(): void {
      destroyed = true;
      latest += 1;
      if (timer !== undefined) clearTimeout(timer);
      closePopover();
      closePrompt();
      popoverEl.remove();
      document.removeEventListener("click", onDocumentClick);
      document.removeEventListener("keydown", onDocumentKeydown);
      stopWatch();
    },
  };
}

function collectPropertyChoices(response: SuccessResponse): PropertyChoice[] {
  const seen = new Set<string>();
  const out: PropertyChoice[] = [];
  const add = (id: string, label: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, label });
  };
  for (const col of response.availableColumns ?? response.columns) add(col.id, col.label);
  add("file.folder", "Folder");
  for (const row of response.rows) {
    for (const key of Object.keys(row.propertyTypes)) {
      add(key, key.charAt(0).toUpperCase() + key.slice(1));
    }
  }
  return out;
}

function labelForProperty(response: SuccessResponse, propId: string): string {
  const col = (response.availableColumns ?? response.columns).find((c) => c.id === propId);
  if (col !== undefined) return col.label;
  if (propId === "file.folder") return "Folder";
  if (propId === "file.name") return "Page";
  const clean = propId.startsWith("note.") ? propId.slice("note.".length) : propId;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function groupRowsByProperty(rows: readonly BaseResultRow[], propId: string): BaseResultGroup[] {
  const buckets = new Map<string, BaseResultRow[]>();
  for (const row of rows) {
    const label = propId === "file.folder" ? row.folder : cellToText(row.cells[propId] ?? { kind: "empty" });
    let list = buckets.get(label);
    if (list === undefined) {
      list = [];
      buckets.set(label, list);
    }
    list.push(row);
  }
  return [...buckets.entries()]
    .sort((a, b) => {
      if (a[0] === "" && b[0] !== "") return 1;
      if (b[0] === "" && a[0] !== "") return -1;
      return a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: "base" });
    })
    .map(([label, groupRows]) => ({ label, rows: groupRows }));
}

function buildBoardGroups(
  response: SuccessResponse,
  columns: readonly BaseColumnSpec[],
  rows: readonly BaseResultRow[],
  effectiveGroupBy: string | null,
): { groups: BaseResultGroup[]; editableGroupKey: string | null; groupColId: string | null } {
  const explicitProp = effectiveGroupBy;
  if (explicitProp !== null) {
    const editableKey =
      explicitProp.startsWith("file.") || explicitProp.startsWith("formula.") || explicitProp.startsWith("this.")
        ? null
        : explicitProp.startsWith("note.")
          ? explicitProp.slice("note.".length)
          : explicitProp;
    if (response.groups !== undefined && explicitProp === (response.groupByProperty ?? null)) {
      const allowedIds = new Set(rows.map((r) => r.noteId));
      const filtered = response.groups
        .map((g) => ({ label: g.label, rows: g.rows.filter((r) => allowedIds.has(r.noteId)) }))
        .filter((g) => g.rows.length > 0 || response.rows.length === rows.length);
      return { groups: filtered, editableGroupKey: editableKey, groupColId: explicitProp };
    }
    return { groups: groupRowsByProperty(rows, explicitProp), editableGroupKey: editableKey, groupColId: explicitProp };
  }

  const editableCol = columns.find((col) => {
    if (col.editableKey === null) return false;
    return rows.some((r) => {
      const c = r.cells[col.id];
      return c !== undefined && (c.kind === "string" || c.kind === "empty");
    });
  });

  const groupColId = editableCol?.id ?? "file.folder";
  const editableGroupKey = editableCol?.editableKey ?? null;
  return { groups: groupRowsByProperty(rows, groupColId), editableGroupKey, groupColId };
}

function applyQuickFilter(rows: readonly BaseResultRow[], rawFilter: string): readonly BaseResultRow[] {
  const needle = rawFilter.trim().toLowerCase();
  if (needle === "") return rows;
  return rows.filter((row) => {
    if (row.name.toLowerCase().includes(needle) || row.folder.toLowerCase().includes(needle)) return true;
    for (const cell of Object.values(row.cells)) {
      if (cellToText(cell).toLowerCase().includes(needle)) return true;
    }
    return false;
  });
}

function applyColumnSort(
  rows: readonly BaseResultRow[],
  sorts: readonly BaseSortOverride[] | undefined,
): readonly BaseResultRow[] {
  if (sorts === undefined || sorts.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const { colId, direction } of sorts) {
      const ca =
        colId === "file.name"
          ? ({ kind: "string", value: a.name } as const)
          : colId === "file.folder"
            ? ({ kind: "string", value: a.folder } as const)
            : (a.cells[colId] ?? { kind: "empty" });
      const cb =
        colId === "file.name"
          ? ({ kind: "string", value: b.name } as const)
          : colId === "file.folder"
            ? ({ kind: "string", value: b.folder } as const)
            : (b.cells[colId] ?? { kind: "empty" });
      const aEmpty = ca.kind === "empty";
      const bEmpty = cb.kind === "empty";
      if (aEmpty && bEmpty) continue;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      let cmp: number;
      if (ca.kind === "number" && cb.kind === "number") cmp = ca.value - cb.value;
      else if (ca.kind === "boolean" && cb.kind === "boolean") cmp = Number(ca.value) - Number(cb.value);
      else cmp = cellToText(ca).localeCompare(cellToText(cb), undefined, { numeric: true, sensitivity: "base" });
      if (cmp !== 0) return direction === "asc" ? cmp : -cmp;
    }
    return 0;
  });
}

function semanticPillClass(raw: string): string | undefined {
  const lower = raw.trim().toLowerCase();
  if (lower === "done" || lower === "complete" || lower === "completed" || lower === "shipped") return "tone-done";
  if (lower === "in progress" || lower === "active" || lower === "doing") return "tone-progress";
  if (lower === "review" || lower === "in review") return "tone-review";
  if (lower === "high" || lower === "urgent" || lower === "blocked") return "tone-high";
  if (lower === "medium" || lower === "normal") return "tone-medium";
  if (lower === "backlog" || lower === "low" || lower === "todo" || lower === "to do") return "tone-muted";
  return undefined;
}

function createSemanticPill(text: string, toneClass: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = `base-status-pill ${toneClass}`;
  const dot = document.createElement("span");
  dot.className = "base-pill-dot";
  span.append(dot, document.createTextNode(text));
  return span;
}

function parseEditedValue(raw: string, propType: PropertyType): PropertyValue | null | "invalid" {
  if (raw === "") return null;
  if (propType === "number") {
    const num = Number(raw);
    return Number.isFinite(num) ? { type: "number", value: num } : "invalid";
  }
  if (propType === "date") return { type: "date", value: raw };
  return { type: "text", value: raw };
}

function createToolbarButton(
  icon: "filter" | "sort" | "group" | "props",
  label: string,
  compact: boolean,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = compact ? "base-ctrl-btn base-ctrl-icon" : "base-ctrl-btn";
  btn.setAttribute("aria-label", label);
  btn.dataset.icon = icon;
  btn.dataset.tooltip = label;
  attachTooltip(btn, () => btn.dataset.tooltip ?? label);
  updateToolbarButtonState(btn, label, false, 0, compact);
  return btn;
}

function updateToolbarButtonState(
  btn: HTMLButtonElement,
  label: string,
  dirty: boolean,
  count: number,
  compact: boolean,
): void {
  const iconKind = btn.dataset.icon;
  btn.dataset.tooltip = label;
  btn.classList.toggle("is-dirty", dirty);
  btn.replaceChildren();
  if (iconKind === "filter" || iconKind === "sort" || iconKind === "group" || iconKind === "props") {
    btn.append(createSvgIcon(iconKind));
  }
  if (!compact) {
    const span = document.createElement("span");
    span.textContent = label;
    btn.append(span);
  }
  if (count > 0 && !compact) {
    const badge = document.createElement("span");
    badge.className = "base-count-badge";
    badge.textContent = String(count);
    btn.append(badge);
  }
  if (dirty) {
    const dot = document.createElement("span");
    dot.className = "base-amber-dot";
    btn.append(dot);
  }
}

function createPopoverTitle(title: string, actionLabel?: string, onAction?: () => void): HTMLDivElement {
  const wrap = document.createElement("div");
  wrap.className = "base-popover-title";
  const span = document.createElement("span");
  span.textContent = title;
  wrap.append(span);
  if (actionLabel !== undefined && onAction !== undefined) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "base-unsaved-reset";
    btn.textContent = actionLabel;
    btn.addEventListener("click", onAction);
    wrap.append(btn);
  }
  return wrap;
}

type IconName = "search" | "doc" | "filter" | "sort" | "group" | "props";

function createSvgIcon(name: IconName, className?: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  if (className !== undefined) svg.setAttribute("class", className);
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  switch (name) {
    case "search":
      path.setAttribute("d", "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.5-3.5");
      break;
    case "doc":
      path.setAttribute("d", "M4.5 2h5l3 3v8.5a.5.5 0 0 1-.5.5H4.5a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5zM9.5 2v3h3");
      break;
    case "filter":
      path.setAttribute("d", "M2.5 3.5h11l-4.2 5v4l-2.6-1.3V8.5l-4.2-5z");
      break;
    case "sort":
      path.setAttribute("d", "M2.5 4h7M2.5 7.5h5M2.5 11h3.5M11.5 5v7M9.5 10l2 2 2-2");
      break;
    case "group":
      path.setAttribute("d", "M2.5 4h11v3h-11zM2.5 9.5h11v3h-11z");
      break;
    case "props":
      path.setAttribute("d", "M3 4.5h10M3 8h10M3 11.5h10M6 3v3M10 6.5v3M7 10v3");
      break;
  }
  svg.append(path);
  return svg;
}

function createLayoutIcon(layout: BaseViewType): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  switch (layout) {
    case "table":
      path.setAttribute("d", "M2.5 3h11v10h-11zM2.5 6.5h11M6.5 6.5v6.5");
      break;
    case "board":
      path.setAttribute("d", "M2.5 3h3v10h-3zM6.75 3h3v7h-3zM11 3h2.5v8.5H11z");
      break;
    case "cards":
      path.setAttribute("d", "M2.5 3h4.5v4.5h-4.5zM9 3h4.5v4.5H9zM2.5 9h4.5v4h-4.5zM9 9h4.5v4H9z");
      break;
    case "list":
      path.setAttribute("d", "M5.5 4.5h8M5.5 8h8M5.5 11.5h8M2.5 4.5h.01M2.5 8h.01M2.5 11.5h.01");
      break;
  }
  svg.append(path);
  return svg;
}
