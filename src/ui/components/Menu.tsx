/**
 * Menus: Radix's dropdown menu (a button opens it) and context menu (a right
 * click opens it), styled once. Both primitives have the same parts, so
 * `menuKit` styles them from one description and a row's "…" menu and its
 * right-click menu are the same items.
 */
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as Context from "@radix-ui/react-context-menu";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cx } from "./cx";

type Kit = typeof Dropdown;

const PANEL = "z-50 min-w-48 rounded-panel border border-line bg-panel p-1 text-sm text-ink shadow-float";
const ITEM = "flex cursor-default select-none items-center gap-2 rounded-row px-2.5 py-1.5 outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-hover";

function menuKit(P: Kit) {
  function Content({ className, ...rest }: ComponentPropsWithoutRef<typeof P.Content>) {
    return (
      <P.Portal>
        <P.Content className={cx(PANEL, className)} {...rest} />
      </P.Portal>
    );
  }
  function Item({ icon, hint, danger, className, children, ...rest }: ComponentPropsWithoutRef<typeof P.Item> & { icon?: ReactNode; hint?: string; danger?: boolean }) {
    return (
      <P.Item className={cx(ITEM, danger && "text-danger", className)} {...rest}>
        {icon && <span className="flex size-4 items-center justify-center text-faint">{icon}</span>}
        <span className="flex-1">{children}</span>
        {hint && <span className="text-xs text-faint">{hint}</span>}
      </P.Item>
    );
  }
  function RadioItem({ className, children, ...rest }: ComponentPropsWithoutRef<typeof P.RadioItem>) {
    return (
      <P.RadioItem className={cx(ITEM, "pl-7 relative", className)} {...rest}>
        <P.ItemIndicator className="absolute left-2 flex items-center">
          <Check className="size-4 text-sage-ink" />
        </P.ItemIndicator>
        {children}
      </P.RadioItem>
    );
  }
  function SubTrigger({ icon, back, className, children, ...rest }: ComponentPropsWithoutRef<typeof P.SubTrigger> & { icon?: ReactNode; /** The submenu opens leftwards: the chevron points that way. */ back?: boolean }) {
    return (
      <P.SubTrigger className={cx(ITEM, "data-[state=open]:bg-hover", className)} {...rest}>
        {icon && <span className="flex size-4 items-center justify-center text-faint">{icon}</span>}
        <span className="flex-1">{children}</span>
        {back ? <ChevronLeft className="size-4 text-faint" /> : <ChevronRight className="size-4 text-faint" />}
      </P.SubTrigger>
    );
  }
  function SubContent({ className, ...rest }: ComponentPropsWithoutRef<typeof P.SubContent>) {
    return (
      <P.Portal>
        <P.SubContent className={cx(PANEL, className)} {...rest} />
      </P.Portal>
    );
  }
  const Separator = ({ className, ...rest }: ComponentPropsWithoutRef<typeof P.Separator>) => <P.Separator className={cx("my-1 h-px bg-line", className)} {...rest} />;
  return { Root: P.Root, Trigger: P.Trigger, Sub: P.Sub, RadioGroup: P.RadioGroup, Content, Item, RadioItem, SubTrigger, SubContent, Separator };
}

/** The menu a button opens. */
export const DropdownMenu = menuKit(Dropdown);
/** The menu a right click opens. The same parts; Radix's context menu has the same shape. */
export const ContextMenu = menuKit(Context as unknown as Kit);
