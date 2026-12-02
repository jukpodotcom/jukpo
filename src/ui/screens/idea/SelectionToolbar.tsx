/**
 * The one small toolbar by selected words on the idea page, and by a highlight the learner presses: everything that
 * can be done with words on the page, in one place, never two bars at once.
 *
 * - Words selected: **Highlight** and **Note** (in a kept lesson's card), **Ask about this** and **Explain this
 *   simpler** (wherever the tutor may be asked, `content/selection.ts` says where). Highlight applies at once and the
 *   toolbar becomes that highlight's; Note highlights the words and opens the note under them.
 * - A highlight pressed (or reached with Tab and opened with Enter): **Note** (add or edit) and **Remove**.
 * - The note: a small box under the highlighted words that saves as it is typed (and when it closes); Escape or a
 *   press elsewhere closes it, and the focus goes back to the highlight. Its words are the study session's
 *   (`Study.marginNote`), so a box put away before they were saved opens again with them.
 *
 * Mounted once by the idea page around its steps (`SelectionTools`); the tutor panel, where it is shown, offers the
 * two ways of asking (`useOfferAsk`), so asking is offered exactly where the panel is and nowhere else.
 *
 * Hides: following the selection (made with the mouse, the keyboard or a screen reader: all the same
 * `selectionchange`), telling the window whether its right-click menu may offer the two ways of asking (only when
 * that changes, and "no" when this goes), Ctrl/Cmd+Shift+A, where the toolbar is drawn and when it hides (while the
 * pointer is still selecting, after Escape, when the selection goes), how the keyboard reaches it (Tab from the
 * selection, arrows along it), and the polite announcements.
 */
import { cx } from "../../components/cx";
import { HelpCircle, Highlighter, Sparkles, StickyNote, Trash2 } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import {
  ABOUT_SELECTION,
  passageOf,
  type AboutSelection,
  type EventId,
  type HighlightPlace,
  type IdeaView,
  type MarginNote,
  type SpaceId,
  type Study,
} from "../../../core";
import { menuPort, usePlatform } from "../../app/core";
import { activate, highlightOf, highlightOnPage, selectionNow, type Quoted } from "../../content/selection";
import { isIdOf } from "../../ids";
import { useAnchored } from "./anchored";
import { NoteBeside } from "./NoteBeside";

/**
 * Asks about `passage`; `from` is the card it was selected in, when it was in one, so the tutor can show where it came
 * from.
 */
type Ask = (what: AboutSelection, passage: string, from: Quoted | null) => void;

/** What the toolbar is by. `at` is where the words were when it opened, for a highlight not drawn yet. */
type Showing =
  | {
      kind: "selection";
      rect: DOMRect;
      passage: string | null;
      from: Quoted | null;
      highlight: { card: string; quote: string; place: HighlightPlace | null } | null;
    }
  | { kind: "highlight"; id: EventId; at: DOMRect | null; focus: boolean }
  | { kind: "note"; id: EventId; at: DOMRect | null; note: MarginNote };

/**
 * Where Tab and the arrows are the text's own (the note's editor, a box): the toolbar is not reached by Tab from there.
 */
const editing = () => !!document.activeElement?.closest("[contenteditable='true'], textarea, input");

const Offer = createContext<(ask: Ask | null) => void>(() => undefined);

/** The tutor panel offers asking about selected words while it is mounted. */
export function useOfferAsk(ask: Ask) {
  const offer = useContext(Offer);
  const latest = useRef(ask);
  useEffect(() => {
    latest.current = ask;
  });
  useEffect(() => {
    offer((what, passage, from) => latest.current(what, passage, from));
    return () => offer(null);
  }, [offer]);
}

/** `space` is the Space the page shows: a note box saves into it even if it closes as the learner leaves. */
export function SelectionTools({
  space,
  study,
  highlights,
  children,
}: {
  space: SpaceId;
  study: Study;
  highlights: IdeaView["highlights"];
  children: ReactNode;
}) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const offer = useCallback((a: Ask | null) => setAsk(() => a), []);
  return (
    <Offer.Provider value={offer}>
      {children}
      <Toolbar space={space} study={study} highlights={highlights} ask={ask} />
    </Offer.Provider>
  );
}

