// App steps for commenting on a Page's words as a person would: dragging across them, then writing in the popover.
import { expect, type Locator, type Page } from "@playwright/test";

/** Drags across the first `words` in `scope`'s Page body, as a person selecting them would. */
export async function dragSelect(scope: Page | Locator, words: string): Promise<void> {
  const body = scope.getByLabel("Page body");
  const ends = await body.evaluate((element, wanted) => {
    const texts: { node: Text; start: number }[] = [];
    let all = "";
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (!(node instanceof Text)) continue;
      texts.push({ node, start: all.length });
      all += node.data;
    }
    const at = all.indexOf(wanted);
    if (at < 0) return null;
    const rectOf = (offset: number) => {
      const holder = texts.findLast((each) => each.start <= offset);
      if (holder === undefined) return null;
      const range = document.createRange();
      range.setStart(holder.node, offset - holder.start);
      range.setEnd(holder.node, offset - holder.start + 1);
      return range.getBoundingClientRect();
    };
    const first = rectOf(at);
    const last = rectOf(at + wanted.length - 1);
    if (first === null || last === null) return null;
    return {
      from: { x: first.left + 1, y: first.top + first.height / 2 },
      to: { x: last.right - 1, y: last.top + last.height / 2 },
    };
  }, words);
  if (ends === null) throw new Error(`No "${words}" in the Page body.`);
  const mouse = body.page().mouse;
  await mouse.move(ends.from.x, ends.from.y);
  await mouse.down();
  await mouse.move(ends.to.x, ends.to.y, { steps: 8 });
  await mouse.up();
}

/** Selects the first `words` in `scope`'s Page body via DOM Selection (for touch viewports). */
export async function selectWords(scope: Page | Locator, words: string): Promise<void> {
  const body = scope.getByLabel("Page body");
  const ok = await body.evaluate((element, wanted) => {
    const texts: { node: Text; start: number }[] = [];
    let all = "";
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (!(node instanceof Text)) continue;
      texts.push({ node, start: all.length });
      all += node.data;
    }
    const at = all.indexOf(wanted);
    if (at < 0) return false;
    const end = at + wanted.length;
    const startHolder = texts.findLast((each) => each.start <= at);
    const endHolder = texts.findLast((each) => each.start < end);
    if (startHolder === undefined || endHolder === undefined) return false;
    if (element instanceof HTMLElement && element.isContentEditable) element.focus({ preventScroll: true });
    const range = document.createRange();
    range.setStart(startHolder.node, at - startHolder.start);
    range.setEnd(endHolder.node, end - endHolder.start);
    const selection = window.getSelection();
    if (selection === null) return false;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    return true;
  }, words);
  if (!ok) throw new Error(`No "${words}" in the Page body.`);
}

/** Selects `words` and writes `body` as a new comment on them through the floating Comment button. */
export async function comment(scope: Page | Locator, words: string, body: string): Promise<void> {
  await dragSelect(scope, words);
  await scope.getByRole("toolbar").getByRole("button", { name: "Comment", exact: true }).click();
  const draft = scope.getByRole("dialog", { name: "New comment" });
  await expect(draft.getByRole("textbox", { name: "Comment" })).toBeFocused();
  await draft.getByRole("textbox", { name: "Comment" }).fill(body);
  await draft.getByRole("textbox", { name: "Comment" }).press("ControlOrMeta+Enter");
  await expect(draft).toBeHidden();
  await expect(scope.getByRole("dialog", { name: "Comment thread" })).toContainText(body);
}
