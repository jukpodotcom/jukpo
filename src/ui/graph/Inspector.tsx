/**
 * The inspector: what the Space graph says about the selected idea: its name,
 * its area, the sentence and key points it was drafted with, what it builds on
 * and what builds on it, and its bridges (which the learner keeps or dismisses).
 * "Open in its area" goes to the area on the Space's page.
 */
import { Check, X } from "lucide-react";
import type { IdeaId, IdeaView, SpaceBridge, SpaceView } from "../../core";
import { Button } from "../components/Button";
import { useWorkspace } from "../workspace";

const KIND = { fact: "Fact", concept: "Concept", procedure: "Procedure", viewpoint: "Viewpoint" } as const;

export function Inspector({ view, idea, onSelect, onOpenArea }: { view: SpaceView; idea: IdeaId | null; onSelect(id: IdeaId): void; onOpenArea(area: string): void }) {
  const ws = useWorkspace();
  const all = view.state.areas.flatMap((area) => area.ideas.map((i) => ({ idea: i, area })));
  const found = all.find((x) => x.idea.id === idea);
  if (!found) {
    return (
      <aside aria-label="Idea" data-testid="inspector" className="rounded-panel border border-line bg-panel p-4 text-sm text-soft">
        Choose an idea in the graph to see its key points and bridges.
      </aside>
    );
  }
  const { idea: i, area } = found;
  const title = (id: string) => all.find((x) => x.idea.id === id)?.idea.title ?? "an idea elsewhere";
  const buildsOn: IdeaView["id"][] = i.buildsOn;
  const builtOnBy = all.filter((x) => x.idea.buildsOn.includes(i.id)).map((x) => x.idea.id);
  const bridges: SpaceBridge[] = view.bridges.filter((b) => b.state !== "dismissed" && b.mine === i.id);

  const link = (id: IdeaId) => (
    <button type="button" className="text-sage-ink underline-offset-2 hover:underline" onClick={() => onSelect(id)}>
      {title(id)}
    </button>
  );

  return (
    <aside aria-label="Idea" data-testid="inspector" className="flex flex-col gap-4 rounded-panel border border-line bg-panel p-4 text-sm">
      <div>
        <div className="text-xs uppercase tracking-wide text-faint">{KIND[i.kind]}</div>
        <h3 data-testid="inspector-title" className="mt-0.5 text-base font-semibold">
          {i.title}
        </h3>
        <div className="mt-1 text-soft">
          In <span data-testid="inspector-area">{area.title}</span>
        </div>
        {i.afterThis && <p className="mt-2 text-soft">{i.afterThis}</p>}
      </div>

      <section aria-label="Key points">
        <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-faint">Key points</h4>
        {i.keyPoints.length === 0 ? (
          <p className="text-faint">None yet.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-4">
            {i.keyPoints.map((k) => (
              <li key={k.id}>{k.text}</li>
            ))}
          </ul>
        )}
      </section>

      {(buildsOn.length > 0 || builtOnBy.length > 0) && (
        <section aria-label="Builds on">
          {buildsOn.length > 0 && (
            <p>
              <span className="text-faint">Builds on </span>
              {buildsOn.map((id, n) => (
                <span key={id}>
                  {n > 0 && ", "}
                  {link(id)}
                </span>
              ))}
            </p>
          )}
          {builtOnBy.length > 0 && (
            <p>
              <span className="text-faint">Needed by </span>
              {builtOnBy.map((id, n) => (
                <span key={id}>
                  {n > 0 && ", "}
                  {link(id)}
                </span>
              ))}
            </p>
          )}
        </section>
      )}

      <section aria-label="Bridges">
        <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-faint">Bridges</h4>
        {bridges.length === 0 ? (
          <p className="text-faint">None.</p>
        ) : (
          <ul className="space-y-2">
            {bridges.map((b) => (
              <li key={b.id} data-bridge={b.id} data-state={b.state} className="rounded-row border border-line p-2">
                <div>
                  <button type="button" data-bridge-to={b.other.space} className="text-sage-ink underline-offset-2 hover:underline" onClick={() => ws.go({ page: "space", space: b.other.space, idea: b.other.idea })}>
                    {b.other.title}
                  </button>
                  <span className="text-faint"> — in {b.other.spaceTitle}</span>
                </div>
                <p className="mt-0.5 text-soft">{b.sentence}</p>
                <div className="mt-1.5 flex items-center gap-2 text-xs">
                  {b.state === "suggested" && (
                    <>
                      <span className="text-faint">Suggested</span>
                      <Button className="h-6 px-2 text-xs" onClick={() => void ws.setBridge(b.id, { state: "kept" })}>
                        <Check className="size-3.5" /> Keep
                      </Button>
                    </>
                  )}
                  {b.state === "kept" && <span className="text-sage-ink">Kept</span>}
                  <Button variant="quiet" className="h-6 px-2 text-xs" onClick={() => void ws.setBridge(b.id, { state: "dismissed" })}>
                    <X className="size-3.5" /> Dismiss
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Button onClick={() => onOpenArea(area.id)}>Open in its area</Button>
    </aside>
  );
}
