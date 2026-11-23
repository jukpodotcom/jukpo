/** The other small controls: a switch, a segmented choice (Radix toggle group), a text field. */
import * as S from "@radix-ui/react-switch";
import * as G from "@radix-ui/react-toggle-group";
import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cx } from "./cx";

export function Switch({ checked, onCheckedChange, label }: { checked: boolean; onCheckedChange(on: boolean): void; label: string }) {
  return (
    <S.Root checked={checked} onCheckedChange={onCheckedChange} aria-label={label} className="relative h-5 w-9 shrink-0 rounded-full bg-line-strong transition-colors data-[state=checked]:bg-sage">
      <S.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[1.125rem]" />
    </S.Root>
  );
}

/** One choice of several, always one chosen (a toggle group lets the chosen one be unchosen; this does not). */
export function Segmented<T extends string>({ value, onChange, choices, label }: { value: T; onChange(value: T): void; choices: readonly { id: T; label: string }[]; label: string }) {
  return (
    <G.Root type="single" value={value} onValueChange={(v) => v && onChange(v as T)} aria-label={label} className="inline-flex rounded-control border border-line-strong bg-well p-0.5">
      {choices.map((c) => (
        <G.Item key={c.id} value={c.id} className="rounded-chip px-3 py-1 text-sm text-soft transition-colors hover:text-ink data-[state=on]:bg-selected data-[state=on]:text-ink">
          {c.label}
        </G.Item>
      ))}
    </G.Root>
  );
}

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput({ className, ...rest }, ref) {
  return <input ref={ref} className={cx("h-8 w-full rounded-control border border-line-strong bg-well px-2.5 text-sm text-ink outline-none placeholder:text-faint focus:border-sage", className)} {...rest} />;
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx("w-full resize-none rounded-control border border-line-strong bg-well px-2.5 py-2 text-sm text-ink outline-none placeholder:text-faint focus:border-sage", className)} {...rest} />;
});
