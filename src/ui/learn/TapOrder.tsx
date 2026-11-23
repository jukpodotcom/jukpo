/**
 * Put the steps in order. Each row has a handle: drag it (dnd-kit, a pointer),
 * or focus it and press ArrowUp or ArrowDown to move the row (a keyboard). The
 * answer is always the whole order as it stands, so `value` must be a full
 * list (`startingAnswer` gives the first one) and `onChange` returns another.
 */
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { answerOf, type OptionId } from "../../core";
import { cx } from "../components/cx";
import type { TapProps } from "./TapChoose";

function moved(ids: readonly OptionId[], id: OptionId, to: number): OptionId[] {
  const from = ids.indexOf(id);
  if (from < 0 || to < 0 || to >= ids.length || to === from) return [...ids];
  const out = ids.filter((x) => x !== id);
  out.splice(to, 0, id);
  return out;
}

export function TapOrder({ question, layout, value: draft, onChange, disabled }: TapProps) {
  const value = answerOf(draft) ?? [];
  const [announce, setAnnounce] = useState("");
  const hint = `${useId()}-hint`;
  const focusId = useRef<OptionId | null>(null);
  const handles = useRef(new Map<OptionId, HTMLButtonElement>());
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const texts = new Map((layout.shape === "match" ? [] : layout.options).map((o) => [o.id, o.text] as const));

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
  const say = (id: unknown, verb: string, over?: unknown) => {
    const name = texts.get(id as OptionId) ?? "";
    const at = value.indexOf((over ?? id) as OptionId) + 1;
    return `${verb} ${name}${at ? `, position ${at} of ${value.length}` : ""}`;
  };
  const announcements = {
    onDragStart: ({ active }: { active: { id: unknown } }) => say(active.id, "Picked up"),
    onDragOver: ({ active, over }: { active: { id: unknown }; over: { id: unknown } | null }) => (over ? say(active.id, "Over position of", over.id) : ""),
    onDragEnd: ({ active }: { active: { id: unknown } }) => say(active.id, "Dropped"),
    onDragCancel: ({ active }: { active: { id: unknown } }) => say(active.id, "Put back"),
  };

  const dropped = (e: DragEndEvent) => {
    if (e.over && e.active.id !== e.over.id) move(e.active.id as OptionId, value.indexOf(e.over.id as OptionId), false);
  };

  return (
    <DndContext sensors={sensors} onDragEnd={dropped} accessibility={{ announcements, screenReaderInstructions: { draggable: "" } }}>
      <ol aria-label={question.prompt} aria-describedby={hint} className="flex flex-col gap-2">
        {value.map((id, i) => (
          <Row
            key={id}
            id={id}
            index={i}
            total={value.length}
            text={texts.get(id) ?? ""}
            disabled={disabled}
            register={(el) => (el ? handles.current.set(id, el) : handles.current.delete(id))}
            onKey={(k) => move(id, i + (k === "ArrowUp" ? -1 : 1), true)}
          />
        ))}
      </ol>
      <p id={hint} className="sr-only">Drag a step, or focus its handle and press the up or down arrow to move it.</p>
      <p role="status" className="sr-only">{announce}</p>
    </DndContext>
  );
}

function Row({ id, index, total, text, disabled, register, onKey }: { id: OptionId; index: number; total: number; text: string; disabled: boolean | undefined; register(el: HTMLButtonElement | null): void; onKey(k: "ArrowUp" | "ArrowDown"): void }) {
  const drop = useDroppable({ id });
  const drag = useDraggable({ id, disabled });
  return (
    <li
      ref={(el) => {
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      style={drag.transform ? { transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)` } : undefined}
      className={cx("relative flex items-center gap-2.5 rounded-control border border-edge bg-card px-2 py-1.5 text-body text-ink", drag.isDragging && "z-10 shadow-float", drop.isOver && !drag.isDragging && "border-ring bg-hover")}
    >
        <button
          type="button"
          ref={(el) => {
            drag.setActivatorNodeRef(el);
            register(el);
          }}
          {...drag.listeners}
          disabled={disabled}
          aria-label={`${text}, position ${index + 1} of ${total}`}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              onKey(e.key);
            }
          }}
          className="inline-flex size-5.5 shrink-0 cursor-grab touch-none items-center justify-center rounded-chip text-faint hover:bg-hover hover:text-ink disabled:cursor-default"
        >
          <GripVertical className="size-3.5" aria-hidden />
        </button>
      <span aria-hidden className="w-4 shrink-0 text-faint tabular-nums">{index + 1}.</span>
      <span className="min-w-0 flex-1">{text}</span>
    </li>
  );
}
