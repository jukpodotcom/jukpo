/**
 * "Icon and colour": a hue ring (36 hues) and a searchable grid of every Lucide icon,
 * for one Space. A choice is applied at once (there is nothing to confirm: the tile in
 * the dialog's own head is the preview, and the sidebar changes behind it), and "Remove
 * icon" gives the Space no icon again. The hues and icons are the core's (`HUES`,
 * `searchIcons`, `NO_ICON`); the drawings are Lucide.tsx and the colours `hueCss`.
 *
 * The icon grid is virtualised (about 2,000 icons, a screenful drawn), is one radio group
 * and one tab stop, and the arrows walk it (Up and Down by rows). The ring is the same:
 * one tab stop, the arrows move the focus round it, Space or Enter chooses.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../components/Button";
import {
  colourOfHue,
  HUES,
  iconsLoaded,
  NO_ICON,
  searchIcons,
  whenIconsLoaded,
  styleOf,
  type IconEntry,
  type SpaceId,
} from "../../core";
import { TextInput } from "../components/Controls";
import { Dialog } from "../components/Dialog";
import { cx } from "../components/cx";
import { useSnapshot, useWorkspace } from "../app/workspace";
import { Lucide } from "./Lucide";
import { hueCss, SpaceTile } from "./SpaceTile";

const COLUMNS = 11;
const ICON_STEP_BY_KEY: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowLeft: -1,
  ArrowDown: COLUMNS,
  ArrowUp: -COLUMNS,
};
const HUE_STEP_BY_KEY: Readonly<Record<string, number>> = {
  ArrowRight: 10,
  ArrowDown: 10,
  ArrowLeft: -10,
  ArrowUp: -10,
};
const CELL = 36;
const VIEW = 300;

/**
 * The grid of icons: only the rows in view (and a few beyond) are drawn. One radio group, one tab stop (the chosen
 * icon, else the first), the arrows walk it by one and by a row, Home and End go to its ends; the focus is kept on
 * the walked-to icon even when it has to be scrolled into view and drawn first. The icon that holds the tab stop
 * is always drawn, wherever the grid is scrolled to, so the grid can always be tabbed into.
 */
