// Live Obsidian Base view (Table, Board, Cards, or List) with two-row header, dashed ephemeral search,
// unsaved-view bar (Reset / Save to view), Board drag-and-drop, column sorting, and two-way cell editing.
import type { BaseViewType } from "@jukpo/core/bases";
import type { PropertyType, PropertyValue } from "@jukpo/core/note-doc";
import type { BaseCellValue, BaseColumnSpec, BaseQueryResponse, BaseResultGroup, BaseResultRow } from "../../bridge";
import { openModeForEvent, type OpenMode } from "../tabs";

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
  /** Persists updated `.base` YAML when the user clicks "Save to view" on temporary layout/sort overrides. */
  onSaveYaml?: (nextYaml: string) => void;
  /** Creates a new Page in the active Space when clicking "+ New page". */
  onCreatePage?: () => Promise<void>;
};

export type BasePreview = {
  readonly element: HTMLElement;
  show(source: string): void;
  refresh(): void;
  destroy(): void;
};

type SuccessResponse = Extract<BaseQueryResponse, { ok: true }>;
type SortState = { readonly colId: string; readonly direction: "asc" | "desc" } | undefined;

const settleMs = 200;
const layoutOptions: readonly { readonly id: BaseViewType; readonly label: string }[] = [
  { id: "table", label: "Table" },
  { id: "board", label: "Board" },
  { id: "cards", label: "Cards" },
  { id: "list", label: "List" },
];

