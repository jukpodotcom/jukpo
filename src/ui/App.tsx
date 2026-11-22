/**
 * The skeleton's one screen: asks the core for the home folder's summary and
 * shows it. The UI knows the core, never the platform: it builds the core
 * once from the port the preload supplies.
 */
import { useEffect, useState } from "react";
import { createCore, type HomeSummary } from "../core";

const core = createCore(window.jukpo);

type State = { status: "loading" } | { status: "ready"; summary: HomeSummary } | { status: "failed"; message: string };

export function App() {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    core.homeSummary().then(
      (summary) => setState({ status: "ready", summary }),
      (e: unknown) => setState({ status: "failed", message: e instanceof Error ? e.message : String(e) }),
    );
  }, []);

  return (
    <main>
      <h1>Jukpo</h1>
      <p data-testid="home-summary">
        {state.status === "loading" && "Reading the home folder…"}
        {state.status === "ready" && state.summary.text}
        {state.status === "failed" && `Could not read the home folder: ${state.message}`}
      </p>
    </main>
  );
}
