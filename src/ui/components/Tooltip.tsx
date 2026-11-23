/** A tooltip over its child; the one provider is the app's (`TooltipProvider`). */
import * as T from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <T.Provider delayDuration={400} skipDelayDuration={200}>
    {children}
  </T.Provider>
);

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side="bottom" sideOffset={6} className="z-50 rounded-chip border border-line bg-card px-2 py-1 text-tiny text-ink shadow-float">
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
