/**
 * Put the steps in order. Each row has a handle: drag it (dnd-kit, a pointer),
 * or focus it and press ArrowUp or ArrowDown to move the row (a keyboard). The
 * answer is always the whole order as it stands, so `value` must be a full
 * list (`startingAnswer` gives the first one) and `onChange` returns another.
 *
 * Once answered, the steps stand in the right order, each marked: in place, or
 * where the learner had it. The right order is shown where the steps are, not
 * repeated under them.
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
import { GripVertical } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { answerOf, type OptionId, type TapQuestion, type TapResult } from "../../core";
import { cx } from "../components/cx";
import { ANSWERED } from "../app/words";
import { OptionContent, optionClass } from "./Option";
import type { TapProps } from "./TapChoose";
import { Line } from "../content/prose/Prose";

function moved(ids: readonly OptionId[], id: OptionId, to: number): OptionId[] {
  const from = ids.indexOf(id);
  if (from < 0 || to < 0 || to >= ids.length || to === from) return [...ids];
  const out = ids.filter((x) => x !== id);
  out.splice(to, 0, id);
  return out;
}

export function TapOrder(props: TapProps) {
  return props.result ? <Answered question={props.question} result={props.result} /> : <Asking {...props} />;
}

/** The steps in the right order, each marked: in place, or where the learner had it. */
function Answered({ question, result }: { question: TapQuestion; result: TapResult }) {
  const text = new Map(question.options.map((o) => [o.id, o.text] as const));
  return (
    <ol aria-label={question.prompt} className="flex flex-col gap-2">
      {question.key.map((id, i) => {
        const m = result.marks.get(id);
        const state = m?.verdict === "right" ? "right" : "wrong";
        return (
          <li key={id} className={optionClass(state)}>
            <OptionContent
              state={state}
              indicator={null}
              tag={state === "right" ? ANSWERED.inPlace : m?.placed ? ANSWERED.placed(m.placed) : null}
            >
              <span aria-hidden className="mr-2 text-faint tabular-nums">
                {i + 1}.
              </span>
              <Line text={text.get(id) ?? ""} />
            </OptionContent>
          </li>
        );
      })}
    </ol>
  );
}

function Asking({ question, layout, value: draft, onChange }: TapProps) {
  const value = answerOf(draft) ?? [];
  const [announce, setAnnounce] = useState("");
  const hint = `${useId()}-hint`;
  const focusId = useRef<OptionId | null>(null);
  const handles = useRef(new Map<OptionId, HTMLButtonElement>());
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const texts = new Map(("options" in layout ? layout.options : []).map((o) => [o.id, o.text] as const));

  // A moved row is a new place in the list; keep the keyboard where it was.
  // The focus is given back once, and only if the move lost it.
  useEffect(() => {
    const id = focusId.current;
    focusId.current = null;
    const handle = id ? handles.current.get(id) : undefined;
    if (handle && (document.activeElement === document.body || document.activeElement === null)) handle.focus();
  });

  const move = (id: OptionId, to: number, byKey: boolean) => {
    const next = moved(value, id, to);
    if (next.every((x, i) => x === value[i])) return;
    focusId.current = byKey ? id : null;
    setAnnounce(`${texts.get(id) ?? ""}, position ${next.indexOf(id) + 1} of ${next.length}`);
    onChange(next);
  };

  // dnd-kit's own announcements name ids; these say the step's words and its place.
  const optionOf = (id: unknown) => value.find((v) => v === id);
  const say = (id: unknown, verb: string, over?: unknown) => {
    const option = optionOf(id);
    const name = (option && texts.get(option)) ?? "";
    const target = optionOf(over ?? id);
    const at = target ? value.indexOf(target) + 1 : 0;
    return `${verb} ${name}${at ? `, position ${at} of ${value.length}` : ""}`;
  };
  const announcements = {
    onDragStart: ({ active }: { active: { id: unknown } }) => say(active.id, "Picked up"),
    onDragOver: ({ active, over }: { active: { id: unknown }; over: { id: unknown } | null }) =>
      over ? say(active.id, "Over position of", over.id) : "",
    onDragEnd: ({ active }: { active: { id: unknown } }) => say(active.id, "Dropped"),
    onDragCancel: ({ active }: { active: { id: unknown } }) => say(active.id, "Put back"),
  };

  const dropped = (e: DragEndEvent) => {
    const active = optionOf(e.active.id);
    const over = optionOf(e.over?.id);
    if (active && over && active !== over) move(active, value.indexOf(over), false);
  };

  return (
    <DndContext
      sensors={sensors}
      onDragEnd={dropped}
      accessibility={{ announcements, screenReaderInstructions: { draggable: "" } }}
    >
      <ol aria-label={question.prompt} aria-describedby={hint} className="flex flex-col gap-2">
        {value.map((id, i) => (
          <Row
            key={id}
            id={id}
            index={i}
            total={value.length}
            text={texts.get(id) ?? ""}
            register={(el) => (el ? handles.current.set(id, el) : handles.current.delete(id))}
            onKey={(k) => move(id, i + (k === "ArrowUp" ? -1 : 1), true)}
          />
        ))}
      </ol>
      <p id={hint} className="sr-only">
        Drag a step, or focus its handle and press the up or down arrow to move it.
      </p>
      <p role="status" className="sr-only">
        {announce}
      </p>
    </DndContext>
  );
}

function Row({
  id,
  index,
  total,
  text,
  register,
  onKey,
}: {
  id: OptionId;
  index: number;
  total: number;
  text: string;
  register(el: HTMLButtonElement | null): void;
  onKey(k: "ArrowUp" | "ArrowDown"): void;
}) {
  const drop = useDroppable({ id });
  const drag = useDraggable({ id });
  return (
    <li
      ref={(el) => {
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      style={drag.transform ? { transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)` } : undefined}
      className={cx(
        "relative flex items-center gap-2.5 rounded-control border border-edge bg-card px-2 py-1.5 text-body text-ink",
        drag.isDragging && "z-10 shadow-float",
        drop.isOver && !drag.isDragging && "border-ring bg-hover",
      )}
    >
      <button
        type="button"
        ref={(el) => {
          drag.setActivatorNodeRef(el);
          register(el);
        }}
        {...drag.listeners}
        aria-label={`${text}, position ${index + 1} of ${total}`}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            onKey(e.key);
          }
        }}
        className={cx(
          "inline-flex size-5.5 shrink-0 cursor-grab touch-none items-center justify-center rounded-chip",
          "text-faint hover:bg-hover hover:text-ink",
        )}
      >
        <GripVertical className="size-3.5" aria-hidden />
      </button>
      <span aria-hidden className="w-4 shrink-0 text-faint tabular-nums">
        {index + 1}.
      </span>
      <span className="min-w-0 flex-1">
        <Line text={text} />
      </span>
    </li>
  );
}
