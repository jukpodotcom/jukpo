/**
 * The window: the sidebar and the main area. It starts the workspace, applies
 * the appearance to the document (the theme file reads only these attributes),
 * and listens for Ctrl/Cmd+K. How state flows is in workspace.tsx.
 *
 * Appearance reaches the page as `data-theme` (System already resolved against
 * the operating system's own setting, which only the window knows),
 * `data-text`, `data-width` and `data-motion` on <html>.
 */
import { PanelLeftOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { resolveMotion, resolveTheme } from "../core";
import { Button } from "./components/Button";
import { useSystemReducesMotion } from "./systemMotion";
import { TooltipProvider, Tooltip } from "./components/Tooltip";
import { core, workspace } from "./core";
import { Diagnostics } from "./Diagnostics";
import { Home } from "./spaces/Home";
import { SpacePage } from "./spaces/SpacePage";
import { NewSpaceDialog } from "./spaces/NewSpaceDialog";
import { SearchPalette } from "./search/SearchPalette";
import { Settings } from "./settings/Settings";
import { Sidebar } from "./sidebar/Sidebar";
import { useSnapshot, WorkspaceProvider } from "./workspace";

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
  const [searching, setSearching] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useAppearance();

  // The focus follows the sidebar's button: to "Show the sidebar" when it goes, back to "Collapse" when it returns.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => document.querySelector<HTMLElement>(`[aria-label="${collapsed ? "Show the sidebar" : "Collapse the sidebar"}"]`)?.focus(), 0);
    return () => clearTimeout(t);
  }, [collapsed]);

  useEffect(() => {
    void workspace.start();
    // Another device's changes arrive by sync while the window is away.
    const refresh = () => void workspace.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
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

  return (
    <div className="flex h-full">
      {!collapsed && <Sidebar onSearch={() => setSearching(true)} onCollapse={() => setCollapsed(true)} />}
      <main className="relative min-w-0 flex-1 overflow-y-auto bg-canvas">
        {collapsed && (
          <Tooltip label="Show the sidebar">
            <Button variant="quiet" icon className="absolute left-2 top-2" aria-label="Show the sidebar" onClick={() => setCollapsed(false)}>
              <PanelLeftOpen className="size-4" />
            </Button>
          </Tooltip>
        )}
        {snap.route.page === "home" && <Home />}
        {snap.route.page === "space" && <SpacePage />}
        {snap.route.page === "settings" && <Settings />}
        {snap.notice && (
          <div role="alert" className="fixed bottom-4 right-4 z-30 flex max-w-sm items-start gap-3 rounded-panel border border-line bg-panel p-3 text-sm shadow-float">
            <span className="flex-1 text-danger">{snap.notice}</span>
            <button type="button" className="text-faint hover:text-ink" onClick={() => workspace.dismissNotice()}>
              Dismiss
            </button>
          </div>
        )}
        {showDiagnostics && <Diagnostics models={core.models} />}
      </main>
      <NewSpaceDialog />
      <SearchPalette open={searching} onOpenChange={setSearching} />
    </div>
  );
}
