/**
 * "This wasn't taught" and "Report an error" as the quiet actions of a step, and the small form each opens in place of
 * them: one optional line ("What's wrong?" / "What was missing?"), Send and Cancel. Nothing is sent until Send; Send
 * with the line empty sends the report alone. The form is inline (the foot's own row), never a dialog.
 *
 * It only presents: what a report does is the host's (`onSend`), and the words are the learner's, kept as plain text by
 * the core (`cleanNote` there; the field's limit here is the same number).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { REPORT_NOTE_MAX } from "../../core";
import { Button } from "../components/Button";
import { TextInput } from "../components/Controls";
import { ANSWERED } from "../app/words";

type What = "notTaught" | "error";

export interface Objection {
  readonly what: What;
  /** The button's words. */
  readonly label: string;
  onSend(note: string): void;
}

/** The one-line form of a report, on its own: for a host that offers the report elsewhere (a menu). */
export function ObjectionForm({
  what,
  onSend,
  onCancel,
}: {
  what: What;
  onSend(note: string): void;
  onCancel(): void;
}) {
  const [note, setNote] = useState("");
  // One Send per form: a second press while the report is being written would be a second report.
  const [sent, setSent] = useState(false);
  const label = what === "error" ? ANSWERED.whatsWrong : ANSWERED.whatsMissing;
  return (
    <form
      data-testid="objection-form"
      aria-label={what === "error" ? ANSWERED.report : ANSWERED.notTaught}
      className="flex flex-wrap items-center gap-2"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (sent) return;
        setSent(true);
        onSend(note);
      }}
    >
      <label className="flex items-center gap-2 whitespace-nowrap text-small text-soft">
        {label}
        <TextInput
          autoFocus
          value={note}
          maxLength={REPORT_NOTE_MAX}
          placeholder={ANSWERED.noteHint}
          onChange={(e) => setNote(e.target.value)}
          className="w-72"
          data-testid="objection-note"
        />
      </label>
      <Button type="submit" disabled={sent} data-testid="objection-send">
        {ANSWERED.send}
      </Button>
      <Button variant="quiet" onClick={onCancel} disabled={sent} data-testid="objection-cancel">
        {ANSWERED.cancel}
      </Button>
    </form>
  );
}

/**
 * The buttons for `objections`, or the form of the one the learner chose; `more` is whatever else the host puts in the
 * row.
 */
export function Objections({ objections, more }: { objections: readonly Objection[]; more?: ReactNode }) {
  const [open, setOpen] = useState<What | null>(null);
  // Closing the form without sending puts the focus back on the button that opened it.
  const buttons = useRef<Partial<Record<What, HTMLButtonElement | null>>>({});
  const was = useRef<What | null>(null);
  useEffect(() => {
    if (open === null && was.current !== null) buttons.current[was.current]?.focus();
    was.current = open;
  }, [open]);
  const chosen = objections.find((o) => o.what === open);
  if (chosen)
    return <ObjectionForm what={chosen.what} onSend={(note) => chosen.onSend(note)} onCancel={() => setOpen(null)} />;
  return (
    <>
      {objections.map((o) => (
        <Button
          key={o.what}
          ref={(el) => {
            buttons.current[o.what] = el;
          }}
          variant="quiet"
          onClick={() => setOpen(o.what)}
        >
          {o.label}
        </Button>
      ))}
      {more}
    </>
  );
}
