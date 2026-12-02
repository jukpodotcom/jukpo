/**
 * The small form that adds the learner's own area or idea: a name and, if they like, a line on it. One component for
 * both, told apart by its words (`ADDING` in words.ts) and what it does on Add. Enter in either field adds, Escape
 * or Cancel closes and writes nothing; the name field takes the focus when it opens. Add is offered only once there
 * is a name; a name the core refuses (`newAreaProblem`, `newIdeaProblem`: none, or one the Space has) is said
 * under the field and the dialog stays. What happens after Add (the drafting, its Stop and Try again) is the
 * Space page's, not this dialog's.
 */
import { useState, type FormEvent, type RefObject } from "react";
import { Button } from "../../components/Button";
import { TextInput } from "../../components/Controls";
import { Dialog } from "../../components/Dialog";

export interface AddWords {
  readonly title: string;
  readonly name: string;
  readonly namePlaceholder: string;
  readonly line: string;
  readonly linePlaceholder: string;
  readonly hint: string;
  readonly submit: string;
}

export function AddDialog({
  open,
  words,
  subtitle,
  limits,
  cancel,
  returnTo,
  afterAdd,
  onAdd,
  onClose,
}: {
  open: boolean;
  words: AddWords;
  /** What it is added to (the Space's or the area's name), under the title. */
  subtitle: string;
  limits: { readonly name: number; readonly line: number };
  cancel: string;
  /**
   * Where the focus goes when it closes with nothing added (what opened it: a button, or the menu an item of which
   * did).
   */
  returnTo: RefObject<HTMLElement | null>;
  /**
   * Puts the focus on what was added (or on its draft), once the dialog has let go of it: while it is open the dialog
   * keeps the focus.
   */
  afterAdd?(): void;
  /** Adds it: answers why not (shown, and the dialog stays) or null (it was added, and the dialog closes). */
  onAdd(name: string, line: string): Promise<string | null> | string | null;
  /**
   * `added`: the dialog closes because something was added, so the page puts the focus on it instead of on what opened
   * this.
   */
  onClose(added: boolean): void;
}) {
  const [added, setAdded] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose(false)}
      title={words.title}
      subtitle={subtitle}
      done={null}
      top={96}
      className="w-[460px] max-w-[calc(100vw-2rem)]"
      // Nothing added: back to what opened it. Something added: `afterAdd` puts the focus on it, and the dialog leaves
      // it there.
      returnFocus={() => {
        if (!added) return returnTo.current;
        setAdded(false);
        afterAdd?.();
        return null;
      }}
    >
      {/* Mounted only while open, so each opening starts empty. */}
      {open && (
        <Form
          words={words}
          limits={limits}
          cancel={cancel}
          onAdd={onAdd}
          onDone={() => {
            setAdded(true);
            onClose(true);
          }}
          onCancel={() => onClose(false)}
        />
      )}
    </Dialog>
  );
}

function Form({
  words,
  limits,
  cancel,
  onAdd,
  onDone,
  onCancel,
}: {
  words: AddWords;
  limits: { readonly name: number; readonly line: number };
  cancel: string;
  onAdd(name: string, line: string): Promise<string | null> | string | null;
  onDone(): void;
  onCancel(): void;
}) {
  const [name, setName] = useState("");
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = name.trim() !== "" && !busy;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    const why = await onAdd(name, line);
    setBusy(false);
    if (why === null) onDone();
    else setProblem(why);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-small font-medium text-soft">{words.name}</span>
        <TextInput
          data-autofocus=""
          aria-label={words.name}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem !== null ? "add-problem" : undefined}
          maxLength={limits.name}
          placeholder={words.namePlaceholder}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setProblem(null);
          }}
        />
      </label>
      {problem !== null && (
        <p id="add-problem" role="alert" data-testid="add-problem" className="-mt-1.5 text-small text-danger">
          {problem}
        </p>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-small font-medium text-soft">{words.line}</span>
        <TextInput
          aria-label={words.line}
          maxLength={limits.line}
          placeholder={words.linePlaceholder}
          value={line}
          onChange={(e) => setLine(e.target.value)}
        />
      </label>
      <p className="text-small text-faint">{words.hint}</p>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{cancel}</Button>
        <Button type="submit" variant="primary" disabled={!ready}>
          {words.submit}
        </Button>
      </div>
    </form>
  );
}
