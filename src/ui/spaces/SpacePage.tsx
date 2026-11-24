/**
 * A Space's page: its title bar (the name and the "…" menu, which renames it), its head (tile, name,
 * the next idea), a graph banner whose expand button opens the graph at full size, the card
 * of areas, and this Space's activity with "View history ›" (a dialog). A page sent to an
 * idea from the graph shows a strip with that idea on top and its area unfolded. A Space with
 * no areas offers "Draft its areas". The full graph is a whole-window view with a breadcrumb;
 * which view is shown, and which idea or area is chosen, is the route's, so a search result
 * opens straight onto it.
 */
import { MoreHorizontal, Palette, Pencil, Scissors } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Camera, IdeaId, SpaceId } from "../../core";
import { Button } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { Notes } from "../notes/Notes";
import { DropdownMenu } from "../components/Menu";
import { Sprout, Steps } from "../components/Marks";
import { Eyebrow, Frame, Page } from "../components/Page";
import { ThinkingNotes } from "../components/ThinkingNotes";
import { ActivityGrid, localToday } from "../graph/Activity";
import { Banner } from "../graph/Banner";
import { GraphCanvas } from "../graph/GraphCanvas";
import { layoutGraph } from "../graph/layout";
import { Mark, nextOf, standingFor, standingWord, STANDING_COLOUR } from "../graph/Mark";
import { cardsLeft, rememberedFor, WAITING, WORTH_REVISITING } from "../words";
import { SpaceGraph } from "../graph/SpaceGraph";
import { InlineRename } from "../sidebar/InlineRename";
import { StyleDialog } from "../style/StyleDialog";
import { SpaceTile, colourVar } from "../style/SpaceTile";
import { useSnapshot, useWork, useWorkspace } from "../workspace";
import { Offers } from "../splits/Offers";
import { AreasList } from "./AreasList";
import { HistoryDialog } from "./HistoryDialog";
import { ConnectModel, useHasModel } from "./ConnectModel";
import { Start } from "../sitting/Start";
import { ModelLink } from "./NewSpacePage";
import { useHistory, useSpaceView } from "./useRead";

export function SpacePage() {
  const snap = useSnapshot();
  const route = snap.route;
  const entry = route.page === "space" ? snap.spaces.find((s) => s.id === route.space) : undefined;
  if (!entry || route.page !== "space") return <Page title="">{null}</Page>;
  // Keyed by Space: moving to another Space starts its page fresh.
  return <SpaceBody key={entry.id} id={entry.id} title={entry.title} icon={entry.icon} colour={entry.colour} />;
}