/** Creates a live Base preview panel mounted below a ```base code block or inside BaseEditor. */
export function basePreview(options: BasePreviewOptions): BasePreview {
  const element = document.createElement("section");
  element.className = "base-preview";
  element.contentEditable = "false";
  element.dataset.state = "empty";
  element.setAttribute("aria-label", "Base view");

  // Row 1: Underline view tabs + item count pill.
  const tabsRow = document.createElement("div");
  tabsRow.className = "base-tabs-row";

  const tabs = document.createElement("div");
  tabs.className = "base-tabs";
  tabs.setAttribute("role", "tablist");

  const countLabel = document.createElement("span");
  countLabel.className = "base-count";

  tabsRow.append(tabs, countLabel);

  // Row 2: Dashed ephemeral search on left, Layout switcher + YAML + New page on right.
  const toolbar = document.createElement("div");
  toolbar.className = "base-toolbar";

  const filterWrap = document.createElement("div");
  filterWrap.className = "base-filter-wrap";
  const filterIcon = createSearchIcon();
  const filterInput = document.createElement("input");
  filterInput.type = "text";
  filterInput.className = "base-filter-input";
  filterInput.placeholder = "Search this view…";
  filterInput.setAttribute("aria-label", "Filter base rows");

  const filterSuffix = document.createElement("span");
  filterSuffix.className = "base-filter-suffix";
  const tempBadge = document.createElement("span");
  tempBadge.className = "base-temp-badge";
  tempBadge.textContent = "Temp";
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "base-filter-clear";
  clearBtn.setAttribute("aria-label", "Clear filter");
  clearBtn.textContent = "×";
  clearBtn.hidden = true;
  filterSuffix.append(tempBadge, clearBtn);
  filterWrap.append(filterIcon, filterInput, filterSuffix);

  const controls = document.createElement("div");
  controls.className = "base-controls";

  const switcher = document.createElement("div");
  switcher.className = "base-layout-switcher";
  switcher.setAttribute("role", "radiogroup");
  switcher.setAttribute("aria-label", "Display layout");

  let sourceHidden = options.initialSourceHidden ?? false;

  const sourceToggle = document.createElement("button");
  sourceToggle.type = "button";
  sourceToggle.className = "base-source-toggle";
  sourceToggle.textContent = "YAML";
  sourceToggle.setAttribute("aria-pressed", String(!sourceHidden));
  sourceToggle.title = sourceHidden ? "Edit YAML" : "Hide YAML";
  if (options.showSourceToggle === false) sourceToggle.hidden = true;

  const newPageBtn = document.createElement("button");
  newPageBtn.type = "button";
  newPageBtn.className = "base-new-page-btn";
  newPageBtn.textContent = "+ New page";
  newPageBtn.hidden = options.onCreatePage === undefined || !options.canEdit();

  controls.append(switcher, sourceToggle, newPageBtn);
  toolbar.append(filterWrap, controls);

  // Unsaved view modifications bar (appears when layout or sort differs from saved view).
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
  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "base-unsaved-reset";
  resetBtn.textContent = "Reset";
  const saveViewBtn = document.createElement("button");
  saveViewBtn.type = "button";
  saveViewBtn.className = "base-unsaved-save";
  saveViewBtn.textContent = "Save to view";
  unsavedActions.append(resetBtn, saveViewBtn);
  unsavedBar.append(unsavedLabel, unsavedActions);

  const body = document.createElement("div");
  body.className = "base-body";
  body.hidden = true;

  const status = document.createElement("p");
  status.className = "base-status";

  element.append(tabsRow, toolbar, unsavedBar, body, status);

  let currentSource = "";
  let selectedViewName: string | undefined;
  let layoutOverride: BaseViewType | undefined;
  let sortOverride: SortState;
  let filterText = "";
  let lastResponse: SuccessResponse | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  let destroyed = false;
  let draggingNoteId: string | undefined;

  if (sourceHidden) element.dataset.sourceHidden = "true";

  sourceToggle.addEventListener("mousedown", (event) => event.preventDefault());
  sourceToggle.addEventListener("click", () => {
    sourceHidden = !sourceHidden;
    element.dataset.sourceHidden = sourceHidden ? "true" : "false";
    sourceToggle.setAttribute("aria-pressed", String(!sourceHidden));
    sourceToggle.title = sourceHidden ? "Edit YAML" : "Hide YAML";
    options.onToggleSource?.(!sourceHidden);
  });

  newPageBtn.addEventListener("mousedown", (event) => event.preventDefault());
  newPageBtn.addEventListener("click", () => {
    if (options.onCreatePage === undefined) return;
    void options.onCreatePage().then(() => scheduleRun(20));
  });

  filterInput.addEventListener("input", () => {
    filterText = filterInput.value;
    clearBtn.hidden = filterText === "";
    tempBadge.hidden = filterText !== "";
    if (lastResponse !== undefined) renderResult(lastResponse);
  });

  clearBtn.addEventListener("mousedown", (event) => event.preventDefault());
  clearBtn.addEventListener("click", () => {
    filterText = "";
    filterInput.value = "";
    clearBtn.hidden = true;
    tempBadge.hidden = false;
    filterInput.focus();
    if (lastResponse !== undefined) renderResult(lastResponse);
  });

  resetBtn.addEventListener("mousedown", (event) => event.preventDefault());
  resetBtn.addEventListener("click", () => {
    layoutOverride = undefined;
    sortOverride = undefined;
    if (lastResponse !== undefined) renderResult(lastResponse);
  });

  saveViewBtn.addEventListener("mousedown", (event) => event.preventDefault());
  saveViewBtn.addEventListener("click", () => {
    if (lastResponse === undefined || options.onSaveYaml === undefined) return;
    const nextYaml = applyViewOverridesToYaml(
      currentSource,
      lastResponse.activeView.name,
      layoutOverride,
      sortOverride,
    );
    layoutOverride = undefined;
    sortOverride = undefined;
    currentSource = nextYaml;
    options.onSaveYaml(nextYaml);
    void run();
  });

  const renderStatus = (message: string, state: "empty" | "loading" | "error"): void => {
    lastResponse = undefined;
    body.replaceChildren();
    body.hidden = true;
    tabs.replaceChildren();
    switcher.replaceChildren();
    toolbar.hidden = true;
    unsavedBar.hidden = true;
    status.textContent = message;
    status.hidden = false;
    countLabel.textContent = state === "loading" ? "Loading…" : "Base";
    element.dataset.state = state;
  };

  const openPageButton = (noteId: string, label: string, className: string, withIcon = false): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    if (withIcon) button.append(createPageIcon());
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

    const displayText = cellText(cell);
    const propType: PropertyType =
      (editableKey !== null ? row.propertyTypes[editableKey] : undefined) ??
      (cell.kind === "number" ? "number" : cell.kind === "date" ? "date" : "text");

    if (canEditCell && propType === "checkbox") {
      return createCheckbox(row, col, false, editableKey);
    }

    if (!canEditCell || propType === "list" || propType === "tags" || propType === "page") {
      const span = document.createElement("span");
      span.className =
        displayText === "" ? "base-cell-empty" : cell.kind === "date" ? "base-mono-date" : "base-cell-text";
      span.textContent = displayText === "" ? "—" : displayText;
      return span;
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className =
      displayText === ""
        ? "base-cell-edit empty"
        : cell.kind === "date"
          ? "base-cell-edit base-mono-date"
          : "base-cell-edit";
    button.textContent = displayText === "" ? "—" : displayText;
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
    table.className = "base-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const col of columns) {
      const th = document.createElement("th");
      th.scope = "col";
      const sortBtn = document.createElement("button");
      sortBtn.type = "button";
      sortBtn.className = "base-sort-btn";
      const activeSort = sortOverride?.colId === col.id ? sortOverride.direction : undefined;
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
        if (sortOverride?.colId !== col.id) sortOverride = { colId: col.id, direction: "asc" };
        else if (sortOverride.direction === "asc") sortOverride = { colId: col.id, direction: "desc" };
        else sortOverride = undefined;
        if (lastResponse !== undefined) renderResult(lastResponse);
      });
      th.append(sortBtn);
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
    wrap.append(table);

    if (options.onCreatePage !== undefined && options.canEdit()) {
      const addRowBtn = document.createElement("button");
      addRowBtn.type = "button";
      addRowBtn.className = "base-new-row-btn";
      addRowBtn.textContent = "+ New page";
      addRowBtn.addEventListener("mousedown", (event) => event.preventDefault());
      addRowBtn.addEventListener("click", () => {
        void options.onCreatePage?.().then(() => scheduleRun(20));
      });
      wrap.append(addRowBtn);
    }

    return wrap;
  };

  const renderCard = (row: BaseResultRow, detailCols: readonly BaseColumnSpec[], draggable: boolean): HTMLElement => {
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

  const renderCards = (columns: readonly BaseColumnSpec[], rows: readonly BaseResultRow[]): HTMLElement => {
    const grid = document.createElement("div");
    grid.className = "base-cards";
    const detailCols = columns.filter((col) => col.id !== "file.name");
    for (const row of rows) grid.append(renderCard(row, detailCols, false));
    return grid;
  };

  const renderBoard = (
    response: SuccessResponse,
    columns: readonly BaseColumnSpec[],
    rows: readonly BaseResultRow[],
  ): HTMLElement => {
    const board = document.createElement("div");
    board.className = "base-board";

    const { groups, editableGroupKey, groupColId } = buildBoardGroups(response, columns, rows);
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
  ): HTMLElement => {
    if (layout === "board") return renderBoard(response, columns, rows);
    if (layout === "cards") return renderCards(columns, rows);
    if (layout === "list") return renderList(columns, rows);
    return renderTable(columns, rows);
  };

  const renderResult = (response: SuccessResponse): void => {
    lastResponse = response;
    toolbar.hidden = false;
    newPageBtn.hidden = options.onCreatePage === undefined || !options.canEdit();

    tabs.replaceChildren();
    for (const view of response.views) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "base-tab";
      tab.setAttribute("role", "tab");
      const active = view.name === response.activeView.name;
      tab.setAttribute("aria-selected", String(active));
      tab.dataset.active = active ? "true" : "false";
      tab.append(createLayoutIcon(view.type), document.createTextNode(view.name));
      tab.addEventListener("mousedown", (event) => event.preventDefault());
      tab.addEventListener("click", () => {
        if (selectedViewName === view.name) return;
        selectedViewName = view.name;
        layoutOverride = undefined;
        sortOverride = undefined;
        void run();
      });
      tabs.append(tab);
    }

    const activeLayout: BaseViewType = layoutOverride ?? response.activeView.type;
    const layoutDirty = layoutOverride !== undefined && layoutOverride !== response.activeView.type;
    const isDirty = layoutDirty || sortOverride !== undefined;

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
      btn.title = `${opt.label} view`;
      btn.append(createLayoutIcon(opt.id), document.createTextNode(opt.label));
      btn.addEventListener("mousedown", (event) => event.preventDefault());
      btn.addEventListener("click", () => {
        if (activeLayout === opt.id) return;
        layoutOverride = opt.id === response.activeView.type ? undefined : opt.id;
        renderResult(response);
      });
      switcher.append(btn);
    }

    if (isDirty) {
      const parts: string[] = [];
      if (layoutDirty) parts.push(`layout (${activeLayout})`);
      if (sortOverride !== undefined)
        parts.push(`sort (${sortOverride.colId} ${sortOverride.direction.toUpperCase()})`);
      unsavedText.textContent = `View ${parts.join(" & ")} modified (unsaved)`;
      saveViewBtn.hidden = options.onSaveYaml === undefined || !options.canEdit();
      unsavedBar.hidden = false;
    } else {
      unsavedBar.hidden = true;
    }

    const filteredRows = applyQuickFilter(response.rows, filterText);
    const orderedRows = applyColumnSort(filteredRows, sortOverride);

    const shown = orderedRows.length;
    const total = response.totalMatched;
    countLabel.textContent =
      shown === total ? (total === 1 ? "1 page" : `${total} pages`) : `${shown} of ${total} pages`;

    if (orderedRows.length === 0) {
      body.replaceChildren();
      body.hidden = true;
      status.textContent = filterText.trim() !== "" ? "No matching pages for filter." : "No matching pages.";
      status.hidden = false;
      element.dataset.state = "drawn";
      return;
    }

    if (activeLayout === "board") {
      body.replaceChildren(renderBoard(response, response.columns, orderedRows));
    } else if (response.groups !== undefined && sortOverride === undefined) {
      const visibleGroups = response.groups
        .map((group) => ({ label: group.label, rows: applyQuickFilter(group.rows, filterText) }))
        .filter((group) => group.rows.length > 0);
      const groupNodes = visibleGroups.map((group) => {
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
        section.append(heading, renderRowsForLayout(activeLayout, response, response.columns, group.rows));
        return section;
      });
      body.replaceChildren(...groupNodes);
    } else {
      body.replaceChildren(renderRowsForLayout(activeLayout, response, response.columns, orderedRows));
    }

    body.hidden = false;
    status.hidden = true;
    element.dataset.state = "drawn";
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
    destroy(): void {
      destroyed = true;
      latest += 1;
      if (timer !== undefined) clearTimeout(timer);
      stopWatch();
    },
  };
}

