/**
 * Asking the tutor about selected words: the three ways in (a small floating
 * action by the selection, the right-click menu's two entries, and
 * Ctrl/Cmd+Shift+A), all of which hand the tutor panel the same thing: which
 * of the two ways ("ask" or "explain") and the passage.
 *
 * Mounted by the tutor panel, so it is offered exactly where the panel is (the
 * idea's page, once its lesson is kept) and nowhere else: not in a sitting, not
 * on the Space page, not at the opening problem before it is guessed at. Where
 * on the page is `content/selection.ts`'s (an unanswered question is never
 * marked askable, so it can never be asked about).
 *
 * Hides: following the selection (made with the mouse, the keyboard or a
 * screen reader: all the same `selectionchange`), telling the window whether
 * its right-click menu may offer the two entries (only when that changes, and
 * "no" when this goes), where the floating action is drawn and when it hides
 * (while the pointer is still selecting, after Escape, when the selection goes),
 * and the one polite announcement that an askable selection was made.
 */
import { HelpCircle, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { ABOUT_SELECTION, passageOf, type AboutSelection } from "../../../core";
import { windowPort, usePlatform } from "../../app/core";
import { askableSelection } from "../../content/selection";

/** Room kept between the selection and the action, and from the window's edges. */
const GAP = 6;
const ACTION_HEIGHT = 30;

export function AskSelection({ onAbout }: { onAbout(what: AboutSelection, passage: string): void }) {
  const [found, setFound] = useState<{ passage: string; rect: DOMRect } | null>(null);
  const [pointerDown, setPointerDown] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [announce, setAnnounce] = useState("");
  const current = useRef<string | null>(null);
  const told = useRef(false);
  const bar = useRef<HTMLDivElement>(null);
  const act = useRef(onAbout);
  useEffect(() => {
    act.current = onAbout;
  });
  const mac = usePlatform() === "macos";
  const keys = mac ? "Command+Shift+A" : "Ctrl+Shift+A";

  const about = useCallback((what: AboutSelection) => {
    const passage = current.current;
    if (passage === null) return;
    window.getSelection()?.removeAllRanges();
    act.current(what, passage);
  }, []);

  useEffect(() => {
    const tell = (on: boolean) => {
      if (told.current === on) return;
      told.current = on;
      void windowPort.askable(on).catch(() => undefined);
    };
    const look = () => {
      const sel = askableSelection();
      const passage = sel ? passageOf(sel.text) : null;
      const was = current.current;
      current.current = passage;
      tell(passage !== null);
      setFound(sel && passage !== null ? { passage, rect: sel.rect } : null);
      if (passage !== was) setDismissed(false);
      if (passage !== null && was === null) setAnnounce(`${ABOUT_SELECTION.ask} or ${ABOUT_SELECTION.explain.toLowerCase()}: the selected words. ${keys} asks about them.`);
      if (passage === null) setAnnounce("");
    };
    // The action follows the words when the page scrolls or the window changes size.
    const follow = () => current.current !== null && look();
    // A press on the action itself is not a new selection being made.
    const down = (e: PointerEvent) => e.button === 0 && !(e.target instanceof Node && bar.current?.contains(e.target)) && setPointerDown(true);
    const up = () => setPointerDown(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && current.current !== null) setDismissed(true);
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "a" && current.current !== null) {
        e.preventDefault();
        about("ask");
      }
    };
    const stopMenu = windowPort.onAboutSelection((what) => about(what));
    document.addEventListener("selectionchange", look);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", follow);
    document.addEventListener("scroll", follow, true);
    look();
    return () => {
      stopMenu();
      document.removeEventListener("selectionchange", look);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", follow);
      document.removeEventListener("scroll", follow, true);
      current.current = null;
      tell(false);
    };
  }, [about, keys]);

  const shown = found !== null && !pointerDown && !dismissed;
  return (
    <>
      <p role="status" aria-live="polite" data-testid="ask-selection-status" className="sr-only">{announce}</p>
      {shown && createPortal(<FloatingAction ref={bar} rect={found.rect} keys={keys} onAbout={about} />, document.body)}
    </>
  );
}

/** The two ways, in a small bar above the selection (below it when there is no room above). */
function FloatingAction({ ref, rect, keys, onAbout }: { ref: Ref<HTMLDivElement>; rect: DOMRect; keys: string; onAbout(what: AboutSelection): void }) {
  const above = rect.top - ACTION_HEIGHT - GAP;
  const top = above >= GAP ? above : Math.min(rect.bottom + GAP, window.innerHeight - ACTION_HEIGHT - GAP);
  const left = Math.max(GAP, Math.min(rect.left, window.innerWidth - 300));
  const button = "inline-flex h-6 items-center gap-1.5 rounded-chip px-2 text-small text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Ask the tutor about the selected words"
      data-testid="ask-selection"
      style={{ top, left }}
      className="fixed z-40 flex items-center gap-0.5 rounded-menu border border-line bg-page p-[3px] shadow-float"
      // Pressing a button must not take the selection away.
      onMouseDown={(e) => e.preventDefault()}
    >
      <button type="button" className={button} title={keys} onClick={() => onAbout("ask")}>
        <HelpCircle className="size-3.5 text-faint" aria-hidden /> {ABOUT_SELECTION.ask}
      </button>
      <button type="button" className={button} onClick={() => onAbout("explain")}>
        <Sparkles className="size-3.5 text-faint" aria-hidden /> {ABOUT_SELECTION.explain}
      </button>
    </div>
  );
}
