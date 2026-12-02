/**
 * The modal dialogs: Radix's, over a 30% scrim, with the panel look (page
 * fill, a border, a large shadow). Two kinds, each with its own look:
 *
 * - `Dialog`: radius 12, 20 px padding. Its head is the title (20/600), an
 *   optional 13 px muted subtitle, and a ghost "Done" (or "Close") on the
 *   right; it has no button bar at its foot.
 * - `PaletteDialog`: lighter (no padding, radius 10), 88 px from the window's
 *   top, its head hidden (still read out): the palette draws its own.
 *
 * Owns: the scrim and the panel's look, where each kind sits, naming the
 * dialog for screen readers (its title, and a description), and the focus: a
 * field marked `data-autofocus` takes it when the dialog opens (otherwise
 * Radix takes the first control), and when it closes it goes back to what had
 * it before, or to what `returnFocus` finds a turn later.
 */
import * as D from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { Button } from "./Button";
import { cx } from "./cx";

interface Common {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Its name for screen readers; a `Dialog` shows it as its head. */
  title: string;
  /** Its size (width, and height if it has one). */
  className?: string;
  children: ReactNode;
}

export interface DialogProps extends Common {
  /** What the title is about (the Space's name), under the title. */
  subtitle?: string;
  /** The word on the head's ghost button: "Done" (default) or "Close"; null for a form that has its own Cancel. */
  done?: "Done" | "Close" | null;
  /**
   * How far from the window's top it sits, in px (a list or a search that grows as it is used stays put); centred
   * without it.
   */
  top?: number;
  /**
   * What takes the focus once it has closed, found a turn later, once what closing changed is drawn (a Space's row
   * after a move), for a dialog whose opener is gone (a menu) or is not where the focus belongs; null leaves the focus
   * where it is. Without it, the focus goes back to what had it when the dialog opened.
   */
  returnFocus?(): HTMLElement | null;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  subtitle,
  done = "Done",
  top,
  returnFocus,
  className,
  children,
}: DialogProps) {
  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      head={
        <div className="mb-3 min-w-0 pr-14">
          <D.Title className="truncate text-dialog font-semibold">{title}</D.Title>
          {subtitle && <p className="mt-0.5 truncate text-body text-faint">{subtitle}</p>}
        </div>
      }
      description={title}
      style={top === undefined ? undefined : { top }}
      onCloseAutoFocus={
        returnFocus &&
        ((e) => {
          e.preventDefault();
          setTimeout(() => returnFocus()?.focus(), 0);
        })
      }
      className={cx("rounded-panel p-5", top === undefined && "top-1/2 -translate-y-1/2", className)}
    >
      {children}
      {/* Last in the document (the field a dialog opens on is the first thing to focus) and drawn at the head's
          right. */}
      {done !== null && (
        <D.Close asChild>
          <Button variant="quiet" className="absolute right-3.5 top-4">
            {done}
          </Button>
        </D.Close>
      )}
    </Shell>
  );
}

export interface PaletteDialogProps extends Common {
  /** What it is for, read out after its title ("Find a Space, an area, an idea or a note"). */
  description: string;
}

export function PaletteDialog({ open, onOpenChange, title, description, className, children }: PaletteDialogProps) {
  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      head={<D.Title className="sr-only">{title}</D.Title>}
      description={description}
      className={cx("top-[88px] rounded-palette", className)}
    >
      {children}
    </Shell>
  );
}

interface ShellProps extends Pick<Common, "open" | "onOpenChange" | "children"> {
  head: ReactNode;
  description: string;
  style?: { top: number };
  onCloseAutoFocus?(event: Event): void;
  className: string;
}

function Shell({ open, onOpenChange, head, description, style, onCloseAutoFocus, className, children }: ShellProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[var(--scrim)]" />
        <D.Content
          style={style}
          onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={(e) => {
            const field =
              e.currentTarget instanceof HTMLElement
                ? e.currentTarget.querySelector<HTMLElement>("[data-autofocus]")
                : null;
            if (!field) return;
            e.preventDefault();
            field.focus();
          }}
          className={cx(
            "fixed left-1/2 z-50 flex -translate-x-1/2 flex-col border border-line bg-page text-ink",
            "shadow-float outline-none",
            className,
          )}
        >
          {head}
          <D.Description className="sr-only">{description}</D.Description>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
