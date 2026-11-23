/**
 * "Icon and colour": a searchable catalogue of icons and the palette, for one
 * Space. A choice is applied at once (there is nothing to confirm: the tile in
 * the dialog's own head is the preview, and the sidebar changes behind it).
 * The icons and colours are the core's (`ICONS`, `searchIcons`, `COLOURS`); the
 * drawings are icons.ts and the colour values theme.css.
 *
 * Keyboard: the icon grid and the palette are each one radio group (one tab
 * stop; the arrows move through it, Up and Down by rows).
 */
import { Check } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { COLOURS, searchIcons, styleOf, type SpaceId } from "../../core";
import { Button } from "../components/Button";
import { TextInput } from "../components/Controls";
import { Dialog } from "../components/Dialog";
import { cx } from "../components/cx";
import { useSnapshot, useWorkspace } from "../workspace";
import { ICON_COMPONENTS } from "./icons";
import { SpaceTile } from "./SpaceTile";

const COLUMNS = 8;

/** Arrow keys move the focus among a group's radios; `step` is how far Up and Down go. */
function arrows(e: KeyboardEvent<HTMLElement>, step: number) {
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = radios.indexOf(document.activeElement as HTMLElement);
  const by = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: step, ArrowUp: -step } as Record<string, number>)[e.key];
  if (at < 0 || by === undefined) return;
  e.preventDefault();
  radios[Math.min(radios.length - 1, Math.max(0, at + by))]?.focus();
}

/** `returnFocus` finds what takes the focus when the dialog closes: the menu that opened it is gone, so the tile or row of the Space does. */
export function StyleDialog({ space, onClose, returnFocus }: { space: SpaceId | null; onClose(): void; returnFocus?(): HTMLElement | null }) {
  return (
    <Dialog open={space !== null} onOpenChange={(open) => !open && onClose()} title="Icon and colour"
      place="top"
      className="w-[34rem] max-w-[calc(100vw-2rem)]"
      onCloseAutoFocus={(e) => {
        const target = returnFocus?.();
        if (!target) return;
        e.preventDefault();
        setTimeout(() => target.focus(), 0);
      }}
    >
      {/* Mounted only while open, so each opening starts with an empty search. */}
      {space && <Chooser space={space} onClose={onClose} />}
    </Dialog>
  );
}

function Chooser({ space, onClose }: { space: SpaceId; onClose(): void }) {
  const ws = useWorkspace();
  const entry = useSnapshot().spaces.find((s) => s.id === space);
  const [query, setQuery] = useState("");
  const icons = useMemo(() => searchIcons(query), [query]);
  const group = useRef<HTMLDivElement>(null);
  if (!entry) return null;
  const style = styleOf(entry);
  // One tab stop: the chosen icon if it is shown, else the first shown.
  const stop = icons.some((i) => i.id === style.icon) ? style.icon : icons[0]?.id;

  return (
    <div className="p-4 pt-3">
      <div className="mb-3 flex items-center gap-3">
        <SpaceTile space={entry} size="md" />
        <span className="min-w-0 flex-1 truncate text-sm text-soft" title={entry.title}>
          {entry.title}
        </span>
      </div>
      <TextInput autoFocus aria-label="Search icons" placeholder="Search icons: leaf, music, law…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div ref={group} role="radiogroup" aria-label="Icon" onKeyDown={(e) => arrows(e, COLUMNS)} className="mt-3 grid max-h-56 grid-cols-8 gap-1 overflow-y-auto p-0.5">
        {icons.length === 0 && <p className="col-span-8 py-6 text-center text-sm text-faint">No icon matches “{query}”.</p>}
        {icons.map((i) => {
          const Icon = ICON_COMPONENTS[i.id]!;
          const chosen = i.id === style.icon;
          return (
            <button
              key={i.id}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={i.label}
              title={i.label}
              data-icon-choice={i.id}
              tabIndex={i.id === stop ? 0 : -1}
              onClick={() => void ws.setStyle(space, { icon: i.id })}
              className={cx("flex aspect-square items-center justify-center rounded-control text-soft hover:bg-hover hover:text-ink focus-visible:outline-offset-2", chosen ? "bg-selected text-ink shadow-[inset_0_0_0_2px_var(--sage)]" : "")}
            >
              <Icon className="size-5" />
            </button>
          );
        })}
      </div>
      <div role="radiogroup" aria-label="Colour" onKeyDown={(e) => arrows(e, 1)} className="mt-4 flex flex-wrap gap-2">
        {COLOURS.map((c) => {
          const chosen = c.id === style.colour;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={c.label}
              title={c.label}
              data-colour-choice={c.id}
              tabIndex={chosen ? 0 : -1}
              onClick={() => void ws.setStyle(space, { colour: c.id })}
              className={cx("flex size-8 items-center justify-center rounded-full focus-visible:outline-offset-4", chosen && "shadow-[0_0_0_2px_var(--panel),0_0_0_4px_var(--ink)]")}
              style={{ background: `var(--space-${c.id})` }}
            >
              {chosen && <Check className="size-4 text-canvas" />}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex justify-end">
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}
