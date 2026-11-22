import { expect, test } from "@playwright/test";
import { launch } from "./launch";

test("the home folder's summary travels UI -> core -> port -> adapter and back", async () => {
  const { app, close } = await launch();
  try {
    const window = await app.firstWindow();
    await expect(window.getByTestId("home-summary")).toHaveText("3 items: hello.txt, jukpo-record.json, notes/");
    expect(await window.title()).toBe("Jukpo");
    // The renderer has no Node.
    expect(await window.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe("undefined");
    await window.screenshot({ path: "test-results/round-trip.png" });
  } finally {
    await close();
  }
});
