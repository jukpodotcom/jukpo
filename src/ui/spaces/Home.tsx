/**
 * Home: the Spaces worked in most recently (tiles), a grid of the days that
 * had events, and every Space as a cluster in one picture, with the bridges
 * between them. A fresh record has none of these, and says how to begin.
 */
import { Plus } from "lucide-react";
import { useMemo } from "react";
import { activityGrid } from "../../core";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { GraphCanvas } from "../graph/GraphCanvas";
import { layoutGraph, type LayoutLink } from "../graph/layout";
import { SpaceTile, colourVar } from "../style/SpaceTile";
import { WORDS } from "../words";
import { useSnapshot, useWorkspace } from "../workspace";
import { useHome } from "./useRead";

const WEEKS = 17;
const RECENT = 6;

export function Home() {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const home = useHome();
  const failed = snap.status === "failed";
  const empty = snap.status === "ready" && snap.spaces.length === 0;

  return (
    <div className="mx-auto w-full max-w-[var(--content-width)] px-8 py-10">
      <div className="mb-4 flex items-center gap-3">
        <h1 className="flex-1 text-2xl font-semibold tracking-tight">Home</h1>
        {!failed && !empty && snap.status === "ready" && (
          <Button variant="secondary" onClick={() => ws.work.openNewSpace()}>
            <Plus className="size-4" /> {WORDS.newSpace}
          </Button>
        )}
      </div>
      {snap.moveNotice && (
        <div role="status" data-testid="move-notice" className="mb-4 flex items-start gap-3 rounded-panel border border-line bg-panel p-3 text-sm">
          <p className="flex-1 text-soft">{snap.moveNotice}</p>
          <button
            type="button"
            className="text-sage-ink underline-offset-2 hover:underline"
            onClick={() => {
              ws.dismissMoveNotice();
              ws.setSettingsSection("storage");
              ws.go({ page: "settings" });
            }}
          >
            Open Storage
          </button>
          <button type="button" className="text-faint hover:text-ink" onClick={() => ws.dismissMoveNotice()}>
            Dismiss
          </button>
        </div>
      )}
      {failed && <p className="text-sm text-soft">The record could not be opened. Choose another folder in Settings, or fix this one and start again.</p>}
      {empty && (
        <div data-testid="home-empty" className="rounded-panel border border-dashed border-line-strong p-8 text-center">
          <p className="text-base font-medium">Nothing here yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-soft">A Space is one thing you want to learn. Say what it is and Jukpo drafts its areas, which you can change.</p>
          <Button variant="primary" className="mt-4" onClick={() => ws.work.openNewSpace()}>
            <Plus className="size-4" /> {WORDS.newSpace}
          </Button>
        </div>
      )}
      {!failed && !empty && home && <Content home={home} />}
    </div>
  );
}

function Content({ home }: { home: NonNullable<ReturnType<typeof useHome>> }) {
  const ws = useWorkspace();
  const recent = home.spaces.slice(0, RECENT);
  const ideaCount = home.spaces.reduce((n, s) => n + s.state.areas.reduce((m, a) => m + a.ideas.length, 0), 0);

  const layout = useMemo(() => {
    const groups = home.spaces.map((s) => ({ id: s.entry.id as string }));
    const nodes = home.spaces.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i) => ({ id: i.id as string, group: s.entry.id as string }))));
    const ids = new Set(nodes.map((n) => n.id));
    const links: LayoutLink[] = [];
    for (const s of home.spaces) for (const a of s.state.areas) for (const i of a.ideas) for (const on of i.buildsOn) if (ids.has(on)) links.push({ source: i.id, target: on, kind: "builds" });
    for (const b of home.bridges) if (b.state !== "dismissed" && ids.has(b.ends[0]) && ids.has(b.ends[1])) links.push({ source: b.ends[0], target: b.ends[1], kind: "bridge" });
    return layoutGraph(groups, nodes, links, "home");
  }, [home.spaces, home.bridges]);
  const byId = useMemo(() => new Map(home.spaces.map((s) => [s.entry.id as string, s.entry])), [home.spaces]);

  const grid = useMemo(() => activityGrid(home.activity, home.today, WEEKS), [home.activity, home.today]);
  // What the picture says in words is what it shows: the weeks in the grid, not the whole record.
  const total = grid.reduce((n, c) => n + c.count, 0);
  const days = grid.filter((c) => c.count > 0).length;

  return (
    <div className="flex flex-col gap-8">
      <section aria-label="Recent Spaces">
        <h2 className="mb-2 text-base font-semibold">Recent Spaces</h2>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {recent.map(({ entry, state }) => {
            const ideas = state.areas.reduce((n, a) => n + a.ideas.length, 0);
            return (
              <li key={entry.id}>
                <button type="button" data-recent={entry.title} onClick={() => ws.go({ page: "space", space: entry.id })} className="flex w-full items-center gap-3 rounded-panel border border-line bg-panel p-3 text-left hover:bg-hover">
                  <SpaceTile space={entry} size="md" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{entry.title}</span>
                    <span className="block text-xs text-faint">
                      {state.areas.length} {state.areas.length === 1 ? "area" : "areas"} · {ideas} {ideas === 1 ? "idea" : "ideas"}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Activity">
        <h2 className="mb-2 text-base font-semibold">Activity</h2>
        <div className="rounded-panel border border-line bg-panel p-4">
          <div data-testid="activity" role="img" aria-label={`${total} ${total === 1 ? "event" : "events"} on ${days} ${days === 1 ? "day" : "days"} in the last ${WEEKS} weeks`} className="grid grid-flow-col grid-rows-7 gap-[3px]" style={{ gridTemplateColumns: `repeat(${WEEKS}, 12px)`, gridAutoRows: "12px", width: "fit-content" }}>
            {grid.map((c) => (
              <span
                key={c.day}
                data-day={c.day}
                data-count={c.count}
                title={c.future ? undefined : `${c.count} ${c.count === 1 ? "event" : "events"} on ${c.day}`}
                className={cx("size-3 rounded-[3px]", c.future ? "opacity-0" : c.count === 0 ? "bg-well" : "bg-sage")}
                style={c.count > 0 ? { opacity: c.count >= 12 ? 1 : c.count >= 4 ? 0.7 : 0.45 } : undefined}
              />
            ))}
          </div>
          <p className="mt-2 text-xs text-faint">Each square is a day; a filled one had something happen in a Space.</p>
        </div>
      </section>

      <section aria-label="All Spaces">
        <h2 className="mb-2 text-base font-semibold">
          All Spaces <span className="text-sm font-normal text-faint">· {home.spaces.length} {home.spaces.length === 1 ? "Space" : "Spaces"}, {ideaCount} {ideaCount === 1 ? "idea" : "ideas"}</span>
        </h2>
        <div className="rounded-panel border border-line bg-panel">
          <GraphCanvas
            compact
            className="h-80"
            label="All your Spaces"
            layout={layout}
            colourOf={(id) => colourVar(byId.get(id)?.colour ?? null)}
            groupLabel={(id) => byId.get(id)?.title ?? ""}
            nodeLabel={() => ""}
            choose="groups"
            onChoose={(id) => id && ws.go({ page: "space", space: id as never })}
          />
        </div>
      </section>
    </div>
  );
}
