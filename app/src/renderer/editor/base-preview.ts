// Live Obsidian Base view (Table, Cards, or List) drawn under a ```base code block with two-way cell editing.
// Renders purely with DOM nodes (no innerHTML, no inline styles) to satisfy the strict Content-Security-Policy.
import type { PropertyType, PropertyValue } from "@jukpo/core/note-doc";
import type { BaseCellValue, BaseColumnSpec, BaseQueryResponse, BaseResultRow, BaseViewSummary } from "../../bridge";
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
  /** When false, hides the built-in Hide/Edit YAML toggle (used by standalone BaseEditor). */
  showSourceToggle?: boolean;
};

export type BasePreview = {
  readonly element: HTMLElement;
  show(source: string): void;
  refresh(): void;
  destroy(): void;
};

const settleMs = 200;

/** Creates a live Base preview panel mounted below a ```base code block. */
export function basePreview(options: BasePreviewOptions): BasePreview {
  const element = document.createElement("section");
  element.className = "base-preview";
  element.contentEditable = "false";
  element.dataset.state = "empty";
  element.setAttribute("aria-label", "Base view");

  const header = document.createElement("div");
  header.className = "base-header";

  const tabs = document.createElement("div");
  tabs.className = "base-tabs";
  tabs.setAttribute("role", "tablist");

  const meta = document.createElement("div");
  meta.className = "base-meta";

  const countLabel = document.createElement("span");
  countLabel.className = "base-count";

  const sourceToggle = document.createElement("button");
  sourceToggle.type = "button";
  sourceToggle.className = "base-source-toggle";
  sourceToggle.textContent = "Hide YAML";
  sourceToggle.setAttribute("aria-pressed", "false");

  if (options.showSourceToggle === false) {
    sourceToggle.hidden = true;
  }

  meta.append(countLabel, sourceToggle);
  header.append(tabs, meta);

  const body = document.createElement("div");
  body.className = "base-body";
  body.hidden = true;

  const status = document.createElement("p");
  status.className = "base-status";

  element.append(header, body, status);

  let currentSource = "";
  let selectedViewName: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  let destroyed = false;
  let sourceHidden = false;

  sourceToggle.addEventListener("mousedown", (event) => event.preventDefault());
  sourceToggle.addEventListener("click", () => {
    sourceHidden = !sourceHidden;
    element.dataset.sourceHidden = sourceHidden ? "true" : "false";
    sourceToggle.textContent = sourceHidden ? "Edit YAML" : "Hide YAML";
    sourceToggle.setAttribute("aria-pressed", String(sourceHidden));
  });

  const renderStatus = (message: string, state: "empty" | "loading" | "error"): void => {
    body.replaceChildren();
    body.hidden = true;
    tabs.replaceChildren();
    status.textContent = message;
    status.hidden = false;
    countLabel.textContent = state === "loading" ? "Loading…" : "Base";
    element.dataset.state = state;
  };

  const openPageButton = (noteId: string, label: string, className: string): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label || "Untitled";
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

  const buildCellContent = (row: BaseResultRow, col: BaseColumnSpec): Node => {
    const cell: BaseCellValue = row.cells[col.id] ?? { kind: "empty" };
    if (col.id === "file.name") {
      return openPageButton(row.noteId, row.name, "base-page-link");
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
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "base-checkbox";
      input.checked = cell.value;
      input.disabled = !canEditCell;
      input.setAttribute("aria-label", `${col.label} for ${row.name}`);
      if (canEditCell) {
        input.addEventListener("change", () => {
          void options
            .editProperty(row.noteId, editableKey, { type: "checkbox", value: input.checked })
            .then(() => scheduleRun(20));
        });
      }
      return input;
    }

    if (cell.kind === "link") {
      if (cell.noteId !== null) {
        return openPageButton(cell.noteId, cell.label, "base-page-link");
      }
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

    const displayText =
      cell.kind === "empty"
        ? ""
        : cell.kind === "number"
          ? String(cell.value)
          : cell.kind === "date"
            ? cell.display
            : cell.value;

    if (!canEditCell) {
      const span = document.createElement("span");
      span.className = displayText === "" ? "base-cell-empty" : "base-cell-text";
      span.textContent = displayText === "" ? "—" : displayText;
      return span;
    }

    const propType: PropertyType =
      row.propertyTypes[editableKey] ?? (cell.kind === "number" ? "number" : cell.kind === "date" ? "date" : "text");

    if (propType === "checkbox") {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "base-checkbox";
      input.checked = false;
      input.setAttribute("aria-label", `${col.label} for ${row.name}`);
      input.addEventListener("change", () => {
        void options
          .editProperty(row.noteId, editableKey, { type: "checkbox", value: input.checked })
          .then(() => scheduleRun(20));
      });
      return input;
    }

    if (propType === "list" || propType === "tags" || propType === "page") {
      const span = document.createElement("span");
      span.className = displayText === "" ? "base-cell-empty" : "base-cell-text";
      span.textContent = displayText === "" ? "—" : displayText;
      return span;
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = displayText === "" ? "base-cell-edit empty" : "base-cell-edit";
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
        void options.editProperty(row.noteId, editableKey, next).then(() => scheduleRun(20));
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
      th.textContent = col.label;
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
    return wrap;
  };

  const renderCards = (columns: readonly BaseColumnSpec[], rows: readonly BaseResultRow[]): HTMLElement => {
    const grid = document.createElement("div");
    grid.className = "base-cards";
    const detailCols = columns.filter((col) => col.id !== "file.name");

    for (const row of rows) {
      const card = document.createElement("article");
      card.className = "base-card";

      const title = document.createElement("div");
      title.className = "base-card-title";
      title.append(openPageButton(row.noteId, row.name, "base-page-link"));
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

      grid.append(card);
    }
    return grid;
  };

  const renderList = (columns: readonly BaseColumnSpec[], rows: readonly BaseResultRow[]): HTMLElement => {
    const ul = document.createElement("ul");
    ul.className = "base-list";
    const detailCols = columns.filter((col) => col.id !== "file.name");

    for (const row of rows) {
      const li = document.createElement("li");
      li.className = "base-list-item";
      li.append(openPageButton(row.noteId, row.name, "base-page-link"));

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
    return ul;
  };

  const renderRowsForView = (
    view: BaseViewSummary,
    columns: readonly BaseColumnSpec[],
    rows: readonly BaseResultRow[],
  ): HTMLElement => {
    if (view.type === "cards") return renderCards(columns, rows);
    if (view.type === "list") return renderList(columns, rows);
    return renderTable(columns, rows);
  };

  const renderResult = (response: Extract<BaseQueryResponse, { ok: true }>): void => {
    tabs.replaceChildren();
    for (const view of response.views) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "base-tab";
      tab.setAttribute("role", "tab");
      const active = view.name === response.activeView.name;
      tab.setAttribute("aria-selected", String(active));
      tab.dataset.active = active ? "true" : "false";
      tab.textContent = view.name;
      tab.addEventListener("mousedown", (event) => event.preventDefault());
      tab.addEventListener("click", () => {
        if (selectedViewName === view.name) return;
        selectedViewName = view.name;
        void run();
      });
      tabs.append(tab);
    }

    const shown = response.rows.length;
    const total = response.totalMatched;
    countLabel.textContent =
      shown === total ? (total === 1 ? "1 page" : `${total} pages`) : `${shown} of ${total} pages`;

    if (response.rows.length === 0) {
      body.replaceChildren();
      body.hidden = true;
      status.textContent = "No matching pages.";
      status.hidden = false;
      element.dataset.state = "drawn";
      return;
    }

    if (response.groups !== undefined) {
      const groupNodes = response.groups.map((group) => {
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
        section.append(heading, renderRowsForView(response.activeView, response.columns, group.rows));
        return section;
      });
      body.replaceChildren(...groupNodes);
    } else {
      body.replaceChildren(renderRowsForView(response.activeView, response.columns, response.rows));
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
