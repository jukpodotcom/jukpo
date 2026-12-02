/**
 * A name edited in place: Enter or leaving the field keeps it, Escape does not. It opens with the caret after the name,
 * so typing adds to it.
 */
import { useEffect, useRef } from "react";

export function InlineRename({
  initial,
  label,
  onCommit,
  onCancel,
}: {
  initial: string;
  label: string;
  onCommit(name: string): void;
  onCancel(): void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  // Focus waits a turn: a menu that was just used to start this holds focus until it has closed.
  useEffect(() => {
    const t = setTimeout(() => {
      ref.current?.focus();
      const end = ref.current?.value.length ?? 0;
      ref.current?.setSelectionRange(end, end);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep) onCommit(ref.current?.value ?? initial);
    else onCancel();
  };
  return (
    <input
      ref={ref}
      aria-label={label}
      defaultValue={initial}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
      onPointerDown={(e) => e.stopPropagation()}
      className="h-6 min-w-0 flex-1 rounded-chip border border-ring bg-input px-1.5 text-small text-ink outline-none"
    />
  );
}
