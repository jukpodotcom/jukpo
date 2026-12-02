import { cx } from "../components/cx";
/**
 * The "Mostly guessing" tick beside Submit. The host reads its value and
 * passes it as the attempt's `guessing` (a right answer that was a guess is
 * practice, not a success; that rule lives in the cold rule, not here). A
 * native checkbox, so Tab focuses it and Space ticks it.
 */
export function TapGuessing({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange(guessing: boolean): void;
  disabled?: boolean;
}) {
  return (
    <label
      className={cx(
        "inline-flex cursor-pointer items-center gap-2 text-small text-soft has-[:disabled]:cursor-default",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-3.5 accent-[var(--primary)]"
      />
      Mostly guessing
    </label>
  );
}
