/**
 * Sort into groups: the items to sort, and two to four groups. Drag an item into
 * a group (dnd-kit, a pointer), or choose it (Enter or Space on the item) and
 * then choose the group (Enter or Space on the group's heading), and it goes
 * there; choose a sorted item the same way to move it, or choose "Not sorted
 * yet" to take it out. Escape drops the choice. Every control is a button, so Tab
 * and Enter do all of it, and an item's name says where it is.
 *
 * The sorting is `value` itself: a slot per item holding its group's id or null
 * (`startingAnswer`); `answerOf(value)` says when every item is placed. Only the
 * item being held is the component's own state.
 *
 * Once answered, each item is a row, marked: in its group, or in the wrong one
 * with the group it belongs to named.
 */
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useId, useState, type ReactNode } from "react";
import type { OptionId, TapQuestion, TapResult } from "../../core";
import { cx } from "../components/cx";
import { ANSWERED } from "../app/words";
import { OptionContent, optionClass } from "./Option";
import type { TapProps } from "./TapChoose";
import { Line } from "../content/prose/Prose";

const POOL = "pool";

export function TapSort(props: TapProps) {
  return props.result ? <Answered question={props.question} result={props.result} /> : <Asking {...props} />;
}

/** The items as sorted, each marked; a wrong one names the group it belongs to. */
function Answered({ question, result }: { question: TapQuestion; result: TapResult }) {
  const text = (id: OptionId | null | undefined) => question.options.find((o) => o.id === id)?.text ?? "";
  const items = question.options.filter((o) => o.side === "left");
  return (
    <ul aria-label="Your sort, item by item" className="flex flex-col gap-2">
      {items.map((item, i) => {
        const m = result.marks.get(item.id);
        const state = m?.verdict === "right" ? "right" : "wrong";
        return (
          <li key={item.id} className={optionClass(state)}>
            <OptionContent
              state={state}
              indicator={null}
              tag={ANSWERED.yourGroup}
              feedback={state === "wrong" && m?.partner ? ANSWERED.belongsIn(text(m.partner)) : null}
            >
              <Line text={item.text} />{" "}
              <span aria-hidden className="text-faint">
                {"→"}
              </span>
              <span className="sr-only">, in</span>{" "}
              {text(result.given[i]) ? <Line text={text(result.given[i])} /> : "—"}
            </OptionContent>
          </li>
        );
      })}
    </ul>
  );
}

