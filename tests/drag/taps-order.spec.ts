/** Dragging a step in a tap order with the mouse (the keyboard's way is in tests/e2e/taps.spec.ts). Runs alone, like the other mouse test. */
import { expect, test } from "@playwright/test";
import { launch } from "../e2e/launch";

test("a step dragged above another takes its place", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Taps harness" }).click();
    const order = win.getByTestId("tap-order");
    const rows = order.getByRole("listitem");
    const words = async () => (await rows.allInnerTexts()).map((t) => t.replace(/^\d+\.\s*/, "").trim());
    const before = await words();
    const last = await rows.nth(2).getByRole("button").boundingBox();
    const first = await rows.nth(0).boundingBox();
    await win.mouse.move(last!.x + last!.width / 2, last!.y + last!.height / 2);
    await win.mouse.down();
    await win.mouse.move(first!.x + 30, first!.y + 4, { steps: 12 });
    await win.mouse.up();
    const after = await words();
    expect(after[0]).toBe(before[2]);
  } finally {
    await close();
  }
});
