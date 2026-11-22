/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import type { Port } from "../../src/core/port";
import { launch } from "./launch";

declare global {
  interface Window {
    jukpo: Port;
  }
}

test("the renderer can only call the port, with valid arguments, and cannot navigate or open windows", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId("home-summary")).toContainText("hello.txt");

    expect(await win.evaluate(() => Object.keys(window.jukpo).sort())).toEqual(["clock", "files"]);
    expect(await win.evaluate(() => Object.keys(window.jukpo.files).sort())).toEqual(["exists", "list", "readText", "remove", "writeText"]);

    // Bad arguments and escapes are refused, and the error does not reveal where the home folder is.
    const bad = await win.evaluate(() => (window.jukpo.files.readText as (x: unknown) => Promise<unknown>)(5).catch((e: Error) => e.message));
    expect(bad).toContain("must be a string");
    const escape = await win.evaluate(() => window.jukpo.files.readText("../../etc/passwd").catch((e: Error) => e.message));
    expect(escape).toContain("ESCAPE");
    expect(escape).not.toContain(home);

    // window.open is denied and navigation is blocked.
    const before = app.windows().length;
    await win.evaluate(() => { window.open("https://example.com"); });
    await win.evaluate(() => { location.href = "https://example.com/"; });
    await win.waitForTimeout(500);
    expect(app.windows().length).toBe(before);
    expect(win.url()).toMatch(/^file:\/\/.*index\.html/);
  } finally {
    await close();
  }
});
