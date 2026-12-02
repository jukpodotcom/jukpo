/**
 * The editor for one task's instructions: the text to edit, the default beside
 * it on request, and below them the fixed part the app relies on, read-only.
 * Saved with Save (Reset to default puts the default text back, to be saved);
 * closing with unsaved text asks first. The editor closes only once the text
 * is saved and nothing was typed while it was being saved; when it cannot be,
 * the text stays and the reason shows here.
 */
import { useRef, useState } from "react";
import { MAX_INSTRUCTIONS, TASKS, countLine, fixedPart, type TaskId } from "../../../core";
import { Button } from "../../components/Button";
import { TextArea } from "../../components/Controls";
import { Dialog } from "../../components/Dialog";
import { cx } from "../../components/cx";

/** The mark a task wears once its model or instructions are its own. */
export function Changed() {
  return <span className="rounded-chip border border-line px-1.5 text-tiny text-faint">Changed</span>;
}

/** A labelled block of prompt text: the eyebrow, then the text in Geist Mono, read-only. */
function Fixed({ label, text, testId }: { label: string; text: string; testId: string }) {
  return (
    <div>
      <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{label}</p>
      <pre
        data-testid={testId}
        className={cx(
          "mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-control",
          "border border-line bg-recessed px-2.5 py-2 font-mono text-small",
          "text-soft",
        )}
      >
        {text}
      </pre>
    </div>
  );
}

export function TaskEditor({
  task,
  custom,
  onClose,
  onSave,
}: {
  task: TaskId;
  custom: string | null;
  onClose(): void;
  /** Saves; resolves with why it could not be, or null once it was. */ onSave(
    text: string | null,
  ): Promise<string | null>;
}) {
  const info = TASKS.info(task);
  const saved = custom ?? info.prompt.instructions;
  const [text, setTextState] = useState(saved);
  /** The text as it is now, for a Save that finishes after more was typed. */
  const latest = useRef(text);
  const setText = (next: string) => {
    latest.current = next;
    setTextState(next);
  };
  const [showDefault, setShowDefault] = useState(false);
  /** Why the last Save did not save, until the next one. */
  const [failure, setFailure] = useState<string | null>(null);
  /** Closing was asked for with text not saved: ask first, rather than lose it. */
  const [leaving, setLeaving] = useState(false);
  const dirty = text !== saved;
  const isDefault = text === info.prompt.instructions;
  const close = () => (dirty ? setLeaving(true) : onClose());
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title={info.name}
      subtitle={info.line}
      done={null}
      className="flex max-h-[calc(100vh-3rem)] w-[760px] max-w-[calc(100vw-2rem)] flex-col"
    >
      <div data-testid="task-editor" className="-mx-5 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5">
        <p className="text-small text-faint">
          Say how this task should teach: its role, style, tone and what to emphasise. Custom instructions can make
          replies worse; the app still checks every reply, and if replies keep failing those checks it will say your
          instructions may be why. They are kept on this device and sent only to the model that answers this task.
        </p>
        <div>
          <div className="flex items-center gap-2">
            <label
              htmlFor="task-instructions"
              className="text-eyebrow font-semibold uppercase tracking-wide text-faint"
            >
              Instructions
            </label>
            {custom !== null && <Changed />}
            <span className="flex-1" />
            <Button variant="quiet" aria-pressed={showDefault} onClick={() => setShowDefault((s) => !s)}>
              {showDefault ? "Hide the default" : "Show the default"}
            </Button>
            <span
              data-testid="instructions-count"
              className={cx("text-tiny tabular-nums", text.length >= MAX_INSTRUCTIONS ? "text-amber" : "text-faint")}
            >
              {countLine(text)}
            </span>
          </div>
          <TextArea
            id="task-instructions"
            data-autofocus
            spellCheck={false}
            maxLength={MAX_INSTRUCTIONS}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setLeaving(false);
            }}
            className="mt-1.5 h-64 resize-y font-mono text-small"
          />
        </div>
        {showDefault && (
          <Fixed label="Default instructions" text={info.prompt.instructions} testId="default-instructions" />
        )}
        <Fixed label="Fixed: the app relies on this" text={fixedPart(info.prompt)} testId="fixed-contract" />
      </div>
      {failure && (
        <div role="alert" className="mt-4 text-body text-danger">
          {failure}
        </div>
      )}
      {leaving ? (
        <div role="alert" className="mt-4 flex items-center gap-2">
          <span className="flex-1 text-body">Your changes to the instructions are not saved. Discard them?</span>
          <Button autoFocus onClick={() => setLeaving(false)}>
            Keep editing
          </Button>
          <Button variant="primary" onClick={onClose}>
            Discard
          </Button>
        </div>
      ) : (
        <div className="mt-4 flex items-center gap-2">
          {/* Puts the default text back in the box, to be saved; nothing the learner wrote is lost until Save. */}
          <Button variant="quiet" disabled={isDefault} onClick={() => setText(info.prompt.instructions)}>
            Reset to default
          </Button>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!dirty}
            onClick={() => {
              setFailure(null);
              const sent = text;
              // Typed during the save: that text is not saved yet, so the editor stays open with it.
              void onSave(isDefault ? null : sent).then((why) =>
                why !== null ? setFailure(why) : latest.current === sent && onClose(),
              );
            }}
          >
            Save
          </Button>
        </div>
      )}
    </Dialog>
  );
}
