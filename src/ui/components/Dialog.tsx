/**
 * A modal dialog: Radix's, over a 30% scrim, with the panel look (page fill,
 * radius 12, large shadow, 20 px padding). Its head is the title (20/600), an
 * optional 13 px muted subtitle, and a ghost "Done" (or "Close") on the right;
 * a dialog has no button bar at its foot. The palette hides the head and draws
 * its own. Pass a `title` always: it names the dialog for screen readers.
 */
import * as D from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { Button } from "./Button";
import { cx } from "./cx";

export interface DialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  /** What the title is about (the Space's name), under the title. */
  subtitle?: string;
  description?: string;
  /** Hide the head (it is still read out): a palette has its own. */
  hideTitle?: boolean;
  /** The word on the head's ghost button: "Done" (default) or "Close"; null for a form that has its own Cancel. */
  done?: string | null;
  className?: string;
  /** Where in the window it sits: centred, or near the top (the search palette, Move to…). */
  place?: "center" | "top";
  /** For `place="top"`: the distance from the window's top in px (the palette's 88 and the dialogs' 96 are the defaults). */
  top?: number;
  /** A palette is lighter than a dialog: no padding, radius 10. */
  bare?: boolean;
  /** Where the focus goes when it closes; by default back to what opened it. */
  onCloseAutoFocus?(event: Event): void;
  children: ReactNode;
}

export function Dialog({ open, onOpenChange, title, subtitle, description, hideTitle, done = "Done", className, place = "center", top, bare, onCloseAutoFocus, children }: DialogProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[var(--scrim)]" />
        <D.Content
          style={place === "top" && top !== undefined ? { top } : undefined}
          onCloseAutoFocus={onCloseAutoFocus}
          // A field marked `data-autofocus` takes the focus when the dialog opens, wherever it is in the dialog (otherwise Radix takes the first control).
          onOpenAutoFocus={(e) => {
            const field = e.currentTarget instanceof HTMLElement ? e.currentTarget.querySelector<HTMLElement>("[data-autofocus]") : null;
            if (!field) return;
            e.preventDefault();
            field.focus();
          }}
          className={cx(
            "fixed left-1/2 z-50 flex -translate-x-1/2 flex-col border border-line bg-page text-ink shadow-float outline-none",
            bare ? "rounded-palette" : "rounded-panel p-5",
            place === "top" ? (bare ? "top-[88px]" : "top-24") : "top-1/2 -translate-y-1/2",
            className,
          )}
        >
          {hideTitle ? (
            <D.Title className="sr-only">{title}</D.Title>
          ) : (
            <div className="mb-3 min-w-0 pr-14">
              <D.Title className="truncate text-dialog font-semibold">{title}</D.Title>
              {subtitle && <p className="mt-0.5 truncate text-body text-faint">{subtitle}</p>}
            </div>
          )}
          <D.Description className="sr-only">{description ?? title}</D.Description>
          {children}
          {/* Last in the document (the field a dialog opens on is the first thing to focus) and drawn at the head's right. */}
          {!hideTitle && done !== null && (
            <D.Close asChild>
              <Button variant="quiet" className="absolute right-3.5 top-4">
                {done}
              </Button>
            </D.Close>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
