/**
 * The note picker at the top of the notes panel: the shown note's name with a
 * chevron, which opens a searchable list of every note the Space can have
 * (picker.ts says which, in what groups). Choosing a row shows that note, as
 * the learner's own choice. Its foot opens the shown note on All notes, the page
 * that holds every Space's notes (which, the other way, has Open idea).
 *
 * The keyboard: the trigger opens on Enter, Space or Down; the search field
 * has the focus while the list is open, Up and Down move through the rows
 * (wrapping), Home and End jump, Enter chooses, Escape closes and gives the
 * focus back to the trigger. The list is a combobox's listbox, so a screen
 * reader hears the active row as it moves.
 */
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, LibraryBig, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CardView } from "../../core";
import { cx } from "../components/cx";
import { pickerGroups, type PickerArea, type PickerRow } from "./picker";

export function NotePicker({
  cards,
  areas,
  idea,
  current,
  title,
  area,
  covered,
  onChoose,
  onOpenAll,
}: {
  cards: readonly CardView[];
  areas: readonly PickerArea[] | null;
  /** The idea the page is about, listed first as "This idea". */ idea: string | null;
  current: string;
  title: string;
  area: string | null;
  /**
   * The notes are covered (core/notes/notes-cover.ts): rows keep their names but not their words, so opening the list
   * is not reading.
   */
  covered: boolean;
  onChoose(key: string): void;
  /** Opens the shown note on All notes. */ onOpenAll(): void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const groups = useMemo(() => pickerGroups(cards, areas, idea, search), [cards, areas, idea, search]);
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (row: PickerRow | undefined) => {
    if (!row) return;
    setOpen(false);
    onChoose(row.key);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const n = rows.length;
    if (n === 0) return;
    const go = (to: number) => {
      e.preventDefault();
      setActive(((to % n) + n) % n);
    };
    if (e.key === "ArrowDown") go(active + 1);
    else if (e.key === "ArrowUp") go(active - 1);
    else if (e.key === "PageDown") go(Math.min(n - 1, active + 8));
    else if (e.key === "PageUp") go(Math.max(0, active - 8));
    else if (e.key === "Home" && !search) go(0);
    else if (e.key === "End" && !search) go(n - 1);
    else if (e.key === "Enter") {
      e.preventDefault();
      choose(rows[active]);
    }
  };

  let index = -1;
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        // Opening starts with no search, on the note shown.
        if (next) {
          setSearch("");
          setActive(
            Math.max(
              0,
              pickerGroups(cards, areas, idea, "")
                .flatMap((g) => g.rows)
                .findIndex((r) => r.key === current),
            ),
          );
        }
        setOpen(next);
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          data-testid="note-picker"
          aria-label={`Note: ${title}. Choose another note`}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.currentTarget.click();
            }
          }}
          className={cx(
            "group flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-control px-2 text-left",
            "hover:bg-hover data-[state=open]:bg-hover",
          )}
        >
          <span className="min-w-0 truncate text-body font-semibold">{title}</span>
          {area && <span className="min-w-0 shrink-[100] truncate text-small text-faint">{area}</span>}
          <ChevronDown
            className="size-3.5 shrink-0 text-faint transition-transform group-data-[state=open]:rotate-180"
            aria-hidden
          />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            document.getElementById(`${id}-search`)?.focus();
          }}
          aria-label="Choose a note"
          className={cx(
            "z-50 flex max-h-[min(440px,var(--radix-popover-content-available-height))]",
            "w-[min(340px,calc(100vw-16px))] flex-col overflow-hidden rounded-menu border border-line bg-page",
            "text-small text-ink shadow-float",
          )}
        >
          <label className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
            <Search className="size-3.5 shrink-0 text-faint" aria-hidden />
            <input
              id={`${id}-search`}
              role="combobox"
              aria-expanded
              aria-controls={`${id}-list`}
              aria-activedescendant={rows[active] ? `${id}-row-${active}` : undefined}
              aria-autocomplete="list"
              aria-label="Find a note"
              placeholder="Find a note or an idea"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
              className="min-w-0 flex-1 bg-transparent text-small outline-none placeholder:text-faint"
            />
          </label>
          <div
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label="Notes"
            className="min-h-0 flex-1 overflow-y-auto p-[3px]"
          >
            {rows.length === 0 && <p className="px-2.5 py-3 text-small text-faint">No note or idea is called that.</p>}
            {groups.map((g) => (
              <div key={g.label} role="group" aria-label={g.label} className="pb-1">
                <p
                  aria-hidden
                  className="truncate px-2 pb-0.5 pt-2 text-eyebrow font-semibold uppercase tracking-wide text-faint"
                >
                  {g.label}
                </p>
                {g.rows.map((r) => {
                  const i = ++index;
                  const on = r.key === current;
                  return (
                    <div
                      key={r.key}
                      id={`${id}-row-${i}`}
                      data-index={i}
                      data-key={r.key}
                      role="option"
                      aria-selected={i === active}
                      aria-current={on || undefined}
                      onMouseMove={() => i !== active && setActive(i)}
                      onClick={() => choose(r)}
                      className={cx(
                        "flex cursor-default select-none items-start gap-2 rounded-chip px-2 py-1.5",
                        i === active && "bg-hover",
                      )}
                    >
                      {/* Filled: something is written in it. Hollow: nothing yet. */}
                      <span
                        aria-hidden
                        className={cx(
                          "mt-[5px] size-1.5 shrink-0 rounded-full",
                          r.preview ? "bg-soft" : "border border-faint",
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={cx("block truncate", on && "font-semibold", !r.preview && "text-soft")}>
                          {r.title}
                        </span>
                        {r.preview ? (
                          !covered && <span className="block truncate text-tiny text-faint">{r.preview}</span>
                        ) : (
                          <span className="sr-only">{r.exists ? "Nothing written yet" : "No note yet"}</span>
                        )}
                      </span>
                      {!r.preview && (
                        <span aria-hidden className="shrink-0 pt-px text-tiny text-faint">
                          {r.exists ? "Empty" : "No note"}
                        </span>
                      )}
                      {on && <Check className="mt-0.5 size-3.5 shrink-0 text-soft" aria-hidden />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <button
            type="button"
            data-testid="open-all-notes"
            onClick={() => {
              setOpen(false);
              onOpenAll();
            }}
            className={cx(
              "flex h-8 shrink-0 items-center gap-2 border-t border-line px-3 text-left text-small text-soft",
              "hover:bg-hover hover:text-ink focus-visible:bg-hover focus-visible:outline-none",
            )}
          >
            <LibraryBig className="size-3.5 shrink-0 text-faint" aria-hidden />
            Open in All notes
          </button>
          <p aria-hidden className="flex shrink-0 gap-3 border-t border-line px-3 py-1.5 text-tiny text-faint">
            <span>
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> to move
            </span>
            <span>
              <Kbd>Enter</Kbd> to open
            </span>
            <span>
              <Kbd>Esc</Kbd> to close
            </span>
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Kbd = ({ children }: { children: string }) => (
  <kbd className="mr-0.5 rounded-[3px] bg-recessed px-1 font-mono text-[10px] text-soft">{children}</kbd>
);
