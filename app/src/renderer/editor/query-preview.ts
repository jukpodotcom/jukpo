// Live search results drawn under a ```query code block, kept in step with the query text and Space edits.
// Renders HighlightedText runs with DOM nodes (no innerHTML, no inline styles) to satisfy the strict CSP.
import type { HighlightedText, SearchResult } from "../../bridge";
import { openModeForEvent, type OpenMode } from "../tabs";

/** Search and navigation hooks a ```query code block needs from its workspace. */
export type QueryOptions = {
  /** Runs a full-text search in the active Space for `query`. */
  search: (query: string) => Promise<readonly SearchResult[]>;
  /** Opens a matched Page in the current pane or a new tab. */
  open: (noteId: string, mode: OpenMode) => void;
  /** Subscribes to Space/Page changes that should re-run the query; returns an unsubscribe callback. */
  watchChanges: (refresh: () => void) => () => void;
};

/** The live results panel under one ```query code block. */
export type QueryPreview = {
  /** Container mounted below `<pre>`; `data-state` is "empty", "loading", "drawn", or "error". */
  readonly element: HTMLElement;
  /** Runs the query in `source`, debounced across rapid edits. */
  show(source: string): void;
  /** Re-runs the current query immediately (e.g., after a Space change). */
  refresh(): void;
  destroy(): void;
};

const settleMs = 200;

function appendHighlighted(target: HTMLElement, runs: HighlightedText, fallback?: string): void {
  if (runs.length === 0) {
    if (fallback !== undefined) target.append(document.createTextNode(fallback));
    return;
  }
  for (const run of runs) {
    if (run.match) {
      const mark = document.createElement("mark");
      mark.textContent = run.text;
      target.append(mark);
    } else {
      target.append(document.createTextNode(run.text));
    }
  }
}

/** Creates a live query preview panel that stays silent until `show` gives it query text. */
export function queryPreview(options: QueryOptions): QueryPreview {
  const element = document.createElement("section");
  element.className = "query-preview";
  element.contentEditable = "false";
  element.dataset.state = "empty";
  element.setAttribute("aria-label", "Query results");

  const header = document.createElement("div");
  header.className = "query-header";
  const countLabel = document.createElement("span");
  countLabel.className = "query-count";
  header.append(countLabel);

  const list = document.createElement("ul");
  list.className = "query-results";
  list.hidden = true;

  const status = document.createElement("p");
  status.className = "query-status";

  element.append(header, list, status);

  let currentQuery = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  let destroyed = false;

  const renderEmpty = (message: string, state: "empty" | "error" | "loading"): void => {
    list.replaceChildren();
    list.hidden = true;
    status.textContent = message;
    status.hidden = false;
    countLabel.textContent = state === "loading" ? "Searching…" : "Query";
    element.dataset.state = state;
  };

  const renderResults = (results: readonly SearchResult[]): void => {
    if (results.length === 0) {
      countLabel.textContent = "0 results";
      list.replaceChildren();
      list.hidden = true;
      status.textContent = "No matching pages.";
      status.hidden = false;
      element.dataset.state = "drawn";
      return;
    }
    countLabel.textContent = results.length === 1 ? "1 result" : `${results.length} results`;
    const items = results.map((result) => {
      const li = document.createElement("li");
      li.className = "query-result-item";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "query-result";

      const title = document.createElement("span");
      title.className = "query-result-title";
      appendHighlighted(title, result.title, "Untitled");
      button.append(title);

      if (result.folderPath.length > 0) {
        const path = document.createElement("span");
        path.className = "query-result-path";
        path.textContent = result.folderPath.join(" / ");
        button.append(path);
      }

      if (result.snippet.length > 0) {
        const snippet = document.createElement("span");
        snippet.className = "query-result-snippet";
        appendHighlighted(snippet, result.snippet);
        button.append(snippet);
      }

      const openResult = (event: MouseEvent) => {
        event.preventDefault();
        options.open(result.noteId, openModeForEvent(event));
      };
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", openResult);
      button.addEventListener("auxclick", (event) => {
        if (event.button === 1) openResult(event);
      });

      li.append(button);
      return li;
    });
    list.replaceChildren(...items);
    list.hidden = false;
    status.hidden = true;
    element.dataset.state = "drawn";
  };

  const run = async (): Promise<void> => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (destroyed) return;
    const trimmed = currentQuery.trim();
    if (trimmed === "") {
      latest += 1;
      renderEmpty("Type a search query above.", "empty");
      return;
    }
    const asked = ++latest;
    if (element.dataset.state === "empty") renderEmpty("Searching…", "loading");
    try {
      const results = await options.search(trimmed);
      if (asked !== latest || destroyed) return;
      renderResults(results);
    } catch (error) {
      if (asked !== latest || destroyed) return;
      const reason = error instanceof Error ? error.message : String(error);
      renderEmpty(`Query error: ${reason.split("\n", 1)[0] ?? "Search failed"}`, "error");
    }
  };

  const scheduleRun = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void run(), settleMs);
  };

  const stopWatch = options.watchChanges(() => {
    if (destroyed || currentQuery.trim() === "") return;
    scheduleRun();
  });

  renderEmpty("Type a search query above.", "empty");

  return {
    element,
    show(source: string): void {
      if (destroyed) return;
      const trimmed = source.trim();
      const changed = trimmed !== currentQuery.trim();
      currentQuery = source;
      if (trimmed === "") {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        latest += 1;
        renderEmpty("Type a search query above.", "empty");
        return;
      }
      if (!changed && (element.dataset.state !== "empty" || timer !== undefined)) return;
      scheduleRun();
    },
    refresh(): void {
      if (destroyed || currentQuery.trim() === "") return;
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
