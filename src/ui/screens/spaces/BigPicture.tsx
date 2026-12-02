/**
 * The big picture on a Space's page: a quiet "The big picture" link, shown only once the Space has
 * one, that opens it in a dialog to read again. It is drawn by the same prose renderer as the
 * sitting's first card, so it reads the same in both places. While it is still being written the
 * link is simply not there (it appears when the record has it): the page stays calm, and the
 * activity pill already says that it is being written.
 *
 * The text is read only while the dialog is open. Escape, the Close button or the scrim close it,
 * and the focus goes back to the link.
 */
import { cx } from "../../components/cx";
import { useRef, useState } from "react";
import type { SpaceId } from "../../../core";
import { Dialog } from "../../components/Dialog";
import { Prose } from "../../content/prose/Prose";
import { useOverview } from "../../app/useRead";

export function BigPictureLink({ space, title }: { space: SpaceId; title: string }) {
  const [open, setOpen] = useState(false);
  const link = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={link}
        type="button"
        data-testid="big-picture-link"
        onClick={() => setOpen(true)}
        className={cx(
          "shrink-0 rounded-control text-faint underline-offset-2 hover:text-ink",
          "hover:underline focus-visible:outline-2 focus-visible:outline-focus",
        )}
      >
        The big picture
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="The big picture"
        subtitle={title}
        done="Close"
        top={56}
        returnFocus={() => link.current}
        className="max-h-[calc(100vh-112px)] w-[var(--content-width)] max-w-[calc(100vw-2rem)]"
      >
        {open && <Body space={space} />}
      </Dialog>
    </>
  );
}

function Body({ space }: { space: SpaceId }) {
  const markdown = useOverview(space);
  return (
    <div data-testid="big-picture" className="min-h-0 overflow-y-auto pr-1">
      {markdown === null ? <p className="text-body text-faint">Reading…</p> : <Prose text={markdown} />}
    </div>
  );
}
