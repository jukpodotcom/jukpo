import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { recordNames, windowUp } from "../support/ui";

test("the home folder's summary travels UI -> core -> port -> adapter and back", async () => {
  const { app, close } = await launch();
  try {
    const window = await app.firstWindow();
    await windowUp(window);
    expect(await recordNames(window)).toEqual(["hello.txt", "jukpo-record.json", "notes"]);
    expect(await window.title()).toBe("Jukpo");
    // The renderer has no Node.
    expect(await window.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe("undefined");
    await window.screenshot({ path: "test-results/round-trip.png" });
  } finally {
    await close();
  }
});
