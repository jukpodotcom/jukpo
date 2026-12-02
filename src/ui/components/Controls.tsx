/**
 * The other small controls: a switch, a segmented choice (Radix toggle group), a
 * text field, a select-looking button. The switch's knob does not slide (the
 * look has almost no motion); its off track has an edge so it reads on its ground.
 */
import * as S from "@radix-ui/react-switch";
import * as G from "@radix-ui/react-toggle-group";
import { ChevronDown } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cx } from "./cx";

export function Switch({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean;
  onCheckedChange(on: boolean): void;
  label: string;
}) {
  return (
    <S.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      className={cx(
        "flex h-5 w-[34px] shrink-0 items-center rounded-full border border-edge bg-input p-px",
        "transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary",
      )}
    >
      <S.Thumb
        className={cx(
          "block size-4 rounded-full bg-faint data-[state=checked]:ml-auto data-[state=checked]:bg-primary-ink",
        )}
      />
    </S.Root>
  );
}

/** One choice of several, always one chosen (a toggle group lets the chosen one be unchosen; this does not). */
export function Segmented<T extends string>({
  value,
  onChange,
  choices,
  label,
}: {
  /** Null: none chosen yet. */
  value: T | null;
  onChange(value: T): void;
  choices: readonly { id: T; label: string }[];
  label: string;
}) {
  return (
    <G.Root
      type="single"
      value={value ?? ""}
      onValueChange={(v) => {
        const chosen = choices.find((c) => c.id === v);
        if (chosen) onChange(chosen.id);
      }}
      aria-label={label}
      className="inline-flex gap-0.5 rounded-menu bg-hover p-0.5"
    >
      {choices.map((c) => (
        <G.Item
          key={c.id}
          value={c.id}
          className={cx(
            "h-5.5 rounded-chip px-[9px] text-small text-faint transition-colors hover:text-ink",
            "data-[state=on]:bg-card data-[state=on]:font-medium data-[state=on]:text-ink",
          )}
        >
          {c.label}
        </G.Item>
      ))}
    </G.Root>
  );
}

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cx(
        "h-8 w-full rounded-control border border-edge bg-input px-2.5 py-1.5 text-body text-ink outline-none",
        "placeholder:text-faint focus:border-ring",
        className,
      )}
      {...rest}
    />
  );
});

/** A button that looks like a select (a value and a chevron), for the model pickers that open a menu. */
export const SelectButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    /** A short select (a level) instead of the 300 px one. */ short?: boolean;
  }
>(function SelectButton({ className, short, children, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        "flex h-8 max-w-full items-center gap-2 rounded-control border border-edge bg-input px-2.5 text-left",
        "text-body text-ink hover:bg-hover",
        short ? "min-w-24" : "w-[300px]",
        className,
      )}
      {...rest}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChevronDown className="size-3.5 shrink-0 text-faint" />
    </button>
  );
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea(
  { className, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={cx(
        "w-full resize-none rounded-control border border-edge bg-input px-2.5 py-2 text-body text-ink",
        "outline-none placeholder:text-faint focus:border-ring",
        className,
      )}
      {...rest}
    />
  );
});
