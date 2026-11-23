/** A name edited in place: Enter or leaving the field keeps it, Escape does not. It opens with the name selected. */
import { useEffect, useRef } from "react";

export function InlineRename({ initial, label, onCommit, onCancel }: { initial: string; label: string; onCommit(name: string): void; onCancel(): void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  // Focus waits a turn: a menu that was just used to start this holds focus until it has closed.
  useEffect(() => {
    const t = setTimeout(() => {
      ref.current?.focus();
      ref.current?.select();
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
      className="h-6 min-w-0 flex-1 rounded-chip border border-sage bg-well px-1.5 text-sm text-ink outline-none"
    />
  );
}