function Toolbar({
  space,
  study,
  highlights,
  ask,
}: {
  space: SpaceId;
  study: Study;
  highlights: IdeaView["highlights"];
  ask: Ask | null;
}) {
  const [showing, setShowing] = useState<Showing | null>(null);
  const [pointerDown, setPointerDown] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [announce, setAnnounce] = useState("");
  // Bumped on scroll and resize, so the toolbar follows the words.
  const [, follow] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const now = useRef<Showing | null>(null);
  const asking = useRef(ask);
  // Handlers read what is shown now; set before any of them can run after a render.
  useLayoutEffect(() => {
    now.current = showing;
    asking.current = ask;
  });
  const told = useRef(false);
  // Where the focus was before Tab took it into the toolbar.
  const before = useRef<HTMLElement | null>(null);
  const mac = usePlatform() === "macos";
  const keys = mac ? "Command+Shift+A" : "Ctrl+Shift+A";

  const about = useCallback((what: AboutSelection) => {
    const s = now.current;
    if (s?.kind !== "selection" || s.passage === null || !asking.current) return;
    window.getSelection()?.removeAllRanges();
    asking.current(what, s.passage, s.from);
  }, []);

  // The selection, and the window's menu told whether it may offer asking.
  useEffect(() => {
    const tell = (on: boolean) => {
      if (told.current === on) return;
      told.current = on;
      void menuPort.askable(on).catch(() => undefined);
    };
    let wasKey: string | null = null;
    // The same words selected again (a new range) bring back a toolbar put away with Escape.
    let wasRange: Range | null = null;
    let said = "";
    const look = () => {
      const sel = selectionNow();
      const passage = sel?.ask != null && asking.current ? passageOf(sel.ask) : null;
      const usable = sel && (passage !== null || sel.highlight !== null) ? { ...sel, passage } : null;
      tell(passage !== null);
      const key = usable
        ? `${usable.passage}\n${usable.highlight?.card}\n${usable.highlight?.quote}\n${usable.highlight?.place?.n}`
        : null;
      const sel0 = window.getSelection();
      const range = sel0 && sel0.rangeCount > 0 ? sel0.getRangeAt(0) : null;
      if (key !== wasKey || range !== wasRange) setDismissed(false);
      wasRange = range;
      if (usable && wasKey === null)
        setAnnounce((said = sayWhat(usable.highlight !== null, usable.passage !== null, !editing(), keys)));
      // The selection gone, what was said of it goes; what was said of a highlight made from it stays.
      if (!usable) setAnnounce((a) => (a === said ? "" : a));
      wasKey = key;
      if (usable)
        setShowing({
          kind: "selection",
          rect: usable.rect,
          passage: usable.passage,
          from: usable.passage !== null ? usable.from : null,
          highlight: usable.highlight,
        });
      // The selection gone: its toolbar goes; a highlight's or a note's stays until it is put away.
      else setShowing((s) => (s?.kind === "selection" ? null : s));
    };
    const onScroll = () => {
      if (now.current?.kind === "selection") look();
      else if (now.current) follow((n) => n + 1);
    };
    document.addEventListener("selectionchange", look);
    window.addEventListener("resize", onScroll);
    document.addEventListener("scroll", onScroll, true);
    look();
    return () => {
      document.removeEventListener("selectionchange", look);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("scroll", onScroll, true);
      tell(false);
    };
  }, [keys, ask]);

  useEffect(() => menuPort.onAboutSelection((what) => about(what)), [about]);

  const close = useCallback((refocus: boolean) => {
    const s = now.current;
    setShowing((x) => (x?.kind === "selection" ? x : null));
    if (s?.kind === "selection") setDismissed(true);
    if (refocus && s && s.kind !== "selection") highlightOnPage(s.id)?.first.focus();
  }, []);

  // Pointer, keys, and presses on a highlight.
  useEffect(() => {
    const inside = (t: EventTarget | null) =>
      t instanceof Node && !!(bar.current?.contains(t) || document.querySelector("[data-note-beside]")?.contains(t));
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || inside(e.target)) return;
      setPointerDown(true);
      // A press elsewhere puts a highlight's toolbar away (a note saves as it closes).
      if (now.current && now.current.kind !== "selection") setShowing(null);
    };
    const up = () => setPointerDown(false);
    const click = (e: MouseEvent) => {
      const id = highlightOf(e.target);
      if (!isIdOf("e", id) || !window.getSelection()?.isCollapsed) return;
      setShowing({ kind: "highlight", id, at: null, focus: false });
    };
    const key = (e: KeyboardEvent) => {
      const s = now.current;
      if (e.key === "Escape" && s && s.kind !== "note") {
        // Put away from inside the toolbar, the focus goes back where it was before Tab took it there.
        const back = s.kind === "selection" && inside(document.activeElement) ? before.current : null;
        close(s.kind === "highlight" || (inside(document.activeElement) && back === null));
        if (back?.isConnected) back.focus({ preventScroll: true });
        before.current = null;
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "a" &&
        s?.kind === "selection" &&
        s.passage !== null
      ) {
        e.preventDefault();
        about("ask");
        return;
      }
      // A highlight reached with Tab opens with Enter or Space, its toolbar focused.
      const on = highlightOf(document.activeElement);
      if ((e.key === "Enter" || e.key === " ") && isIdOf("e", on) && !inside(document.activeElement)) {
        e.preventDefault();
        setShowing({ kind: "highlight", id: on, at: null, focus: true });
        return;
      }
      // From the selected words, Tab goes into the toolbar.
      if (
        e.key === "Tab" &&
        !e.shiftKey &&
        s?.kind === "selection" &&
        !inside(document.activeElement) &&
        !editing() &&
        bar.current
      ) {
        e.preventDefault();
        before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        bar.current.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("click", click);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("click", click);
      window.removeEventListener("keydown", key);
    };
  }, [about, close]);

  // The highlight acted on is shown so (drawn again when the record is read again, so looked for each time).
  const active = showing && showing.kind !== "selection" ? showing.id : null;
  useEffect(() => (active === null ? undefined : activate(active)), [active, highlights]);

  // A highlight's toolbar opened from the keyboard takes the focus.
  useEffect(() => {
    if (showing?.kind === "highlight" && showing.focus) bar.current?.querySelector("button")?.focus();
  }, [showing]);

  // A highlight taken off elsewhere (the notes panel, another device) takes its toolbar with it.
  const gone = showing && showing.kind !== "selection" && !highlights.some((h) => h.id === showing.id);
  const known = useRef(new Set<string>());
  useEffect(() => {
    for (const h of highlights) known.current.add(h.id);
  }, [highlights]);
  useEffect(() => {
    if (gone && known.current.has(showing.id)) setShowing(null);
  }, [gone, showing]);

  /**
   * The note box on highlight `id`, its words the session's: taken as it opens, so what it saves goes to this Space
   * whatever is shown by then.
   */
  const noteOn = (id: EventId, at: DOMRect | null): Showing => ({
    kind: "note",
    id,
    at,
    note: study.highlights.marginNote(space, id, highlights.find((h) => h.id === id)?.note ?? ""),
  });

  const highlight = async (note: boolean) => {
    const s = now.current;
    if (s?.kind !== "selection" || !s.highlight || !isIdOf("c", s.highlight.card)) return;
    const keyboard = bar.current?.contains(document.activeElement) ?? false;
    const id = await study.highlights.add(
      s.highlight.card,
      s.highlight.quote,
      undefined,
      s.highlight.place ?? undefined,
    );
    window.getSelection()?.removeAllRanges();
    if (id === null) return setShowing(null);
    setAnnounce(note ? "Highlighted. Write your note." : "Highlighted.");
    setShowing(note ? noteOn(id, s.rect) : { kind: "highlight", id, at: s.rect, focus: keyboard });
  };

  const remove = (id: EventId) => {
    // The focus goes to the card the highlight was in, not to the page's top.
    const card = highlightOnPage(id)?.first.closest<HTMLElement>("[data-highlight-card]");
    void study.highlights.remove(id);
    setShowing(null);
    setAnnounce("Highlight removed.");
    if (card && bar.current?.contains(document.activeElement)) {
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
    }
  };

  let content: ReactNode = null;
  if (showing?.kind === "selection" && !pointerDown && !dismissed) {
    content = (
      <Bar ref={bar} rect={showing.rect} label="What to do with the selected words">
        {showing.highlight && (
          <>
            <Tool icon={Highlighter} label="Highlight" onClick={() => void highlight(false)} />
            <Tool icon={StickyNote} label="Note" onClick={() => void highlight(true)} />
          </>
        )}
        {showing.highlight && showing.passage !== null && <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />}
        {showing.passage !== null && (
          <>
            <Tool icon={HelpCircle} label={ABOUT_SELECTION.ask} title={keys} onClick={() => about("ask")} />
            <Tool icon={Sparkles} label={ABOUT_SELECTION.explain} onClick={() => about("explain")} />
          </>
        )}
      </Bar>
    );
  } else if (showing?.kind === "highlight") {
    const rect = highlightOnPage(showing.id)?.rect ?? showing.at;
    const noted = highlights.find((h) => h.id === showing.id)?.note != null;
    if (rect)
      content = (
        <Bar ref={bar} rect={rect} label="Your highlight">
          <Tool
            icon={StickyNote}
            label={noted ? "Edit note" : "Add note"}
            onClick={() => setShowing(noteOn(showing.id, showing.at))}
          />
          <Tool icon={Trash2} label="Remove" onClick={() => remove(showing.id)} />
        </Bar>
      );
  } else if (showing?.kind === "note") {
    const rect = highlightOnPage(showing.id)?.rect ?? showing.at;
    if (rect)
      content = (
        <NoteBeside
          key={showing.id}
          rect={rect}
          quote={highlights.find((h) => h.id === showing.id)?.quote ?? ""}
          note={showing.note}
          onClose={(refocus) => {
            setShowing(null);
            if (refocus) highlightOnPage(showing.id)?.first.focus();
          }}
        />
      );
  }

  return (
    <>
      <p role="status" aria-live="polite" data-testid="selection-status" className="sr-only">
        {announce}
      </p>
      {content && createPortal(content, document.body)}
    </>
  );
}