function IconGrid({
  icons,
  chosen,
  colour,
  onChoose,
}: {
  icons: readonly IconEntry[];
  chosen: string | null;
  colour: string;
  onChoose(id: string): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const found = icons.findIndex((i) => i.id === chosen);
  // Opens with the chosen icon in view, in the middle.
  const [top, setTop] = useState(found >= 0 ? Math.max(0, Math.floor(found / COLUMNS) * CELL - VIEW / 2) : 0);
  const [active, setActive] = useState(found >= 0 ? found : 0);
  const focusAfter = useRef(false);
  const at = Math.min(active, Math.max(0, icons.length - 1));
  const rows = Math.ceil(icons.length / COLUMNS);
  // The scroll position as the browser holds it: a list that has become shorter pulls it back before the scroll event
  // says so.
  const seen = Math.min(top, Math.max(0, rows * CELL - VIEW));
  const first = Math.max(0, Math.floor(seen / CELL) - 2);
  const last = Math.min(rows, Math.ceil((seen + VIEW) / CELL) + 2);
  const drawn = Array.from(
    { length: Math.max(0, Math.min(icons.length, last * COLUMNS) - first * COLUMNS) },
    (_, k) => first * COLUMNS + k,
  );
  if (icons.length > 0 && !drawn.includes(at)) drawn.push(at);

  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = top;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A walk by keyboard ends with the focus on the walked-to icon, once it is drawn.
  useEffect(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    box.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.focus();
  });

  const walk = (e: KeyboardEvent<HTMLElement>) => {
    const by = ICON_STEP_BY_KEY[e.key];
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? icons.length - 1
          : by === undefined
            ? null
            : Math.min(icons.length - 1, Math.max(0, at + by));
    if (to === null) return;
    e.preventDefault();
    setActive(to);
    const el = box.current;
    if (el) {
      const y = Math.floor(to / COLUMNS) * CELL;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + CELL > el.scrollTop + VIEW) el.scrollTop = y + CELL - VIEW;
      setTop(el.scrollTop);
    }
    focusAfter.current = true;
  };

  if (icons.length === 0) return <p className="py-6 text-center text-body text-faint">No icon matches.</p>;
  return (
    <div
      ref={box}
      role="radiogroup"
      aria-label="Icon"
      onKeyDown={walk}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      className="relative overflow-y-auto"
      style={{ height: Math.min(VIEW, rows * CELL) }}
    >
      <div style={{ height: rows * CELL, position: "relative" }}>
        {drawn.map((index) => {
          const i = icons[index];
          if (!i) return null;
          const on = i.id === chosen;
          return (
            <button
              key={i.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={i.label}
              title={i.label}
              data-icon-choice={i.id}
              data-index={index}
              tabIndex={index === at ? 0 : -1}
              onFocus={() => setActive(index)}
              onClick={() => onChoose(i.id)}
              className={cx(
                "absolute flex items-center justify-center rounded-control hover:bg-hover",
                on && "shadow-[inset_0_0_0_1px_var(--ink)]",
              )}
              style={{
                left: (index % COLUMNS) * CELL,
                top: Math.floor(index / COLUMNS) * CELL,
                width: CELL,
                height: CELL,
                color: colour,
              }}
            >
              <Lucide name={i.id} className="size-[18px]" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * `returnFocus` finds what takes the focus when the dialog closes: the menu that opened it is gone, so the tile or row
 * of the Space does.
 */
export function StyleDialog({
  space,
  onClose,
  returnFocus,
}: {
  space: SpaceId | null;
  onClose(): void;
  returnFocus?(): HTMLElement | null;
}) {
  const entry = useSnapshot().spaces.find((s) => s.id === space);
  return (
    <Dialog
      open={space !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Icon and colour"
      subtitle={entry?.title}
      top={48}
      className="w-[460px] max-h-[calc(100vh-64px)] max-w-[calc(100vw-2rem)]"
      returnFocus={returnFocus}
    >
      {/* Mounted only while open, so each opening starts with an empty search. */}
      {space && <Chooser space={space} />}
    </Dialog>
  );
}

function Chooser({ space }: { space: SpaceId }) {
  const ws = useWorkspace();
  const entry = useSnapshot().spaces.find((s) => s.id === space);
  const [query, setQuery] = useState("");
  // The icon names and tags are read once, when first wanted: the grid waits for them.
  const [ready, setReady] = useState(iconsLoaded());
  useEffect(() => {
    if (!ready) void whenIconsLoaded().then(() => setReady(true));
  }, [ready]);
  const icons = useMemo(() => (ready ? searchIcons(query) : []), [query, ready]);
  if (!entry) return null;
  const style = styleOf(entry);
  const colour = hueCss(style.hue);
  const choose = (degrees: number) => void ws.spaces.setStyle(space, { colour: colourOfHue(degrees) });
  // The ring is one radio group and one tab stop: the chosen hue. The arrows go round it moving the focus (a choice is
  // written to the record, so one is made with Space or Enter, not by passing over a hue); Home and End go to the top
  // and the last.
  const onRing = (e: KeyboardEvent<HTMLElement>) => {
    const by = HUE_STEP_BY_KEY[e.key];
    const active = document.activeElement;
    const at = Number((active instanceof HTMLElement ? active.dataset["hueChoice"] : undefined) ?? style.hue);
    const next = e.key === "Home" ? 0 : e.key === "End" ? 350 : by === undefined ? null : (at + by + 360) % 360;
    if (next === null) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(`[data-hue-choice="${next}"]`)?.focus();
  };
  return (
    <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
      <section className="flex flex-col gap-2">
        <h3 className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Colour</h3>
        <div role="radiogroup" aria-label="Hue" onKeyDown={onRing} className="relative mx-auto size-[232px]">
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <SpaceTile space={entry} size="xl" />
          </div>
          {HUES.map((h) => {
            const chosen = h === style.hue;
            const at = (h * Math.PI) / 180;
            return (
              <button
                key={h}
                type="button"
                role="radio"
                aria-checked={chosen}
                aria-label={`Hue ${h}°`}
                title={`${h}°`}
                data-hue-choice={h}
                tabIndex={chosen || (h === 0 && !HUES.includes(style.hue)) ? 0 : -1}
                onClick={() => choose(h)}
                className={cx(
                  "absolute size-4 rounded-full",
                  chosen && "shadow-[0_0_0_2px_var(--page),0_0_0_4px_var(--ink)]",
                )}
                style={{ left: 116 + 107 * Math.sin(at) - 8, top: 116 - 107 * Math.cos(at) - 8, background: hueCss(h) }}
              />
            );
          })}
        </div>
        <p className="text-center text-small text-faint">Any of 36 hues around the ring.</p>
      </section>
      <section className="flex min-h-0 flex-col gap-2">
        <h3 className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Icon</h3>
        <div className="flex items-center gap-2">
          <TextInput
            data-autofocus=""
            aria-label="Search icons"
            placeholder="Search icons"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            variant="quiet"
            disabled={style.icon === null}
            onClick={() => void ws.spaces.setStyle(space, { icon: NO_ICON })}
          >
            Remove icon
          </Button>
        </div>
        {ready ? (
          <IconGrid
            key={query}
            icons={icons}
            chosen={style.icon}
            colour={colour}
            onChoose={(id) => void ws.spaces.setStyle(space, { icon: id })}
          />
        ) : (
          <p className="py-6 text-center text-body text-faint">Loading icons…</p>
        )}
      </section>
    </div>
  );
}
