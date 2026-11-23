/**
 * The Space's areas, each with its state: not opened, being opened (its ideas
 * arriving, with Stop), failed (why, with Retry), or opened with its ideas.
 * Opening is the model's job; what shows while it works is the workspace's
 * (`snapshot().work.opening`), so leaving the page and coming back finds the
 * draft still arriving.
 */
import { Loader2, RotateCcw, Square } from "lucide-react";
import type { AreaId, AreaView, SpaceView } from "../../core";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { ModelLink } from "./NewSpaceDialog";
import { useWork, useWorkspace } from "../workspace";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function AreasList({ view, focus, onIdea }: { view: SpaceView; focus: string | null; onIdea(idea: string): void }) {
  const { state } = view;
  const opened = state.areas.filter((a) => a.ideas.length > 0).length;
  if (state.areas.length === 0) return <p className="text-sm text-soft">This Space has no areas yet.</p>;
  return (
    <div>
      <p className="mb-3 text-sm text-soft" data-testid="areas-summary">
        {plural(state.areas.length, "area")} · {opened} opened
      </p>
      <ol aria-label="Areas" className="flex flex-col gap-2">
        {state.areas.map((area) => (
          <AreaRow key={area.id} space={state.id} area={area} focused={focus === area.id} onIdea={onIdea} />
        ))}
      </ol>
    </div>
  );
}

function AreaRow({ space, area, focused, onIdea }: { space: SpaceView["state"]["id"]; area: AreaView; focused: boolean; onIdea(idea: string): void }) {
  const ws = useWorkspace();
  const job = useWork().opening[area.id];
  const id = area.id as AreaId;
  const isOpened = area.ideas.length > 0;
  return (
    <li
      data-area={area.id}
      data-state={job ? job.phase : isOpened ? "opened" : "closed"}
      ref={(el) => {
        if (focused && el) el.scrollIntoView?.({ block: "nearest" });
      }}
      className={cx("rounded-panel border bg-panel p-3", focused ? "border-sage" : "border-line")}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">{area.title}</h3>
          {area.afterThis && <p className="mt-0.5 text-sm text-soft">{area.afterThis}</p>}
          <p data-testid="area-status" className="mt-1 text-xs text-faint">
            {job?.phase === "queued" ? "Waiting for the area before it…" : job?.phase === "drafting" ? "Drafting its ideas…" : job?.phase === "writing" ? "Saving its ideas…" : job?.phase === "failed" ? "Could not be opened" : isOpened ? plural(area.ideas.length, "idea") : "Not opened"}
          </p>
        </div>
        {area.id !== "unsorted" && !isOpened && !job && (
          <Button variant="primary" onClick={() => void ws.work.openArea(space, id)}>
            Open area
          </Button>
        )}
        {(job?.phase === "drafting" || job?.phase === "queued") && (
          <Button aria-label="Stop" onClick={() => ws.work.stopOpening(id)}>
            <Square className="size-3.5" /> Stop
          </Button>
        )}
        {job?.phase === "writing" && <Loader2 className="size-4 animate-spin text-faint" aria-hidden="true" />}
        {job?.phase === "failed" && (
          <Button onClick={() => void ws.work.openArea(space, id)}>
            <RotateCcw className="size-3.5" /> Retry
          </Button>
        )}
      </div>
      {job?.phase === "failed" && job.error && (
        <p role="alert" data-testid="area-error" className="mt-2 text-sm text-danger">
          {job.error.message} <ModelLink error={job.error} />
        </p>
      )}
      {job && job.ideas.length > 0 && (
        <ul aria-label="Ideas arriving" className="mt-2 flex flex-col gap-1 border-t border-line pt-2 text-sm">
          {job.ideas.map((i, n) => (
            <li key={n} data-arriving-idea="" className="text-soft">
              <span className="text-ink">{i.title}</span>
              {i.afterThis && <span> — {i.afterThis}</span>}
            </li>
          ))}
        </ul>
      )}
      {!job && isOpened && (
        <ul aria-label="Ideas" className="mt-2 flex flex-wrap gap-1.5 border-t border-line pt-2">
          {area.ideas.map((i) => (
            <li key={i.id}>
              <button type="button" data-idea-chip={i.id} onClick={() => onIdea(i.id)} className="rounded-chip border border-line px-2 py-0.5 text-xs text-soft hover:bg-hover hover:text-ink">
                {i.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