function Asking({ question, layout, value, onChange }: TapProps) {
  const [held, setHeld] = useState<OptionId | null>(null);
  const [announce, setAnnounce] = useState("");
  const id = useId();
  const hint = `${id}-hint`;
  const promptId = `${id}-prompt`;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  if (layout.shape !== "sort") return null;
  const { left: items, right: groups } = layout;
  const text = (id: OptionId | null) => [...items, ...groups].find((o) => o.id === id)?.text ?? "";
  const groupOf = (item: OptionId): OptionId | null => value[items.findIndex((x) => x.id === item)] ?? null;

  const place = (item: OptionId, group: OptionId | null) => {
    onChange(items.map((x, i) => (x.id === item ? group : (value[i] ?? null))));
    setAnnounce(group ? `${text(item)} is in ${text(group)}` : `${text(item)} is not sorted`);
    setHeld(null);
  };
  const dropped = (e: DragEndEvent) => {
    const item = items.find((x) => x.id === e.active.id);
    if (!e.over || !item) return;
    if (e.over.id === POOL) return place(item.id, null);
    const group = groups.find((g) => g.id === e.over?.id);
    if (group) place(item.id, group.id);
  };
  const chosen = (id: OptionId) => setHeld(held === id ? null : id);

  const unsorted = items.filter((x) => groupOf(x.id) === null);
  const heldText = held ? text(held) : null;
  return (
    <DndContext sensors={sensors} onDragEnd={dropped} accessibility={{ screenReaderInstructions: { draggable: "" } }}>
      <div
        role="group"
        aria-label="Sort into groups"
        aria-describedby={`${hint} ${promptId}`}
        data-testid="sort"
        className="flex flex-col gap-3"
        onKeyDown={(e) => {
          if (e.key === "Escape" && held) {
            // Escape drops the choice and nothing else (it would otherwise close what the question is in).
            e.stopPropagation();
            setHeld(null);
          }
        }}
      >
        <p id={promptId} className="sr-only">
          {question.prompt}
        </p>
        <Zone
          id={POOL}
          title={ANSWERED.notSorted}
          heldText={heldText}
          onChoose={() => held && place(held, null)}
          disabled={held === null || groupOf(held) === null}
          muted
          count={unsorted.length}
        >
          {unsorted.map((x) => (
            <Chip key={x.id} id={x.id} text={x.text} where={null} held={held === x.id} onChoose={() => chosen(x.id)} />
          ))}
        </Zone>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {groups.map((g) => {
            const inside = items.filter((x) => groupOf(x.id) === g.id);
            return (
              <Zone
                key={g.id}
                id={g.id}
                title={g.text}
                heldText={heldText}
                onChoose={() => held && place(held, g.id)}
                disabled={held === null || groupOf(held) === g.id}
                count={inside.length}
              >
                {inside.map((x) => (
                  <Chip
                    key={x.id}
                    id={x.id}
                    text={x.text}
                    where={g.text}
                    held={held === x.id}
                    onChoose={() => chosen(x.id)}
                  />
                ))}
              </Zone>
            );
          })}
        </div>
      </div>
      <p id={hint} className="sr-only">
        Drag an item into a group, or choose the item and then the group.
      </p>
      <p role="status" className="sr-only">
        {announce}
      </p>
    </DndContext>
  );
}

/**
 * A group (or the pool of items not sorted yet): a drop target, whose heading is also the button that receives the
 * chosen item.
 */
function Zone({
  id,
  title,
  heldText,
  onChoose,
  disabled,
  muted,
  count,
  children,
}: {
  id: OptionId | typeof POOL;
  title: string;
  heldText: string | null;
  onChoose(): void;
  disabled: boolean;
  muted?: boolean;
  count: number;
  children: ReactNode;
}) {
  const drop = useDroppable({ id });
  return (
    <div
      ref={(el) => drop.setNodeRef(el)}
      data-testid={muted ? "sort-pool" : "sort-group"}
      className={cx(
        "flex min-h-16 flex-col gap-2 rounded-control border p-2",
        muted ? "border-dashed border-line" : "border-edge",
        drop.isOver && "border-ring bg-hover",
      )}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onChoose}
        aria-label={
          heldText && !disabled
            ? `${title}: put ${heldText} here`
            : `${title}, ${count} ${count === 1 ? "item" : "items"}`
        }
        className={cx(
          "self-start rounded-chip px-1.5 py-0.5 text-left text-small font-medium",
          muted ? "text-faint" : "text-ink",
          !disabled && "cursor-pointer bg-selected hover:bg-hover",
        )}
      >
        <Line text={title} />
        {!muted && (
          <span aria-hidden className="ml-1.5 text-faint tabular-nums">
            {count}
          </span>
        )}
      </button>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Chip({
  id,
  text,
  where,
  held,
  onChoose,
}: {
  id: OptionId;
  text: string;
  where: string | null;
  held: boolean;
  onChoose(): void;
}) {
  const drag = useDraggable({ id });
  return (
    <button
      type="button"
      ref={(el) => drag.setNodeRef(el)}
      {...drag.listeners}
      aria-pressed={held}
      aria-label={`${text}, ${where ? `in ${where}` : "not sorted yet"}`}
      onClick={onChoose}
      style={drag.transform ? { transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)` } : undefined}
      className={cx(
        optionClass(held ? "picked" : "idle"),
        "relative w-auto cursor-grab touch-none items-center bg-card py-1.5",
        drag.isDragging && "z-10 shadow-float",
      )}
    >
      <Line text={text} />
    </button>
  );
}
