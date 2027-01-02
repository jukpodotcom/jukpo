// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import type { BaseQueryResponse } from "../../bridge";
import { basePreview } from "./base-preview";

afterEach(() => {
  vi.useRealTimers();
});

describe("basePreview", () => {
  test("renders Table, switches to Cards and List views, opens Pages, and edits cells two-way", async () => {
    vi.useFakeTimers();
    const opened: string[] = [];
    const edits: { noteId: string; key: string; value: unknown }[] = [];

    const makeResponse = (viewName = "Table"): BaseQueryResponse => ({
      ok: true,
      views: [
        { name: "Table", type: "table" },
        { name: "Cards", type: "cards" },
        { name: "List", type: "list" },
      ],
      activeView:
        viewName === "Cards"
          ? { name: "Cards", type: "cards" }
          : viewName === "List"
            ? { name: "List", type: "list" }
            : { name: "Table", type: "table" },
      columns: [
        { id: "file.name", label: "Page", editableKey: null },
        { id: "done", label: "done", editableKey: "done" },
        { id: "status", label: "status", editableKey: "status" },
      ],
      rows: [
        {
          noteId: "n1",
          name: "Alpha Spec",
          folder: "Projects",
          cells: {
            "file.name": { kind: "string", value: "Alpha Spec" },
            done: { kind: "boolean", value: false },
            status: { kind: "string", value: "Open" },
          },
          propertyTypes: { done: "checkbox", status: "text" },
        },
      ],
      totalMatched: 1,
    });

    const query = vi.fn(async (_source: string, viewName?: string) => makeResponse(viewName));
    const preview = basePreview({
      query,
      open: (noteId) => opened.push(noteId),
      canEdit: () => true,
      editProperty: async (noteId, key, value) => {
        edits.push({ noteId, key, value });
      },
      watchChanges: () => () => {},
    });

    preview.show("views:\n  - type: table\n    name: Table\n");
    await vi.advanceTimersByTimeAsync(250);

    expect(preview.element.dataset.state).toBe("drawn");
    expect(preview.element.querySelector("table.base-table")).not.toBeNull();

    // Clicking Page name opens the note.
    const pageLink = preview.element.querySelector("button.base-page-link");
    expect(pageLink?.textContent).toBe("Alpha Spec");
    pageLink?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(opened).toEqual(["n1"]);

    // Toggling checkbox writes back to the Page's property.
    const checkbox = preview.element.querySelector("input.base-checkbox");
    expect(checkbox instanceof HTMLInputElement).toBe(true);
    if (checkbox instanceof HTMLInputElement) {
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    }
    await vi.advanceTimersByTimeAsync(50);
    expect(edits[0]).toEqual({ noteId: "n1", key: "done", value: { type: "checkbox", value: true } });

    // Clicking an editable text cell opens an input and commits on Enter.
    const editBtn = preview.element.querySelector("button.base-cell-edit");
    editBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const input = preview.element.querySelector("input.base-cell-input");
    expect(input instanceof HTMLInputElement).toBe(true);
    if (input instanceof HTMLInputElement) {
      input.value = "Done";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }
    await vi.advanceTimersByTimeAsync(50);
    expect(edits[1]).toEqual({ noteId: "n1", key: "status", value: { type: "text", value: "Done" } });

    // Switching view tabs renders Cards and List layouts.
    const tabs = [...preview.element.querySelectorAll("button.base-tab")];
    tabs[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(10);
    expect(preview.element.querySelector(".base-cards")).not.toBeNull();

    const listTabs = [...preview.element.querySelectorAll("button.base-tab")];
    listTabs[2]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(10);
    expect(preview.element.querySelector("ul.base-list")).not.toBeNull();

    preview.destroy();
  });

  test("shows structured YAML errors without throwing", async () => {
    vi.useFakeTimers();
    const preview = basePreview({
      query: async () => ({ ok: false, errors: ["Line 1: Bad YAML"] }),
      open: () => {},
      canEdit: () => false,
      editProperty: async () => {},
      watchChanges: () => () => {},
    });

    preview.show("bad: [");
    await vi.advanceTimersByTimeAsync(250);

    expect(preview.element.dataset.state).toBe("error");
    expect(preview.element.querySelector(".base-status")?.textContent).toContain("Line 1: Bad YAML");
    preview.destroy();
  });

  test("switches Table/Board/Cards/List via quick layout switcher, sorts columns, and filters live", async () => {
    vi.useFakeTimers();
    const response: BaseQueryResponse = {
      ok: true,
      views: [{ name: "All Pages", type: "table" }],
      activeView: { name: "All Pages", type: "table" },
      columns: [
        { id: "file.name", label: "Page", editableKey: null },
        { id: "status", label: "status", editableKey: "status" },
        { id: "priority", label: "priority", editableKey: "priority" },
      ],
      rows: [
        {
          noteId: "n1",
          name: "Beta",
          folder: "Work",
          cells: {
            "file.name": { kind: "string", value: "Beta" },
            status: { kind: "string", value: "Doing" },
            priority: { kind: "number", value: 2 },
          },
          propertyTypes: { status: "text", priority: "number" },
        },
        {
          noteId: "n2",
          name: "Alpha",
          folder: "Work",
          cells: {
            "file.name": { kind: "string", value: "Alpha" },
            status: { kind: "string", value: "Todo" },
            priority: { kind: "number", value: 5 },
          },
          propertyTypes: { status: "text", priority: "number" },
        },
      ],
      groupByProperty: null,
      totalMatched: 2,
    };

    const savedYaml: string[] = [];
    const preview = basePreview({
      query: async () => response,
      open: () => {},
      canEdit: () => true,
      editProperty: async () => {},
      watchChanges: () => () => {},
      onSaveYaml: (next) => savedYaml.push(next),
    });

    preview.show("views:\n  - type: table\n    name: All Pages\n");
    await vi.advanceTimersByTimeAsync(250);

    // Click Page header to sort ascending (Alpha before Beta) and show unsaved bar.
    const sortButtons = [...preview.element.querySelectorAll("button.base-sort-btn")];
    sortButtons[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const sortedNames = [...preview.element.querySelectorAll("tbody button.base-page-link")].map(
      (el) => el.textContent,
    );
    expect(sortedNames).toEqual(["Alpha", "Beta"]);
    const unsavedBar = preview.element.querySelector(".base-unsaved-bar");
    expect(unsavedBar instanceof HTMLElement && !unsavedBar.hidden).toBe(true);

    // Quick display switcher flips directly to Board without re-querying YAML.
    const layoutBtns = [...preview.element.querySelectorAll("button.base-layout-btn")];
    expect(layoutBtns.map((b) => b.getAttribute("aria-label"))).toEqual(["Table", "Board", "Cards", "List"]);
    layoutBtns[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(preview.element.querySelector(".base-board")).not.toBeNull();
    const colHeads = [...preview.element.querySelectorAll(".base-board-col-head span:first-child")].map(
      (el) => el.textContent,
    );
    expect(colHeads).toEqual(["Doing", "Todo"]);

    // Save to view writes updated type and sort back to YAML.
    preview.element
      .querySelector("button.base-unsaved-save")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(savedYaml[0]).toContain("type: board");
    expect(savedYaml[0]).toContain("property: file.name");

    // Quick filter narrows visible rows live.
    const filterInput = preview.element.querySelector("input.base-filter-input");
    expect(filterInput instanceof HTMLInputElement).toBe(true);
    if (filterInput instanceof HTMLInputElement) {
      filterInput.value = "alpha";
      filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(preview.element.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(preview.element.querySelector(".base-count")?.textContent).toBe("1 of 2 pages");

    preview.destroy();
  });

  test("supports Filter/Group/Properties popovers, Save as new, and compact 4-row limit", async () => {
    vi.useFakeTimers();
    const rows = [1, 2, 3, 4, 5].map((i) => ({
      noteId: `n${i}`,
      name: `Page ${i}`,
      folder: i % 2 === 0 ? "Design" : "Engineering",
      cells: {
        "file.name": { kind: "string" as const, value: `Page ${i}` },
        status: { kind: "string" as const, value: i === 1 ? "Done" : "In Progress" },
      },
      propertyTypes: { status: "text" as const },
    }));

    const response: BaseQueryResponse = {
      ok: true,
      views: [{ name: "All", type: "table" }],
      activeView: { name: "All", type: "table" },
      columns: [
        { id: "file.name", label: "Name", editableKey: null },
        { id: "status", label: "Status", editableKey: "status" },
      ],
      rows,
      groupByProperty: null,
      totalMatched: rows.length,
    };

    const savedYaml: string[] = [];
    const preview = basePreview({
      query: async () => response,
      open: () => {},
      canEdit: () => true,
      editProperty: async () => {},
      watchChanges: () => () => {},
      onSaveYaml: (next) => savedYaml.push(next),
      rowLimit: 4,
    });

    preview.show("views:\n  - type: table\n    name: All\n");
    await vi.advanceTimersByTimeAsync(250);

    // Compact mode limits initial display to 4 rows with an expand toggle.
    expect(preview.element.querySelectorAll("tbody tr")).toHaveLength(4);
    const expandBtn = preview.element.querySelector("button.base-inline-expand-link");
    expect(expandBtn?.textContent).toContain("Show all 5 pages");
    expandBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(preview.element.querySelectorAll("tbody tr")).toHaveLength(5);

    // Filter popover adds a rule and renders an active filter chip.
    const filterBtn = preview.element.querySelector('button[aria-label="Filter"]');
    filterBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const popover = document.body.querySelector(".base-popover");
    popover?.querySelector("button.base-popover-add")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const valInput = popover?.querySelector("input.base-field-input");
    if (valInput instanceof HTMLInputElement) {
      valInput.value = "Done";
      valInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(preview.element.querySelectorAll(".base-filter-chip")).toHaveLength(1);
    expect(preview.element.querySelectorAll("tbody tr")).toHaveLength(1);

    // Save as new appends a second view to YAML via the prompt modal.
    preview.element
      .querySelector("button.base-unsaved-secondary")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const promptInput = document.body.querySelector(".base-prompt-card input");
    if (promptInput instanceof HTMLInputElement) {
      promptInput.value = "Done Items";
    }
    document.body
      .querySelector(".base-prompt-card button.base-new-page-btn")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(savedYaml[0]).toContain("name: Done Items");
    expect(savedYaml[0]).toContain('status.contains("Done")');

    // Clicking the active view tab turns its label into an inline rename input.
    const activeTab = preview.element.querySelector('button.base-tab[data-active="true"]');
    activeTab?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const renameInput = activeTab?.querySelector("input.base-tab-rename-input");
    expect(renameInput instanceof HTMLInputElement).toBe(true);
    if (renameInput instanceof HTMLInputElement) {
      renameInput.value = "Renamed View";
      renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }
    expect(savedYaml[1]).toContain("name: Renamed View");

    // "+" button is always present next to the view tabs.
    expect(preview.element.querySelector('button[aria-label="New view"]')).not.toBeNull();

    // Properties popover includes "+ Add formula" which persists to top-level `formulas:`.
    preview.element
      .querySelector('button[aria-label="Properties"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.body
      .querySelector(".base-popover button.base-popover-add")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const fName = document.body.querySelector('input[aria-label="Formula name"]');
    const fExpr = document.body.querySelector('input[aria-label="Formula expression"]');
    if (fName instanceof HTMLInputElement && fExpr instanceof HTMLInputElement) {
      fName.value = "badge";
      fExpr.value = 'if(status == "Done", "ok", "open")';
    }
    document.body
      .querySelector(".base-prompt-card button.base-new-page-btn")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(savedYaml[2]).toContain("formulas:");
    expect(savedYaml[2]).toContain('badge: \'if(status == "Done", "ok", "open")\'');

    // Clicking a Table summary cell computes a live summary and persists `summaries:` on Save to view.
    const sumBtn = preview.element.querySelector('button[aria-label="Summary for Status"]');
    sumBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const uniqueOpt = [...document.body.querySelectorAll(".base-popover button.base-popover-option")].find((b) =>
      b.textContent?.includes("Unique"),
    );
    uniqueOpt?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(preview.element.querySelector('button[aria-label="Summary for Status"]')?.textContent).toBe("Unique 2");
    preview.element
      .querySelector("button.base-unsaved-save")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(savedYaml[3]).toContain("summaries:");
    expect(savedYaml[3]).toContain("status: Unique");

    // Multi-column sort popover adds multiple sort rules and persists all of them.
    preview.element
      .querySelector('button[aria-label="Sort"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.body
      .querySelector(".base-popover button.base-popover-add")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.body
      .querySelector(".base-popover button.base-popover-add")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.body.querySelectorAll(".base-popover .base-rule-row")).toHaveLength(2);
    preview.element
      .querySelector("button.base-unsaved-save")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(savedYaml[4]).toContain("property: file.name");
    expect(savedYaml[4]).toContain("property: status");

    // Copy CSV button is rendered in the footer.
    expect(preview.element.querySelector(".base-inline-footer")?.textContent).toContain("Copy CSV");

    preview.destroy();
  });
});
