/**
 * Dragging a step in a tap order with the mouse (the keyboard's way is in tests/e2e/taps.spec.ts). Runs alone, like the
 * other mouse test.
 */
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";

test("a step dragged above another takes its place", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Taps harness" }).click();
    const order = win.getByTestId("tap-order");
    const rows = order.getByRole("listitem");
    const words = async () => (await rows.allInnerTexts()).map((t) => t.replace(/^\d+\.\s*/, "").trim());
    const before = await words();
    // The mouse reaches only what is inside the window: the list may sit below its bottom edge on a small screen.
    await order.scrollIntoViewIfNeeded();
    const last = await rows.nth(2).getByRole("button").boundingBox();
    const first = await rows.nth(0).getByRole("button").boundingBox();
    const [x, y] = [last!.x + last!.width / 2, last!.y + last!.height / 2];
    await win.mouse.move(x, y);
    await win.mouse.down();
    // Straight up, so that the dragged row ends exactly over the first one: the row it overlaps most (dnd-kit drops on
    // that) does not depend on the font, which sets the rows' heights and which differs from one machine to the next.
    await win.mouse.move(x, first!.y + first!.height / 2, { steps: 12 });
    await win.mouse.up();
    await expect.poll(async () => (await words())[0]).toBe(before[2]);
  } finally {
    await close();
  }
});
