/**
 * Menus: Radix's dropdown menu (a button opens it) and context menu (a right
 * click opens it), styled once. Both primitives have the same parts, so
 * `menuKit` styles them from one description and a row's "…" menu and its
 * right-click menu are the same items. The look: page fill, hairline, radius 7,
 * 3 px padding, 28 px items with a 14 px muted icon, a trailing check, hover fill.
 *
 * A closing menu gives the focus back to its button only if nothing has taken
 * it: an item that opened a dialog (whose field has the focus by then) keeps
 * it there. Radix's default would move it to the button and the dialog's trap
 * would pull it back, and a key pressed in between would be lost.
 */
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as Context from "@radix-ui/react-context-menu";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cx } from "./cx";

type Kit = Pick<
  typeof Dropdown,
  | "Content"
  | "Item"
  | "ItemIndicator"
  | "Label"
  | "Portal"
  | "RadioGroup"
  | "RadioItem"
  | "Root"
  | "Separator"
  | "Sub"
  | "SubContent"
  | "SubTrigger"
  | "Trigger"
>;

const PANEL = "z-50 min-w-47 rounded-menu border border-line bg-page p-[3px] text-small text-ink shadow-float";
const ITEM =
  "flex h-7 cursor-default select-none items-center gap-2 rounded-chip px-2 outline-none " +
  "data-[disabled]:opacity-45 data-[highlighted]:bg-hover";
const ICON = "flex size-3.5 shrink-0 items-center justify-center text-faint";

/** Radix asks this once the menu is gone: the focus is on the page (nothing took it) or on what an item gave it to. */
const leaveFocusTaken = (e: Event) => {
  const at = document.activeElement;
  if (at !== null && at !== document.body) e.preventDefault();
};

function menuKit(P: Kit) {
  function Content({ className, ...rest }: ComponentPropsWithoutRef<typeof P.Content>) {
    return (
      <P.Portal>
        <P.Content collisionPadding={8} onCloseAutoFocus={leaveFocusTaken} className={cx(PANEL, className)} {...rest} />
      </P.Portal>
    );
  }
  function Item({
    icon,
    hint,
    danger,
    className,
    children,
    ...rest
  }: ComponentPropsWithoutRef<typeof P.Item> & { icon?: ReactNode; hint?: string; danger?: boolean }) {
    return (
      <P.Item className={cx(ITEM, danger && "text-danger", className)} {...rest}>
        {icon && <span className={cx(ICON, danger && "text-danger")}>{icon}</span>}
        <span className="flex-1">{children}</span>
        {hint && <span className="text-tiny text-faint">{hint}</span>}
      </P.Item>
    );
  }
  function RadioItem({ className, children, ...rest }: ComponentPropsWithoutRef<typeof P.RadioItem>) {
    return (
      <P.RadioItem className={cx(ITEM, className)} {...rest}>
        <span className="flex-1">{children}</span>
        <P.ItemIndicator className="flex items-center">
          <Check className="size-3.5 text-faint" />
        </P.ItemIndicator>
      </P.RadioItem>
    );
  }
  function SubTrigger({
    icon,
    hint,
    back,
    className,
    children,
    ...rest
  }: ComponentPropsWithoutRef<typeof P.SubTrigger> & {
    icon?: ReactNode;
    /** A few muted words after the label, as on an item. */ hint?: string | null;
    /** The submenu opens leftwards: the chevron points that way. */ back?: boolean;
  }) {
    return (
      <P.SubTrigger className={cx(ITEM, "data-[state=open]:bg-hover", className)} {...rest}>
        {icon && <span className={ICON}>{icon}</span>}
        <span className="flex-1">{children}</span>
        {hint && <span className="text-tiny text-faint">{hint}</span>}
        {back ? <ChevronLeft className="size-3.5 text-faint" /> : <ChevronRight className="size-3.5 text-faint" />}
      </P.SubTrigger>
    );
  }
  function SubContent({ className, ...rest }: ComponentPropsWithoutRef<typeof P.SubContent>) {
    return (
      <P.Portal>
        <P.SubContent collisionPadding={8} className={cx(PANEL, className)} {...rest} />
      </P.Portal>
    );
  }
  const Separator = ({ className, ...rest }: ComponentPropsWithoutRef<typeof P.Separator>) => (
    <P.Separator className={cx("-mx-[3px] my-[3px] h-px bg-line", className)} {...rest} />
  );
  /** A group's label ("Colour"): 11 px muted. */
  const Label = ({ className, ...rest }: ComponentPropsWithoutRef<typeof P.Label>) => (
    <P.Label className={cx("px-2 pb-1 pt-1.5 text-tiny text-faint", className)} {...rest} />
  );
  return {
    Root: P.Root,
    Trigger: P.Trigger,
    Sub: P.Sub,
    RadioGroup: P.RadioGroup,
    Content,
    Item,
    RadioItem,
    SubTrigger,
    SubContent,
    Separator,
    Label,
  };
}

/** The menu a button opens. */
export const DropdownMenu = menuKit(Dropdown);
/** The menu a right click opens. The same parts; Radix's context menu has the same shape. */
export const ContextMenu = menuKit(Context);