function applyViewOverridesToYaml(
  yaml: string,
  viewName: string,
  nextLayout: BaseViewType | undefined,
  nextSort: SortState,
): string {
  const lines = yaml.replace(/\r\n?/g, "\n").split("\n");
  // Locate the view block matching `name: <viewName>` (or the first `- type:` if there is only one view).
  let viewStart = -1;
  let viewEnd = lines.length;
  let firstViewStart = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*-\s+(?:type|name):/.test(line)) {
      if (firstViewStart === -1) firstViewStart = i;
      if (viewStart !== -1) {
        viewEnd = i;
        break;
      }
    }
    const nameMatch = /^\s*(?:-\s+)?name:\s*["']?(.+?)["']?\s*$/.exec(line);
    if (nameMatch !== null && nameMatch[1]?.trim() === viewName) {
      // Walk back to the `- ` line starting this view item.
      let back = i;
      while (back > 0 && !/^\s*-\s+/.test(lines[back] ?? "")) back--;
      viewStart = back;
    }
  }
  if (viewStart === -1) viewStart = firstViewStart;
  if (viewStart === -1) return yaml;

  const block = lines.slice(viewStart, viewEnd);
  const itemIndentMatch = /^(\s*)-\s+/.exec(block[0] ?? "");
  const baseIndent = itemIndentMatch?.[1] ?? "  ";
  const fieldIndent = `${baseIndent}  `;

  if (nextLayout !== undefined) {
    let replaced = false;
    for (let i = 0; i < block.length; i++) {
      const cur = block[i] ?? "";
      if (/^\s*(?:-\s+)?type:\s*/.test(cur)) {
        block[i] = cur.replace(/(type:\s*)\S+/, `$1${nextLayout}`);
        replaced = true;
        break;
      }
    }
    if (!replaced) block.splice(1, 0, `${fieldIndent}type: ${nextLayout}`);
  }

  if (nextSort !== undefined) {
    // Remove any existing `sort:` block inside this view, then append the new one.
    const cleaned: string[] = [];
    let skippingSort = false;
    let sortIndentLen = 0;
    for (const cur of block) {
      const sortMatch = /^(\s*)sort:\s*/.exec(cur);
      if (sortMatch !== null) {
        skippingSort = true;
        sortIndentLen = (sortMatch[1] ?? "").length;
        continue;
      }
      if (skippingSort) {
        const curIndent = /^(\s*)/.exec(cur)?.[1]?.length ?? 0;
        if (cur.trim() === "" || curIndent > sortIndentLen) continue;
        skippingSort = false;
      }
      cleaned.push(cur);
    }
    cleaned.push(
      `${fieldIndent}sort:`,
      `${fieldIndent}  - property: ${nextSort.colId}`,
      `${fieldIndent}    direction: ${nextSort.direction.toUpperCase()}`,
    );
    return [...lines.slice(0, viewStart), ...cleaned, ...lines.slice(viewEnd)].join("\n");
  }

  return [...lines.slice(0, viewStart), ...block, ...lines.slice(viewEnd)].join("\n");
}

