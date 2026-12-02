/**
 * A page of the screens' own: the tutor's settled thinking ("Thought for 12 s") as it sits in the reply, drawn by the
 * real ThinkingNotes with the window's theme, on a stand-in workspace that holds only whether the panel is open. The
 * real window shows it only once the tutor's reply passes `settled`; until then this is where it is seen.
 * `?open` opens the panel; `data-theme` follows the colour scheme the window is told.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Workspace } from "../../../src/core";
import { WorkspaceProvider } from "../../../src/ui/app/workspace";
import { ThinkingNotes } from "../../../src/ui/components/ThinkingNotes";
import { Prose } from "../../../src/ui/content/prose/Prose";
import "./fixture.css";

const THOUGHTS =
  "They ask why only the neighbour loses keys. " +
  "The ring orders the nodes by hash; a new node " +
  "takes the arc just before it, so the keys " +
  "on that arc move from the next node and no " +
  "other. I will say it with the clock-face picture " +
  "they already have, then the one-line rule.";
const REPLY =
  "Picture the ring as a clock face. Each " +
  "node sits at one hour, and each key " +
  "belongs to the first node clockwise from " +
  "it.\n\nA new node lands between two " +
  "others and takes only the keys on the arc just before it, which were the " +
  "next node's. Every other key still finds " +
  "the same node, so nothing else moves.";

document.documentElement.dataset["theme"] = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";

let snapshot = { appearance: { thinkingOpen: new URLSearchParams(location.search).has("open") } };
const listeners = new Set<() => void>();
const workspace = {
  subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
  snapshot: () => snapshot,
  setAppearance: (patch: { thinkingOpen: boolean }) => {
    snapshot = { appearance: { ...snapshot.appearance, ...patch } };
    for (const l of listeners) l();
  },
} as unknown as Workspace;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WorkspaceProvider workspace={workspace}>
      <main className="h-screen bg-page text-ink">
        <div className="mx-auto flex w-full max-w-[var(--content-width)] flex-col gap-5 px-8 pt-7">
          <section
            aria-label="Ask about this idea"
            data-testid="tutor"
            className="flex flex-col gap-3 rounded-panel border border-line bg-card p-4 shadow-card"
          >
            <div data-testid="tutor-reply" className="flex flex-col gap-2">
              <p className="text-small text-faint">You asked: Why does only the neighbour lose keys?</p>
              <ThinkingNotes thoughts={THOUGHTS} settled={{ seconds: 12 }} />
              <Prose text={REPLY} />
            </div>
          </section>
        </div>
      </main>
    </WorkspaceProvider>
  </StrictMode>,
);
