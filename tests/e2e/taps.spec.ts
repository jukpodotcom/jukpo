/** The tap components, driven with the keyboard only, in the diagnostics page's harness. */
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";

test("each tap shape can be answered with the keyboard alone", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Taps harness" }).click();
    const key = (k: string) => win.keyboard.press(k);
    const grade = (shape: string) => win.getByTestId(`tap-${shape}`).getByTestId("grade");

    // choose: the guessing tick comes first; the arrows move the choice without answering; Enter on the right one
    // answers with it.
    const choose = win.getByTestId("tap-choose");
    await choose.getByRole("radio").first().focus();
    for (let i = 0; i < 4; i++) {
      await key("ArrowRight");
      if (await choose.getByRole("radio", { name: "Adding a node to a ring" }).isChecked()) break;
    }
    await expect(choose.getByRole("radio", { name: "Adding a node to a ring" })).toBeChecked();
    await expect(grade("choose")).toHaveCount(0);
    await expect(choose.getByRole("button", { name: "Submit answer" })).toHaveCount(0);
    // The guessing tick is reached and set from the keyboard, and the host reads it.
    await choose.getByRole("checkbox", { name: "Mostly guessing" }).focus();
    await key("Space");
    await choose.getByRole("radio", { name: "Adding a node to a ring" }).focus();
    await key("Enter");
    await expect(choose.getByTestId("guessing")).toHaveText("true");
    await expect(grade("choose")).toContainText("gotIt");
    await expect(choose.getByText("Right", { exact: true })).toBeVisible();

    // spot: Space ticks the wrong step.
    const spot = win.getByTestId("tap-spot");
    await spot.getByRole("checkbox", { name: /Walk anticlockwise/ }).focus();
    await key("Space");
    await spot.getByRole("button", { name: "Submit answer" }).focus();
    await key("Enter");
    await expect(grade("spot")).toContainText("gotIt");

    // order: the arrows on a row's handle move it. Read the order, then move rows until it is the key's.
    const order = win.getByTestId("tap-order");
    const want = ["Place the node on the ring", "Find the keys it now owns", "Move only those keys"];
    for (const [target, text] of want.entries()) {
      const handle = order.getByRole("button", { name: new RegExp(`^${text}, position`) });
      await handle.focus();
      // The focus is focused once; every further arrow press must find it where the last one left it.
      for (let guard = 0; guard < 4; guard++) {
        const at =
          Number(/position (\d+) of/.exec((await win.locator(":focus").getAttribute("aria-label")) ?? "")?.[1]) - 1;
        if (at === target) break;
        await key(at > target ? "ArrowUp" : "ArrowDown");
      }
      await expect(win.locator(":focus")).toHaveAttribute(
        "aria-label",
        new RegExp(`^${text}, position ${target + 1} of 3`),
      );
    }
    await order.getByRole("button", { name: "Submit answer" }).focus();
    await key("Enter");
    await expect(grade("order")).toContainText("gotIt");

    // match: Enter on a left item, Enter on its right partner; a wrong pair is a Not yet in the grade.
    const match = win.getByTestId("tap-match");
    const pair = async (left: string, right: string) => {
      await match.getByRole("button", { name: new RegExp(`^${left}`) }).focus();
      await key("Enter");
      await match.getByRole("button", { name: new RegExp(`^${right}`) }).focus();
      await key("Enter");
    };
    await pair("Mod N", "Moves almost every key");
    await pair("Ring", "Moves about 1/N of the keys");
    await match.getByRole("button", { name: "Submit answer" }).focus();
    await key("Enter");
    await expect(grade("match")).toContainText("gotIt");
  } finally {
    await close();
  }
});