function buildBoardGroups(
  response: SuccessResponse,
  columns: readonly BaseColumnSpec[],
  rows: readonly BaseResultRow[],
): { groups: BaseResultGroup[]; editableGroupKey: string | null; groupColId: string | null } {
  const explicitProp = response.groupByProperty ?? null;
  if (response.groups !== undefined && explicitProp !== null) {
    const allowedIds = new Set(rows.map((r) => r.noteId));
    const filtered = response.groups
      .map((g) => ({ label: g.label, rows: g.rows.filter((r) => allowedIds.has(r.noteId)) }))
      .filter((g) => g.rows.length > 0 || response.rows.length === rows.length);
    const editableKey =
      explicitProp.startsWith("file.") || explicitProp.startsWith("formula.") || explicitProp.startsWith("this.")
        ? null
        : explicitProp.startsWith("note.")
          ? explicitProp.slice("note.".length)
          : explicitProp;
    return { groups: filtered, editableGroupKey: editableKey, groupColId: explicitProp };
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
  const buckets = new Map<string, BaseResultRow[]>();

  for (const row of rows) {
    const label = groupColId === "file.folder" ? row.folder : cellText(row.cells[groupColId] ?? { kind: "empty" });
    let list = buckets.get(label);
    if (list === undefined) {
      list = [];
      buckets.set(label, list);
    }
    list.push(row);
  }

  const groups: BaseResultGroup[] = [...buckets.entries()]
    .sort((a, b) => {
      if (a[0] === "" && b[0] !== "") return 1;
      if (b[0] === "" && a[0] !== "") return -1;
      return a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: "base" });
    })
    .map(([label, groupRows]) => ({ label, rows: groupRows }));

  return { groups, editableGroupKey, groupColId };
}

