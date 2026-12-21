// The small menu a Block's own control opens, such as a Callout's type picker or a to-do's status menu. Hides how it
// stays out of the editor's way: a press on it never takes the editor's focus, and a press outside the Block or Escape
// closes it.
import { mount, unmount } from "svelte";
import Icon from "../workspace/Icon.svelte";

/** One choice; `icon` names a Lucide icon. */
export type BlockMenuItem = { label: string; icon?: string; checked: boolean; pick: () => void };

export type BlockMenu = {
  /** The menu, for the node view to place inside its Block beside the control that opens it. */
  readonly element: HTMLElement;
  /** Shows `groups` of choices, with a line between groups, keeping the menu open if it shows already. */
  open: (groups: readonly (readonly BlockMenuItem[])[]) => void;
  /** Shows `groups` of choices, with a line between groups, or closes the menu if it shows already. */
  toggle: (groups: readonly (readonly BlockMenuItem[])[]) => void;
  /** Closes the menu, as a node view must when its Block goes. */
  close: () => void;
};

/** A closed menu named `label`, which a press anywhere in `block`, its own Block, leaves open. */
export function blockMenu(label: string, block: HTMLElement): BlockMenu {
  // A span, so the menu may sit in an inline Block such as a footnote, and in a to-do beside the `div` of its words.
  const element = document.createElement("span");
  element.className = "block-menu";
  element.contentEditable = "false";
  element.setAttribute("role", "menu");
  element.setAttribute("aria-label", label);
  element.hidden = true;
  const icons: ReturnType<typeof mount>[] = [];

  const pressedOutside = (event: Event) => {
    if (!(event.target instanceof globalThis.Node && block.contains(event.target))) close();
  };
  const escaped = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  };

  function clear(): void {
    for (const icon of icons.splice(0)) void unmount(icon);
    element.replaceChildren();
  }

  function close(): void {
    if (element.hidden) return;
    element.hidden = true;
    clear();
    document.removeEventListener("mousedown", pressedOutside);
    document.removeEventListener("keydown", escaped);
  }

  function choice(item: BlockMenuItem): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitemradio");
    button.setAttribute("aria-checked", String(item.checked));
    if (item.icon !== undefined) {
      const icon = document.createElement("span");
      icon.className = "block-menu-icon";
      icon.setAttribute("aria-hidden", "true");
      icons.push(mount(Icon, { target: icon, props: { name: "note", icon: item.icon } }));
      button.append(icon);
    }
    const words = document.createElement("span");
    words.textContent = item.label;
    button.append(words);
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      close();
      item.pick();
    });
    return button;
  }

  function open(groups: readonly (readonly BlockMenuItem[])[]): void {
    clear();
    groups.forEach((group, index) => {
      if (index > 0) {
        const line = document.createElement("span");
        line.setAttribute("role", "separator");
        element.append(line);
      }
      element.append(...group.map(choice));
    });
    if (element.hidden) {
      element.hidden = false;
      document.addEventListener("mousedown", pressedOutside);
      document.addEventListener("keydown", escaped);
    }
  }

  return {
    element,
    open,
    toggle: (groups) => {
      if (!element.hidden) {
        close();
        return;
      }
      open(groups);
    },
    close,
  };
}