function SpaceBody({ id, title, icon, colour }: { id: SpaceId; title: string; icon: string | null; colour: string | null }) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const route = snap.route.page === "space" ? snap.route : null;
  const view = useSpaceView(id);
  const history = useHistory(id);
  const notice = useWork().notice;
  const hasModel = useHasModel();
  const drafting = useWork().areaDrafts[id] !== undefined;
  // An idea alone in the route is a view of the graph; an area (with or without the idea) is the page.
  const wantsGraph = (r: typeof route) => !!r?.idea && !r.area;
  // How this Space was left, if the route names no idea or area: the full graph stays open, and its idea chosen.
  const [left] = useState(() => ws.spaceViews.get(id));
  const explicit = !!(route?.idea || route?.area);
  const [graph, setGraph] = useState(wantsGraph(route) || (!explicit && left.graph));
  const [renaming, setRenaming] = useState(false);
  const [styling, setStyling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [historic, setHistoric] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // A page opened with the focus nowhere (a Space just made, the page it was made on gone) puts the focus on its title, so the next Tab starts in the page; anything already focused keeps it.
  useEffect(() => {
    const t = setTimeout(() => {
      const main = heading.current?.closest("main");
      if (heading.current && main && (!document.activeElement || document.activeElement === document.body) && !document.querySelector('[role="dialog"]')) heading.current.focus();
    }, 50);
    return () => clearTimeout(t);
  }, []);

  // A search result or "Open in its area" says which view it wants (adjusting state while rendering, as React advises, not in an effect).
  const key = `${route?.idea ?? ""}|${route?.area ?? ""}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setGraph(wantsGraph(route));
  }

  // Remembered as the learner goes: the view, and the idea chosen in the graph (choosing none is `select(null)`'s).
  useEffect(() => {
    ws.spaceViews.set(id, { graph, ...(route?.idea ? { idea: route.idea } : graph ? {} : { idea: null }) });
  }, [ws, id, graph, route?.idea]);
  // The chosen idea comes back once the Space is read (an idea that is gone is not chosen).
  const restored = useRef(false);
  useEffect(() => {
    if (!view || restored.current) return;
    restored.current = true;
    const idea = left.idea;
    if (!explicit && left.graph && idea && view.state.areas.some((a) => a.ideas.some((i) => i.id === idea))) ws.go({ page: "space", space: id, idea: idea as IdeaId });
  }, [view, ws, id, left, explicit]);

  // The page scrolls back to where it was, unless the route names an idea or area (that scrolls to itself).
  const body = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  const showing = !!view && !graph;
  useEffect(() => {
    if (!showing || scrolled.current) return;
    scrolled.current = true;
    if (!explicit && body.current) body.current.scrollTop = left.scroll;
  }, [showing, explicit, left]);

  const select = (idea: IdeaId | null) => {
    if (!idea) ws.spaceViews.set(id, { idea: null });
    ws.go({ page: "space", space: id, ...(idea ? { idea } : {}) });
  };
  const next = view ? nextOf(view.state, view.learning) : null;
  const tint = colourVar(colour);
  const counts = (() => {
    const by = new Map<string, number>();
    for (const e of history ?? []) by.set(e.day, (by.get(e.day) ?? 0) + 1);
    return [...by].map(([day, count]) => ({ day, count }));
  })();

  const dialogs = (
    <>
      <StyleDialog space={styling ? id : null} onClose={() => setStyling(false)} returnFocus={() => document.getElementById("space-tile")} />
      <HistoryDialog space={id} title={title} colour={colour} open={historic} onClose={() => setHistoric(false)} />
      <Dialog open={deleting} onOpenChange={setDeleting} title={`Delete “${title}”?`} subtitle="The Space and everything in it are removed." done="Close" className="w-[420px] max-w-[calc(100vw-2rem)]">
        <p className="text-body text-soft">Its ideas and evidence, and its bridges to other Spaces, will be removed. This cannot be undone.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button autoFocus onClick={() => setDeleting(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void ws.deleteSpace(id)}>
            Delete
          </Button>
        </div>
      </Dialog>
    </>
  );

  const aside = <Notes space={id} idea={route?.idea ?? null} />;

  // The graph at full size is the whole window: a breadcrumb, the finder and filter in the bar, the graph filling the page, the inspector beside it once an idea is chosen.
  if (graph && view) {
    return <GraphView id={id} title={title} view={view} camera={left.camera} selected={(route?.idea as IdeaId | undefined) ?? null} onBack={() => ws.go({ page: "space", space: id })} onSelect={select} dialogs={dialogs} heading={heading} aside={aside} />;
  }

  const actions = (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="quiet" icon aria-label="Space actions">
          <MoreHorizontal className="size-3.5" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item icon={<Pencil className="size-3.5" />} onSelect={() => setTimeout(() => setRenaming(true), 0)}>
          Rename
        </DropdownMenu.Item>
        <DropdownMenu.Item icon={<Palette className="size-3.5" />} onSelect={() => setStyling(true)}>
          Icon and colour
        </DropdownMenu.Item>
        {view && view.state.areas.filter((a) => a.id !== "unsorted").length > 1 && (
          <DropdownMenu.Item icon={<Scissors className="size-3.5" />} onSelect={() => void ws.splits.propose(id, { kind: "splitSpace", space: id })}>
            Split this Space…
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Separator />
        <DropdownMenu.Item danger onSelect={() => setDeleting(true)}>
          Delete
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );

  const picked = view && route?.idea && route.area ? view.state.areas.flatMap((a) => a.ideas.map((i) => ({ i, a }))).find((x) => x.i.id === route.idea) : undefined;

  return (
    <Page title={title} testId="space-title" headingRef={heading} aside={aside} bodyRef={body} onScrolled={(top) => ws.spaceViews.set(id, { scroll: top })}>
      {picked && (
        <div data-testid="selected-idea" className="flex items-center gap-3 rounded-panel border border-sage bg-card px-4 py-3 shadow-card">
          <Mark standing={standingFor(view!.learning, picked.i.id)} size={20} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-body font-semibold">{picked.i.title}</p>
            <p className="truncate text-tiny text-faint">
              {picked.a.title} · <span style={{ color: STANDING_COLOUR[standingFor(view!.learning, picked.i.id).level] }}>{standingWord(standingFor(view!.learning, picked.i.id))}</span>
              {view!.learning.ideas.get(picked.i.id)?.rememberedFor ? <span> · {rememberedFor(view!.learning.ideas.get(picked.i.id)!.rememberedFor!)}</span> : null}
              {view!.learning.ideas.get(picked.i.id)?.worthRevisiting && <span className="ml-1.5 rounded-full bg-hover px-1.5 text-amber">{WORTH_REVISITING}</span>}
            </p>
          </div>
          <Button variant="secondary" onClick={() => ws.go({ page: "idea", space: id, idea: picked.i.id })}>Open idea</Button>
        </div>
      )}
      <header className="flex items-center gap-3.5">
        <button id="space-tile" type="button" aria-label="Icon and colour" title="Icon and colour" onClick={() => setStyling(true)} className="rounded-panel">
          <SpaceTile space={{ icon, colour, title }} size="lg" />
        </button>
        <div className="min-w-0 flex-1">
          {renaming ? (
            <div className="flex">
              <InlineRename
                initial={title}
                label="Space name"
                onCommit={(name) => {
                  setRenaming(false);
                  void ws.renameSpace(id, name);
                }}
                onCancel={() => setRenaming(false)}
              />
            </div>
          ) : (
            <p title={title} className="truncate text-display font-semibold">{title}</p>
          )}
          {view && next && (
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-small text-faint">
              <Mark standing={{ level: "new", worth: false, next: true }} size={16} />
              <span>Next ·</span>
              <span className="text-ink">{next.idea.title}</span>
              <span>in {next.area.title}</span>
            </p>
          )}
          {view && !next && view.state.areas.length > 0 && <p className="mt-0.5 text-small text-faint">Choose an area to start in</p>}
          {view && view.state.areas.length === 0 && <p className="mt-0.5 text-small text-faint">This Space has no areas yet{!drafting && <> · Jukpo can sketch them from what you wrote. Nothing is tested.</>}</p>}
        </div>
        {view && view.state.areas.length === 0 && !drafting && (
          <Button variant="primary" onClick={() => void ws.work.draftAreas(id)}>
            Draft its areas
          </Button>
        )}
        {actions}
      </header>

      {hasModel === false && <ConnectModel stacked testId="space-no-model" />}

      {notice && (
        <div role="status" data-testid="work-notice" className="flex items-start gap-3 rounded-panel border border-line bg-card p-3 text-body shadow-card">
          <p className="flex-1 text-soft">{notice}</p>
          <button type="button" className="text-faint hover:text-ink" onClick={() => ws.work.dismissNotice()}>
            Dismiss
          </button>
        </div>
      )}

      {!view ? (
        <p className="text-body text-soft">Reading this Space…</p>
      ) : (
        <>
          {view.state.areas.length === 0 ? <DraftAreas id={id} /> : <MiniGraph view={view} onExpand={() => setGraph(true)} />}
          {view.state.areas.length > 0 && <Start space={id} />}
          <Offers space={id} view={view} />
          {view.state.areas.length > 0 && <Continue view={view} onOpen={(idea) => ws.go({ page: "idea", space: id, idea })} />}
          {view.state.areas.length > 0 && <AreasList view={view} focus={route?.area ?? null} selected={(route?.idea as string | undefined) ?? null} onIdea={(idea) => ws.go({ page: "idea", space: id, idea: idea as IdeaId })} />}
          <section className="flex flex-col gap-2.5">
            <Eyebrow
              colour={tint}
              action={
                <Button variant="quiet" onClick={() => setHistoric(true)}>
                  View history ›
                </Button>
              }
            >
              Activity · this space
            </Eyebrow>
            <ActivityGrid counts={counts} today={localToday()} colour={tint} label="Events in this Space over the last 52 weeks" />
          </section>
        </>
      )}
      {dialogs}
    </Page>
  );
}

/** The whole-window graph: the breadcrumb (the Space, then "Graph"), the finder and filter in the bar. */
function GraphView({ camera, id, title, view, selected, onBack, onSelect, dialogs, heading, aside }: { camera: Camera | null; aside: React.ReactNode; id: SpaceId; title: string; view: NonNullable<ReturnType<typeof useSpaceView>>; selected: IdeaId | null; onBack(): void; onSelect(idea: IdeaId | null): void; dialogs: React.ReactNode; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const ws = useWorkspace();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <Frame
      title={title}
      testId="space-title"
      headingRef={heading}
      onTitle={onBack}
      after={
        <>
          <span aria-hidden className="text-faint">›</span>
          <span className="text-title font-semibold">Graph</span>
        </>
      }
      actions={
        <>
          <div ref={setSlot} className="flex items-center gap-1.5" />
        </>
      }
      aside={aside}
    >
      <div className="min-h-0 flex-1">
        <SpaceGraph camera={camera} onCamera={(c) => ws.spaceViews.set(id, { camera: c })} tools={slot} view={view} selected={selected} onSelect={onSelect} onOpenArea={(area, idea) => ws.go({ page: "space", space: id, area: area as never, ...(idea ? { idea: idea as never } : {}) })} />
      </div>
      {dialogs}
    </Frame>
  );
}

/** A Space with no areas while the model sketches them: the steps and the areas as they arrive, Cancel under; or, if it failed, why, with the two ways on. (The invitation itself, "Draft its areas", is in the head.) */
function DraftAreas({ id }: { id: SpaceId }) {
  const ws = useWorkspace();
  const job = useWork().areaDrafts[id];
  if (!job) return null;
  const step = job.phase === "writing" ? 2 : job.areas.length > 0 ? 1 : 0;
  if (job.phase === "failed" && job.error)
    return (
      <section aria-label="Draft its areas" className="flex flex-col items-start gap-2.5 rounded-panel border border-line bg-card p-5 shadow-card">
        <p className="text-eyebrow font-semibold uppercase tracking-wide text-soft">Jukpo could not draft the areas</p>
        <p role="alert" data-testid="areas-error" className="text-body leading-[1.6] text-faint">
          {job.error.message} <ModelLink error={job.error} />
        </p>
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => { ws.work.stopAreaDraft(id); void ws.work.draftAreas(id); }}>
            Try again
          </Button>
          <Button onClick={() => ws.work.stopAreaDraft(id)}>Cancel</Button>
        </div>
      </section>
    );
  return (
    <section aria-label="Draft its areas" className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-4 rounded-panel border border-line bg-card p-5 shadow-card">
        <Steps className="text-body" labels={["Reading what you wrote", "Sketching the areas", "Saving areas"]} step={step} note={job.areas.length > 0 ? { at: 1, text: `${job.areas.length} so far` } : undefined} />
        <p className="text-small text-faint">{WAITING.draftAreas}</p>
        <ThinkingNotes thoughts={job.phase === "drafting" ? job.thoughts : undefined} />
        {job.areas.length > 0 && (
          <ul aria-label="Areas so far" className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-row border border-line bg-recessed px-4 py-3 text-small shadow-well">
            {job.areas.map((a) => (
              <li key={a.key} className="flex items-center gap-2">
                <span aria-hidden className="size-1 shrink-0 rounded-full bg-soft" />
                {a.title}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <Button variant="quiet" aria-label="Stop drafting the areas" onClick={() => ws.work.stopAreaDraft(id)} disabled={job.phase === "writing"}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

/** The Space's graph in a 132 px banner, with a way to open the full one. */
function MiniGraph({ view, onExpand }: { view: NonNullable<ReturnType<typeof useSpaceView>>; onExpand(): void }) {
  const { state, learning } = view;
  const nodes = state.areas.flatMap((a) => a.ideas.map((i) => ({ id: i.id as string, group: a.id as string })));
  const ids = new Set(nodes.map((n) => n.id));
  const layout = (() => {
    const links = state.areas.flatMap((a) => a.ideas.flatMap((i) => i.buildsOn.filter((on) => ids.has(on)).map((on) => ({ source: i.id as string, target: on as string, kind: "builds" as const }))));
    return layoutGraph(state.areas.map((a) => ({ id: a.id as string })), nodes, links, state.id, 3.5);
  })();
  if (nodes.length === 0) {
    const c = colourVar(state.colour);
    return (
      <Banner height={196} expandLabel="Open the graph" onExpand={onExpand}>
        <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
          <Sprout width={52} left={c} right={c} leftOpacity={0.45} rightOpacity={0.7} />
          <p className="text-small text-faint">Open one below and its ideas gather here.</p>
        </div>
      </Banner>
    );
  }
  return (
    <Banner height={132} expandLabel="Open the graph" onExpand={onExpand}>
      <GraphCanvas compact className="h-full" label={`Graph of ${state.title}`} layout={layout} standingOf={(i) => standingFor(learning, i)} colourOf={() => colourVar(state.colour)} groupLabel={() => ""} nodeLabel={() => ""} choose="groups" />
    </Banner>
  );
}

/** Ideas whose lesson was left halfway: "In progress · 2 cards left", one press from where they were. */
function Continue({ view, onOpen }: { view: NonNullable<ReturnType<typeof useSpaceView>>; onOpen(idea: IdeaId): void }) {
  const ideas = view.learning.inProgress.map((id) => ({ id, idea: view.state.areas.flatMap((a) => a.ideas).find((i) => i.id === id), lesson: view.learning.ideas.get(id)?.lesson })).filter((x) => x.idea && x.lesson);
  if (ideas.length === 0) return null;
  return (
    <section aria-label="Continue" data-testid="continue" className="flex flex-col gap-2.5">
      <Eyebrow>Continue</Eyebrow>
      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-card shadow-card">
        {ideas.map(({ id, idea, lesson }) => (
          <li key={id}>
            <button type="button" onClick={() => onOpen(id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-hover">
              <span className="min-w-0 flex-1 truncate text-body">{idea!.title}</span>
              <span className="shrink-0 text-tiny text-faint">{cardsLeft(lesson!)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
