/**
 * The shell/ folder is what stays around every page: the window (this module),
 * its own top bar (WindowBar), the sidebar (sidebar/), the activity pill and
 * usage (status/), the search palette (search/) and the notice that a changed
 * task keeps failing (CustomFailingNotice). The pages are `screens/`.
 *
 * The window: the sidebar and the main area. It starts the workspace, applies the appearance to the document (the theme
 * file reads only these attributes), and listens for Ctrl/Cmd+K (search) and Ctrl/Cmd+Shift+F (All notes' search). How
 * state flows is in app/workspace.tsx.
 *
 * Appearance reaches the page as `data-theme` (System already resolved against
 * the operating system's own setting, which only the window knows),
 * `data-text`, `data-width` and `data-motion` on <html>.
 */
import { PanelLeftOpen, Search } from "lucide-react";
import { useEffect, useRef, useState, type Ref } from "react";
import { resolveMotion, resolveTheme } from "../../core";
import { cx } from "../components/cx";
import { Button } from "../components/Button";
import { useSystemReducesMotion } from "../app/systemMotion";
import { TooltipProvider, Tooltip } from "../components/Tooltip";
import { core, useWindowFrame, workspace } from "../app/core";
import { WindowBar } from "./WindowBar";
import { Diagnostics } from "../screens/diagnostics/Diagnostics";
import { CustomFailingNotice } from "./CustomFailingNotice";
import { FillHarness } from "../screens/diagnostics/FillHarness";
import { TapHarness } from "../screens/diagnostics/TapHarness";
import { CodeHarness, TypedHarness } from "../screens/diagnostics/TypedHarness";
import { Home } from "../screens/spaces/Home";
import { SpacePage } from "../screens/spaces/SpacePage";
import { HistoryPage } from "../screens/spaces/HistoryPage";
import { NotesPage } from "../screens/notes/NotesPage";
import { askSearch } from "../screens/notes/search";
import { IdeaPage } from "../screens/idea/IdeaPage";
import { SittingPage } from "../screens/sitting/SittingPage";
import { NewSpacePage } from "../screens/spaces/NewSpacePage";
import mark from "../brand/jukpo-mark.svg";
import markInverse from "../brand/jukpo-mark-inverse.svg";
import { WORDS } from "../app/words";
import { SearchPalette } from "./search/SearchPalette";
import { Settings } from "../screens/settings/Settings";
import { Sidebar } from "./sidebar/Sidebar";
import { Foot } from "./sidebar/Foot";
import { UndoToast } from "../screens/archive/UndoToast";
import { ArchivePage } from "../screens/archive/ArchivePage";
import { ActivityPill } from "./status/ActivityPill";
import { useSnapshot, useWork, WorkspaceProvider } from "../app/workspace";

/** Set by main.ts for an unpackaged app started with JUKPO_DIAGNOSTICS=1; a packaged app is never told. */
const showDiagnostics = new URLSearchParams(window.location.search).has("diagnostics");

export function App() {
  return (
    <WorkspaceProvider workspace={workspace}>
      <TooltipProvider>
        <Window />
      </TooltipProvider>
    </WorkspaceProvider>
  );
}

function useAppearance() {
  const { appearance } = useSnapshot();
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(query.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, []);
  const systemReduces = useSystemReducesMotion();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset["theme"] = resolveTheme(appearance.theme, dark);
    root.dataset["text"] = appearance.textSize;
    root.dataset["width"] = appearance.width;
    root.dataset["motion"] = resolveMotion(appearance.reduceMotion, systemReduces) ? "reduced" : "full";
  }, [appearance, dark, systemReduces]);
}

