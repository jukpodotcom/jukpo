/**
 * Home: a greeting and the date, the graph banner (every Space as a cluster,
 * with the bridges between them), one card of Space rows (the Spaces worked in
 * most recently first, each with its next idea and its counts), and 52 weeks of
 * activity. A fresh record has none of these and says how to begin.
 */
import * as Popover from "@radix-ui/react-popover";
import { ChevronRight, Plus, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { IdeaId } from "../../../core";
import { Button } from "../../components/Button";
import { Panel } from "../../components/Card";
import { TextInput } from "../../components/Controls";
import { cx } from "../../components/cx";
import { EmptyState } from "../../components/Marks";
import { Eyebrow, Frame, Page } from "../../components/Page";
import { ActivityGrid } from "./graph/Activity";
import { Banner } from "./graph/Banner";
import { GraphCanvas, GraphControls, type CanvasControls } from "./graph/GraphCanvas";
import { Inspector } from "./graph/Inspector";
import { layoutGraph, type LayoutLink } from "./graph/layout";
import { nextOf, standingFor, type Standing } from "./graph/Mark";
import { SpaceTile, colourVar } from "../../style/SpaceTile";
import { cardsLeft, WORDS } from "../../app/words";
import { useSnapshot, useWorkspace } from "../../app/workspace";
import { Start } from "../sitting/Start";
import { HomeHistory } from "./HomeHistory";
import { useHome, useSpaceView } from "../../app/useRead";

const SHOWN = 6;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Good morning", "Good afternoon" or "Good evening", by the hour on this computer's clock. */
export const greeting = (hour: number) => (hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");

/** "Sunday 22 November". */
export const dateLine = (d: Date) => `${d.toLocaleDateString("en-GB", { weekday: "long" })} ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "long" })}`;

export function Home() {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const home = useHome();
  const failed = snap.status === "failed";
  const empty = snap.status === "ready" && snap.spaces.length === 0;
  const now = new Date();
  const [expanded, setExpanded] = useState(false);

  // The graph at full size is the whole window: a breadcrumb, the graph, the legend; "Home" goes back.
  if (expanded && home) return <FullGraph home={home} onBack={() => setExpanded(false)} />;

  return (
    <Page title="Home" gap="gap-10">
      {snap.moveNotice && (
        <div role="status" data-testid="move-notice" className="flex items-start gap-3 rounded-panel border border-line bg-card p-3 text-body shadow-card">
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
      <div className="flex flex-col gap-1.5">
        <p className="text-display font-semibold">{greeting(now.getHours())}</p>
        <p className="text-body text-faint">{dateLine(now)}</p>
      </div>
      {failed && <p className="text-body text-soft">The record could not be opened. Choose another folder in Settings, or fix this one and start again.</p>}
      {empty && (
        <EmptyState heading="Make your first space" hint="A space is one thing you want to learn. Say what it is and Jukpo drafts its areas, which you can change." height={280} testId="home-empty">
          <Button variant="primary" onClick={() => ws.work.openNewSpace()}>
            {WORDS.newSpace}
          </Button>
        </EmptyState>
      )}
      {!failed && !empty && home && <Content home={home} onExpand={() => setExpanded(true)} />}
    </Page>
  );
}

function Content({ home, onExpand }: { home: NonNullable<ReturnType<typeof useHome>>; onExpand(): void }) {
  const ws = useWorkspace();
  const [history, setHistory] = useState(false);
  const [all, setAll] = useState(false);
  const rows = all ? home.spaces : home.spaces.slice(0, SHOWN);

  const { layout, byId, standings } = useHomeGraph(home, 2.6);
  const total = home.activity.reduce((n, c) => n + c.count, 0);
  const days = home.activity.filter((c) => c.count > 0).length;

  return (
    <>
      <Banner height={240} expandLabel="Expand the graph" onExpand={onExpand}>
        <GraphCanvas
          compact
          className="h-full"
          label="All your Spaces"
          layout={layout}
          standingOf={(id) => standings.get(id) ?? { level: "new", worth: false, next: false }}
          colourOf={(id) => colourVar(byId.get(id)?.colour ?? null)}
          groupLabel={(id) => byId.get(id)?.title ?? ""}
          nodeLabel={() => ""}
          choose="groups"
          onChoose={(id) => id && ws.go({ page: "space", space: id as never })}
        />
      </Banner>

      <Start />

      {(() => {
        const going = home.spaces.flatMap(({ entry, state, learning }) =>
          learning.inProgress.flatMap((id) => {
            const idea = state.areas.flatMap((a) => a.ideas).find((i) => i.id === id);
            const lesson = learning.ideas.get(id)?.lesson;
            return idea && lesson ? [{ space: entry.id, spaceTitle: entry.title, idea, lesson }] : [];
          }),
        );
        if (going.length === 0) return null;
        return (
          <section aria-label="Continue" data-testid="home-continue" className="flex flex-col gap-2.5">
            <Eyebrow>Continue</Eyebrow>
            <Panel>
              {going.map((g) => (
                <button key={g.idea.id} type="button" onClick={() => ws.go({ page: "idea", space: g.space, idea: g.idea.id })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-hover">
                  <span className="min-w-0 flex-1 truncate text-body">{g.idea.title}<span className="ml-2 text-small text-faint">{g.spaceTitle}</span></span>
                  <span className="shrink-0 text-tiny text-faint">{cardsLeft(g.lesson)}</span>
                </button>
              ))}
            </Panel>
          </section>
        );
      })()}

      <section aria-label="Spaces" className="flex flex-col gap-2.5">
        <Eyebrow
          action={
            <Button variant="quiet" onClick={() => ws.work.openNewSpace()}>
              <Plus className="size-3" /> {WORDS.newSpace}
            </Button>
          }
        >
          Spaces
        </Eyebrow>
        <Panel>
          {rows.map(({ entry, state, learning }) => {
            const ideas = state.areas.reduce((n, a) => n + a.ideas.length, 0);
            const opened = state.areas.filter((a) => a.ideas.length > 0).length;
            const next = nextOf(state, learning);
            const folder = snap_folder(ws, entry.id);
            return (
              <button key={entry.id} type="button" data-recent={entry.title} onClick={() => ws.go({ page: "space", space: entry.id })} className="flex w-full items-center gap-3.5 px-4 py-[13px] text-left hover:bg-hover">
                <SpaceTile space={entry} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-title font-semibold">{entry.title}</span>
                  {next && (
                    <span className="block truncate text-small text-faint">
                      Next <span className="ml-1 text-soft">{next.idea.title}</span>
                    </span>
                  )}
                </span>
                {folder && <span className="shrink-0 text-tiny text-faint">{folder}</span>}
                <span className="shrink-0 text-tiny text-faint">
                  {opened} of {plural(state.areas.length, "area")} · {plural(ideas, "idea")}
                </span>
                <ChevronRight className="size-3.5 shrink-0 text-faint" />
              </button>
            );
          })}
          {home.spaces.length > SHOWN && (
            <button type="button" onClick={() => setAll(!all)} className="flex h-9.5 w-full items-center justify-center text-small text-faint hover:bg-hover hover:text-ink">
              {all ? "Show fewer" : `Show all ${home.spaces.length} spaces`}
            </button>
          )}
        </Panel>
      </section>

      <section aria-label="Activity" className="flex flex-col gap-2.5">
        <Eyebrow
          action={
            <Button variant="quiet" onClick={() => setHistory(true)}>
              View history ›
            </Button>
          }
        >
          Activity · all spaces
        </Eyebrow>
        <ActivityGrid counts={home.activity} today={home.today} label={`${total} ${total === 1 ? "event" : "events"} on ${days} ${days === 1 ? "day" : "days"} in the last 52 weeks`} />
      </section>
      <HomeHistory open={history} onClose={() => setHistory(false)} spaces={home.historySpaces} today={home.today} />
    </>
  );
}

type HomeData = NonNullable<ReturnType<typeof useHome>>;

/** The picture of every Space: where each idea sits, each Space's colour, and how each idea stands. `aspect` is how much wider than tall it is shown. */
function useHomeGraph(home: HomeData, aspect: number) {
  const layout = useMemo(() => {
    // A Space with no ideas has no cluster: nothing is drawn for it.
    const groups = home.spaces.map((s) => ({ id: s.entry.id as string }));
    const nodes = home.spaces.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i) => ({ id: i.id as string, group: s.entry.id as string }))));
    const ids = new Set(nodes.map((n) => n.id));
    const links: LayoutLink[] = [];
    for (const s of home.spaces) for (const a of s.state.areas) for (const i of a.ideas) for (const on of i.buildsOn) if (ids.has(on)) links.push({ source: i.id, target: on, kind: "builds" });
    for (const b of home.bridges) if (b.state !== "dismissed" && ids.has(b.ends[0]) && ids.has(b.ends[1])) links.push({ source: b.ends[0], target: b.ends[1], kind: "bridge" });
    return layoutGraph(groups, nodes, links, "home", aspect);
  }, [home.spaces, home.bridges, aspect]);
  const byId = useMemo(() => new Map(home.spaces.map((s) => [s.entry.id as string, s.entry])), [home.spaces]);
  const standings = useMemo(() => {
    const m = new Map<string, Standing>();
    for (const s of home.spaces) for (const a of s.state.areas) for (const i of a.ideas) m.set(i.id, standingFor(s.learning, i.id));
    return m;
  }, [home.spaces]);
  /** Every idea: its words (title, area, Space), its title and the Space it is in. */
  const ideas = useMemo(() => home.spaces.flatMap((s) => s.state.areas.flatMap((a) => a.ideas.map((i) => ({ id: i.id as string, title: i.title, space: s.entry.id, text: `${i.title} ${a.title} ${s.entry.title}` })))), [home.spaces]);

  return { layout, byId, standings, ideas };
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The full graph: every Space's ideas, a finder, a filter by Space, the camera, and the inspector for the idea chosen (its Space's own: bridges are kept or dismissed there). */
function FullGraph({ home, onBack }: { home: HomeData; onBack(): void }) {
  const ws = useWorkspace();
  const { layout, byId, standings, ideas } = useHomeGraph(home, 1.5);
  const controls = useRef<CanvasControls>(null);
  const [query, setQuery] = useState("");
  const [spaces, setSpaces] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const space = ideas.find((i) => i.id === selected)?.space ?? null;
  const view = useSpaceView(space);

  const wanted = wordsOf(query);
  const searching = wanted.length > 0;
  const matches = useMemo(() => new Set(ideas.filter((i) => { const words = wordsOf(i.text); return wanted.every((w) => words.some((x) => x.startsWith(w))); }).map((i) => i.id)), [ideas, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const dimmed = useMemo(() => new Set(ideas.filter((i) => (spaces.size > 0 && !spaces.has(i.space)) || (searching && !matches.has(i.id))).map((i) => i.id)), [ideas, spaces, searching, matches]);
  const titles = useMemo(() => new Map(ideas.map((i) => [i.id, i.title])), [ideas]);
  const toggle = (id: string) => setSpaces((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <Frame
      title="Home"
      onTitle={onBack}
      after={
        <>
          <span aria-hidden className="text-faint">›</span>
          <span className="text-title font-semibold">Graph</span>
        </>
      }
      actions={
        <>
          <div className="relative w-[232px]">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-faint" />
            <TextInput
              aria-label="Search the graph"
              placeholder="Find an idea"
              className="h-7 pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                const first = [...matches][0];
                if (e.key === "Enter" && first) {
                  e.preventDefault();
                  setSelected(first);
                } else if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                }
              }}
            />
          </div>
          {searching && (
            <span role="status" data-testid="search-count" className="text-small text-soft">
              {matches.size === 0 ? "No idea matches" : `${matches.size} ${matches.size === 1 ? "idea matches" : "ideas match"}`}
            </span>
          )}
          <Popover.Root>
            <Popover.Trigger asChild>
              <Button variant="secondary">Spaces{spaces.size > 0 ? ` · ${spaces.size}` : ""} ▾</Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={6} className="z-50 flex w-56 flex-col gap-1 rounded-menu border border-line bg-page p-[3px] text-small shadow-float">
                <div role="group" aria-label="Filter by Space" className="flex flex-col gap-0.5">
                  {home.spaces.map(({ entry }) => (
                    <button key={entry.id} type="button" data-filter={entry.id} aria-pressed={spaces.has(entry.id)} onClick={() => toggle(entry.id)} className={cx("flex h-7 items-center gap-2 rounded-chip px-2 text-left hover:bg-hover", spaces.has(entry.id) && "bg-selected")}>
                      <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                      {spaces.has(entry.id) && <span aria-hidden>✓</span>}
                    </button>
                  ))}
                </div>
                {spaces.size > 0 && (
                  <button type="button" className="h-7 rounded-chip px-2 text-left text-sage-ink hover:underline" onClick={() => setSpaces(new Set())}>
                    All spaces
                  </button>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <GraphControls controls={controls} />
        </>
      }
    >
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 bg-canvas">
          <GraphCanvas
            className="h-full"
            controls={controls}
            label="All your Spaces"
            layout={layout}
            standingOf={(id) => standings.get(id) ?? { level: "new", worth: false, next: false }}
            colourOf={(id) => colourVar(byId.get(id)?.colour ?? null)}
            groupLabel={(id) => byId.get(id)?.title ?? ""}
            nodeLabel={(id) => titles.get(id) ?? ""}
            dimmed={dimmed}
            matches={searching ? matches : undefined}
            selected={selected}
            order={ideas.map((i) => i.id)}
            choose="nodes"
            onChoose={setSelected}
          />
        </div>
        {view && space && selected && <Inspector view={view} idea={selected as IdeaId} onSelect={(id) => setSelected(id)} onClose={() => setSelected(null)} onOpenArea={(area, idea) => ws.go({ page: "space", space, area: area as never, ...(idea ? { idea: idea as never } : {}) })} />}
      </div>
    </Frame>
  );
}

/** The folder a Space is drawn in, by name, or null. */
function snap_folder(ws: ReturnType<typeof useWorkspace>, id: string): string | null {
  const { folders } = ws.snapshot().sidebar;
  return folders.folders.find((f) => f.id === folders.of[id])?.title ?? null;
}
