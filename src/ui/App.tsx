/**
 * The skeleton's one screen: shows the record folder's summary and the list of
 * Spaces, with a way to make one, to prove the whole path (UI, core, port,
 * adapter, disk). The UI knows the core, never the platform: it builds the core
 * once from the port the preload supplies.
 *
 * The summary is read before the record is opened, because opening a new
 * record writes its marker file into the folder.
 */
import { useCallback, useEffect, useState } from "react";
import { createCore, type HomeSummary, type LearningRecord, type SpaceEntry } from "../core";
import { Diagnostics } from "./Diagnostics";

const core = createCore(window.jukpo);
/** Set by main.ts for an unpackaged app started with JUKPO_DIAGNOSTICS=1; a packaged app is never told. */
const showDiagnostics = new URLSearchParams(window.location.search).has("diagnostics");

type State =
  | { status: "loading" }
  | { status: "ready"; summary: HomeSummary; record: LearningRecord; spaces: SpaceEntry[] }
  | { status: "failed"; message: string };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const summary = await core.homeSummary();
      const record = await core.openRecord();
      setState({ status: "ready", summary, record, spaces: await record.spaces() });
    })().catch((e: unknown) => setState({ status: "failed", message: messageOf(e) }));
  }, []);

  const create = useCallback(async () => {
    if (state.status !== "ready" || title.trim() === "") return;
    try {
      await state.record.createSpace({ title: title.trim() });
      setTitle("");
      setError(null);
      setState({ ...state, spaces: await state.record.spaces() });
    } catch (e) {
      setError(messageOf(e));
    }
  }, [state, title]);

  return (
    <main>
      <h1>Jukpo</h1>
      <p data-testid="home-summary">
        {state.status === "loading" && "Reading the record folder…"}
        {state.status === "ready" && state.summary.text}
        {state.status === "failed" && `Could not read the record folder: ${state.message}`}
      </p>
      {state.status === "ready" && (
        <>
          <h2>Spaces</h2>
          <ul data-testid="spaces">
            {state.spaces
              .filter((s) => s.status === "live")
              .map((s) => (
                <li key={s.id}>{s.title}</li>
              ))}
          </ul>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <input aria-label="Space title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Name a new Space" />
            <button type="submit" disabled={state.record.readOnly}>
              Create Space
            </button>
          </form>
          {error && <p role="alert">{error}</p>}
        </>
      )}
      {showDiagnostics && <Diagnostics models={core.models} />}
    </main>
  );
}