function Window() {
  const snap = useSnapshot();
  const writing = useWork((w) => w.newSpace.open);
  const [searching, setSearching] = useState(false);
  // Remembered on this device (the sidebar file), so a restart finds it as it was left.
  const collapsed = snap.sidebar.collapsed;
  const setCollapsed = (on: boolean) => workspace.sidebar.setCollapsed(on);
  useAppearance();
  const ownFrame = useWindowFrame() === "own";

  // The focus follows the sidebar's button: to "Show the sidebar" when it goes, back to "Collapse" when it returns.
  // Not on the first showing, nor when the stored choice arrives with the start: only when the learner changes it.
  // Only one of the two is drawn at a time, so one ref holds whichever is.
  const toggle = useRef<HTMLButtonElement>(null);
  const first = useRef(true);
  const ready = snap.status === "ready";
  useEffect(() => {
    if (first.current || !ready) {
      first.current = !ready;
      return;
    }
    const t = setTimeout(() => toggle.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [collapsed, ready]);

  useEffect(() => {
    void workspace.start();
    // Another device's changes arrive by sync while the window is away.
    const refresh = () => void workspace.refresh();
    window.addEventListener("focus", refresh);
    // A reload ends the page without asking: what was typed is saved, or kept in the device folder, as the page goes.
    const flush = () => void workspace.notes.flush();
    window.addEventListener("beforeunload", flush);
    // What is ready or worth revisiting depends on the time: ask again once a minute.
    const tick = setInterval(() => workspace.snapshot().route.page !== "settings" && refresh(), 60_000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("beforeunload", flush);
      clearInterval(tick);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        // Not over another dialog (Move to…): a palette on top of a dialog would be two modals fighting for the focus.
        setSearching((open) => (!open && document.querySelector('[role="dialog"]') ? false : !open));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Ctrl/Cmd+Shift+F from any page (All notes too; Ctrl+F stays find in a note): All notes shown, with the cursor in
  // its search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f" &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        askSearch();
        // The page shown, not the route under it: the New space page covers the route it was opened from.
        if (workspace.work.state().newSpace.open || workspace.snapshot().route.page !== "notes")
          workspace.navigation.go({ page: "notes" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex min-h-0 flex-1">
        {collapsed ? (
          <Rail onSearch={() => setSearching(true)} onShow={() => setCollapsed(false)} showRef={toggle} />
        ) : (
          <Sidebar
            onSearch={() => setSearching(true)}
            onCollapse={() => setCollapsed(true)}
            searching={searching}
            collapseRef={toggle}
          />
        )}
        {/* The pane: the page inset 6 px from the frame on its top, right and bottom. */}
        <main
          className={cx(
            "relative mr-1.5 flex min-w-0 flex-1 flex-col overflow-hidden rounded-pane border border-line bg-page",
            ownFrame ? "mb-1.5" : "my-1.5",
          )}
        >
          <div className="relative flex min-h-0 flex-1 flex-col">
            {writing && <NewSpacePage />}
            {!writing && snap.route.page === "home" && <Home />}
            {!writing && snap.route.page === "space" && <SpacePage />}
            {!writing && snap.route.page === "idea" && <IdeaPage />}
            {!writing && snap.route.page === "sitting" && <SittingPage />}
            {!writing && snap.route.page === "settings" && <Settings />}
            {!writing && snap.route.page === "archive" && <ArchivePage />}
            {!writing && snap.route.page === "history" && <HistoryPage />}
            {!writing && snap.route.page === "notes" && <NotesPage />}
            {snap.notice && (
              <div
                role="alert"
                className={cx(
                  "fixed bottom-[calc(1rem+var(--pill-space,0px))] right-4 z-30 flex max-w-sm items-start gap-3",
                  "rounded-panel border border-line bg-card p-3 text-body shadow-float",
                )}
              >
                <span className="flex-1 text-danger">{snap.notice}</span>
                <button type="button" className="text-faint hover:text-ink" onClick={() => workspace.dismissNotice()}>
                  Dismiss
                </button>
              </div>
            )}
            <UndoToast />
            <CustomFailingNotice />
            {/* The test harnesses, inline at the foot: clear of the pill like any page. */}
            {showDiagnostics && (
              <div className="pb-[var(--pill-space,0px)]">
                {showDiagnostics && <Diagnostics diagnostics={core.models.diagnostics} />}
                {showDiagnostics && <TapHarness />}
                {showDiagnostics && <FillHarness />}
                {showDiagnostics && <TypedHarness />}
                {showDiagnostics && <CodeHarness />}
              </div>
            )}
            {/* The pane's foot, always there (theme.css): the pill floats over it, and nothing moves when it does. */}
            <div aria-hidden data-testid="pane-foot" className="pane-foot">
              <span />
              <span />
              <span />
              <span />
            </div>
            <ActivityPill />
          </div>
        </main>
      </div>
      {/* After the page in the document, so the keyboard reaches the window's buttons last; drawn first. */}
      {ownFrame && <WindowBar />}
      <SearchPalette open={searching} onOpenChange={setSearching} />
    </div>
  );
}

/** The sidebar folded away: a 40 px rail with the mark, a way back and search. */
function Rail({ onSearch, onShow, showRef }: { onSearch(): void; onShow(): void; showRef: Ref<HTMLButtonElement> }) {
  return (
    <nav aria-label="Quick actions" className="flex w-10 shrink-0 flex-col items-center gap-2 pt-3">
      <img src={mark} alt="" className="hidden size-5.5 light:block" />
      <img src={markInverse} alt="" className="size-5.5 light:hidden" />
      <Tooltip label="Show the sidebar">
        <Button ref={showRef} variant="quiet" icon aria-label="Show the sidebar" onClick={onShow}>
          <PanelLeftOpen className="size-3.5" />
        </Button>
      </Tooltip>
      <Tooltip label={WORDS.search}>
        <Button variant="quiet" icon aria-label={WORDS.search} onClick={onSearch}>
          <Search className="size-3.5" />
        </Button>
      </Tooltip>
      {/* The sidebar's foot, stacked: the Archive and Settings stay one click away with the sidebar folded. */}
      <div className="flex-1" />
      <Foot stacked />
    </nav>
  );
}
