/** A modal dialog: Radix's, with a title and a description for screen readers, and the panel look. */
import * as D from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { cx } from "./cx";

export interface DialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description?: string;
  /** Hide the title visually (it is still read out): a palette has its own heading. */
  hideTitle?: boolean;
  className?: string;
  /** Where in the window it sits: centred, or near the top (the search palette). */
  place?: "center" | "top";
  /** Where the focus goes when it closes; by default back to what opened it. */
  onCloseAutoFocus?(event: Event): void;
  children: ReactNode;
}

export function Dialog({ open, onOpenChange, title, description, hideTitle, className, place = "center", onCloseAutoFocus, children }: DialogProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <D.Content
          onCloseAutoFocus={onCloseAutoFocus}
          className={cx("fixed left-1/2 z-50 -translate-x-1/2 rounded-panel border border-line bg-panel text-ink shadow-float outline-none", place === "top" ? "top-[12vh]" : "top-1/2 -translate-y-1/2", className)}
        >
          <D.Title className={cx(hideTitle ? "sr-only" : "px-4 pt-4 text-base font-semibold")}>{title}</D.Title>
          {description ? <D.Description className="sr-only">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
