/**
 * A tooltip over its child; the one provider is the app's (`TooltipProvider`). Props and a ref given to it go to its
 * child, so it can sit inside another trigger (a popover's) that passes them down.
 */
import * as T from "@radix-ui/react-tooltip";
import { forwardRef, type ReactNode } from "react";

export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <T.Provider delayDuration={400} skipDelayDuration={200}>
    {children}
  </T.Provider>
);

export const Tooltip = forwardRef<HTMLButtonElement, { label: string; children: ReactNode }>(function Tooltip(
  { label, children, ...rest },
  ref,
) {
  return (
    <T.Root>
      <T.Trigger asChild ref={ref} {...rest}>
        {children}
      </T.Trigger>
      <T.Portal>
        <T.Content
          side="bottom"
          sideOffset={6}
          className="z-50 rounded-chip border border-line bg-card px-2 py-1 text-tiny text-ink shadow-float"
        >
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
});