/** What the announcement says the selected words can have done to them. */
function sayWhat(highlight: boolean, ask: boolean, tab: boolean, keys: string): string {
  const ways = [
    ...(highlight ? ["Highlight", "note"] : []),
    ...(ask ? [ABOUT_SELECTION.ask.toLowerCase(), ABOUT_SELECTION.explain.toLowerCase()] : []),
  ];
  const list = ways.length > 1 ? `${ways.slice(0, -1).join(", ")} or ${ways.at(-1)}` : (ways[0] ?? "");
  const capitalised = `${list.charAt(0).toUpperCase()}${list.slice(1)}`;
  const tabHint = tab ? " Tab goes to the toolbar." : "";
  const askHint = ask ? ` ${keys} asks about them.` : "";
  return `${capitalised}: the selected words.${tabHint}${askHint}`;
}

/** The toolbar: above the words, or under them when there is no room above; arrows move along it. */
function Bar({
  ref,
  rect,
  label,
  children,
}: {
  ref: Ref<HTMLDivElement>;
  rect: DOMRect;
  label: string;
  children: ReactNode;
}) {
  const own = useRef<HTMLDivElement>(null);
  const { top, left } = useAnchored(own, rect, "above", { w: 0, h: 30 });
  return (
    <div
      ref={(el) => {
        own.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      role="toolbar"
      aria-label={label}
      data-testid="selection-toolbar"
      style={{ top, left }}
      className="fixed z-40 flex items-center gap-0.5 rounded-menu border border-line bg-page p-[3px] shadow-float"
      // Pressing a button must not take the selection away.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const buttons = [...e.currentTarget.querySelectorAll("button")];
        const active = document.activeElement;
        const at = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
        buttons[(at + (e.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
        e.preventDefault();
      }}
    >
      {children}
    </div>
  );
}

function Tool({
  icon: Icon,
  label,
  title,
  onClick,
}: {
  icon: typeof Highlighter;
  label: string;
  title?: string;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cx(
        "inline-flex h-6 items-center gap-1.5 rounded-chip px-2 text-small",
        "text-ink hover:bg-hover focus-visible:outline-2",
        "focus-visible:outline-ring",
      )}
    >
      <Icon className="size-3.5 text-faint" aria-hidden /> {label}
    </button>
  );
}