function applyQuickFilter(rows: readonly BaseResultRow[], rawFilter: string): readonly BaseResultRow[] {
  const needle = rawFilter.trim().toLowerCase();
  if (needle === "") return rows;
  return rows.filter((row) => {
    if (row.name.toLowerCase().includes(needle) || row.folder.toLowerCase().includes(needle)) return true;
    for (const cell of Object.values(row.cells)) {
      if (cellText(cell).toLowerCase().includes(needle)) return true;
    }
    return false;
  });
}

function applyColumnSort(rows: readonly BaseResultRow[], sort: SortState): readonly BaseResultRow[] {
  if (sort === undefined) return rows;
  const { colId, direction } = sort;
  return [...rows].sort((a, b) => {
    const ca =
      colId === "file.name" ? ({ kind: "string", value: a.name } as const) : (a.cells[colId] ?? { kind: "empty" });
    const cb =
      colId === "file.name" ? ({ kind: "string", value: b.name } as const) : (b.cells[colId] ?? { kind: "empty" });
    const aEmpty = ca.kind === "empty";
    const bEmpty = cb.kind === "empty";
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    let cmp: number;
    if (ca.kind === "number" && cb.kind === "number") cmp = ca.value - cb.value;
    else if (ca.kind === "boolean" && cb.kind === "boolean") cmp = Number(ca.value) - Number(cb.value);
    else cmp = cellText(ca).localeCompare(cellText(cb), undefined, { numeric: true, sensitivity: "base" });
    return direction === "asc" ? cmp : -cmp;
  });
}

function cellText(cell: BaseCellValue): string {
  switch (cell.kind) {
    case "empty":
      return "";
    case "boolean":
      return cell.value ? "true" : "false";
    case "number":
      return String(cell.value);
    case "string":
      return cell.value;
    case "date":
      return cell.display;
    case "link":
      return cell.label;
    case "list":
      return cell.items.join(", ");
    case "error":
      return cell.message;
  }
}

function parseEditedValue(raw: string, propType: PropertyType): PropertyValue | null | "invalid" {
  if (raw === "") return null;
  if (propType === "number") {
    const num = Number(raw);
    return Number.isFinite(num) ? { type: "number", value: num } : "invalid";
  }
  if (propType === "date") {
    return { type: "date", value: raw };
  }
  return { type: "text", value: raw };
}

function createSearchIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "base-filter-icon");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.5-3.5");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function createPageIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "base-page-icon");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M4.5 2h5l3 3v8.5a.5.5 0 0 1-.5.5H4.5a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5zM9.5 2v3h3");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.35");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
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
