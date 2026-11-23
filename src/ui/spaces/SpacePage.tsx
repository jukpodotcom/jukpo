/**
 * A Space's page: its head (tile, title, rename, the "…" menu), then three
 * views of it: Areas (what to open next), Graph (how it fits together) and
 * History (what happened). Which idea or area is chosen is the route's, so a
 * search result opens straight onto it.
 */
import { MoreHorizontal, Palette, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { IdeaId, SpaceId } from "../../core";
import { Button } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { DropdownMenu } from "../components/Menu";
import { cx } from "../components/cx";
import { SpaceGraph } from "../graph/SpaceGraph";
import { InlineRename } from "../sidebar/InlineRename";
import { StyleDialog } from "../style/StyleDialog";
import { SpaceTile } from "../style/SpaceTile";
import { useSnapshot, useWork, useWorkspace } from "../workspace";
import { AreasList } from "./AreasList";
import { HistoryView } from "./HistoryView";
import { useSpaceView } from "./useRead";

type Tab = "areas" | "graph" | "history";
const TABS: readonly { id: Tab; label: string }[] = [
  { id: "areas", label: "Areas" },
  { id: "graph", label: "Graph" },
  { id: "history", label: "History" },
];

export function SpacePage() {
  const snap = useSnapshot();
  const route = snap.route;
  const entry = route.page === "space" ? snap.spaces.find((s) => s.id === route.space) : undefined;
  if (!entry || route.page !== "space") return <div className="px-8 py-10" />;
  // Keyed by Space: moving to another Space starts its page fresh.
  return <Page key={entry.id} id={entry.id} title={entry.title} icon={entry.icon} colour={entry.colour} />;
}

function Page({ id, title, icon, colour }: { id: SpaceId; title: string; icon: string | null; colour: string | null }) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const route = snap.route.page === "space" ? snap.route : null;
  const view = useSpaceView(id);
  const notice = useWork().notice;
  const [tab, setTab] = useState<Tab>(route?.idea ? "graph" : "areas");
  const [renaming, setRenaming] = useState(false);
  const [styling, setStyling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // A page opened with the focus nowhere (a Space just made in a dialog that has closed) puts the focus on its title, so the next Tab starts in the page; anything already focused keeps it.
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
    if (route?.idea) setTab("graph");
    else if (route?.area) setTab("areas");
  }

  const select = (idea: IdeaId | null) => ws.go({ page: "space", space: id, ...(idea ? { idea } : {}) });

  return (
    <div className={cx("mx-auto w-full px-8 py-8", tab === "graph" ? "max-w-[76rem]" : "max-w-[var(--content-width)]")}>
      <header className="mb-5 flex items-center gap-3">
        <button id="space-tile" type="button" aria-label="Icon and colour" title="Icon and colour" onClick={() => setStyling(true)} className="rounded-panel">
          <SpaceTile space={{ icon, colour }} size="lg" />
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
            <h1 ref={heading} tabIndex={-1} data-testid="space-title" className="truncate rounded-chip text-2xl font-semibold tracking-tight outline-none focus-visible:outline-2" title={title}>
              {title}
            </h1>
          )}
          <p className="mt-0.5 text-sm text-soft">{view ? `${view.state.areas.length} areas · ${view.state.areas.reduce((n, a) => n + a.ideas.length, 0)} ideas` : " "}</p>
        </div>
        <Button variant="secondary" onClick={() => setRenaming(true)}>
          <Pencil className="size-3.5" /> Rename
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button variant="quiet" icon aria-label="Space actions">
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">
            <DropdownMenu.Item icon={<Pencil className="size-4" />} onSelect={() => setTimeout(() => setRenaming(true), 0)}>
              Rename
            </DropdownMenu.Item>
            <DropdownMenu.Item icon={<Palette className="size-4" />} onSelect={() => setStyling(true)}>
              Icon and colour
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item icon={<Trash2 className="size-4" />} danger onSelect={() => setDeleting(true)}>
              Delete
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </header>

      {notice && (
        <div role="status" data-testid="work-notice" className="mb-4 flex items-start gap-3 rounded-panel border border-line bg-panel p-3 text-sm">
          <p className="flex-1 text-soft">{notice}</p>
          <button type="button" className="text-faint hover:text-ink" onClick={() => ws.work.dismissNotice()}>
            Dismiss
          </button>
        </div>
      )}

      <div role="tablist" aria-label="Views of this Space" className="mb-4 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              const at = TABS.findIndex((x) => x.id === tab);
              const next = e.key === "ArrowRight" ? TABS[(at + 1) % TABS.length] : e.key === "ArrowLeft" ? TABS[(at + TABS.length - 1) % TABS.length] : null;
              if (!next) return;
              e.preventDefault();
              setTab(next.id);
              setTimeout(() => document.getElementById(`tab-${next.id}`)?.focus(), 0);
            }}
            className={cx("-mb-px border-b-2 px-3 py-1.5 text-sm", tab === t.id ? "border-sage text-ink" : "border-transparent text-soft hover:text-ink")}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {!view ? (
          <p className="text-sm text-soft">Reading this Space…</p>
        ) : tab === "areas" ? (
          <AreasList view={view} focus={route?.area ?? null} onIdea={(idea) => select(idea as IdeaId)} />
        ) : tab === "graph" ? (
          <SpaceGraph view={view} selected={(route?.idea as IdeaId | undefined) ?? null} onSelect={select} onOpenArea={(area) => ws.go({ page: "space", space: id, area: area as never })} />
        ) : (
          <HistoryView space={id} />
        )}
      </div>

      <StyleDialog space={styling ? id : null} onClose={() => setStyling(false)} returnFocus={() => document.getElementById("space-tile")} />
      <Dialog open={deleting} onOpenChange={setDeleting} title={`Delete “${title}”?`} description="The Space and everything in it are removed." className="w-[26rem] max-w-[calc(100vw-2rem)]">
        <div className="p-4 pt-2">
          <p className="text-sm text-soft">Its areas, ideas and bridges go with it. This cannot be undone.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button autoFocus onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void ws.deleteSpace(id)}>
              Delete
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
