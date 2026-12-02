/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import type { Port } from "../../src/core/port";
import { DEVICE_VISIBLE } from "../../src/core/device/device-files";
import { launch } from "../support/launch";
import { recordNames, windowUp } from "../support/ui";

declare global {
  interface Window {
    jukpo: Port;
  }
}

test(
  "the renderer can only call the port, with " +
    "valid arguments, and cannot navigate or " +
    "open windows; the " +
    "record's summary travels " +
    "UI -> core -> port -> adapter and back",
  async () => {
    const { app, home, close } = await launch();
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      // The round trip, before anything below writes: the record the launch made, read through the port. The renderer
      // has no Node.
      expect(await recordNames(win)).toEqual(["hello.txt", "jukpo-record.json", "notes"]);
      expect(await win.title()).toBe("Jukpo");
      expect(await win.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe("undefined");
      await win.screenshot({ path: "test-results/round-trip.png" });
      // Without JUKPO_DIAGNOSTICS the window has no diagnostics page (models.spec.ts opens it with the flag).
      await expect(win.getByTestId("diagnostics")).toHaveCount(0);

      expect(await win.evaluate(() => Object.keys(window.jukpo).sort())).toEqual([
        "clock",
        "device",
        "machine",
        "menu",
        "models",
        "random",
        "record",
        "shell",
        "updates",
        "window",
      ]);
      // The right-click menu: one boolean in, which entry was chosen out.
      expect(await win.evaluate(() => Object.keys(window.jukpo.menu).sort())).toEqual(["askable", "onAboutSelection"]);
      expect(await win.evaluate(() => Object.keys(window.jukpo.record).sort())).toEqual([
        "appendText",
        "eraseSpace",
        "list",
        "readText",
        "stat",
        "writeText",
      ]);
      expect(await win.evaluate(() => Object.keys(window.jukpo.device).sort())).toEqual([
        "appendText",
        "list",
        "readText",
        "remove",
        "stat",
        "writeText",
      ]);
      expect(await win.evaluate(() => Object.keys(window.jukpo.updates).sort())).toEqual([
        "check",
        "restart",
        "status",
      ]);

      // Bad arguments and escapes are refused, and the error does not reveal where the home folder is.
      const bad = await win.evaluate(() =>
        (window.jukpo.record.readText as (x: unknown) => Promise<unknown>)(5).catch((e: Error) => e.message),
      );
      expect(bad).toContain("must be a string");
      // The record's write needs an expectation, and a bad one is refused before anything is written.
      const noExpect = await win.evaluate(() =>
        (window.jukpo.record.writeText as (a: string, b: string) => Promise<unknown>)("x.md", "x").catch(
          (e: Error) => e.message,
        ),
      );
      expect(noExpect).toContain("expected 3 arguments");
      const badExpect = await win.evaluate(() =>
        (window.jukpo.record.writeText as (a: string, b: string, c: unknown) => Promise<unknown>)(
          "x.md",
          "x",
          "yes",
        ).catch((e: Error) => e.message),
      );
      expect(badExpect).toContain("absent");
      // A record path is spelt one way (no "..", "." or "\"), so the bridge refuses an escape before the adapter sees
      // it; the device folder's adapter refuses it itself.
      const escape = await win.evaluate(() =>
        window.jukpo.record.readText("../../etc/passwd").catch((e: Error) => e.message),
      );
      expect(escape).toContain("a path into the record");
      const deviceEscape = await win.evaluate(() =>
        window.jukpo.device.readText("../../etc/passwd").catch((e: Error) => e.message),
      );
      expect(deviceEscape).toContain("ESCAPE");
      for (const message of [escape, deviceEscape]) expect(message).not.toContain(home);

      // Erasing takes a Space's id, never a path; a live Space is refused; a marker cannot be written by hand.
      const erase = await win.evaluate(async () => {
        const out: string[] = [];
        for (const arg of ["../..", "spaces/s_000000000001", "s_000000000001/.."])
          out.push(
            await window.jukpo.record.eraseSpace(arg).then(
              () => "allowed",
              (e: Error) => e.message,
            ),
          );
        return out;
      });
      for (const e of erase) expect(e).toContain("a Space's id");
      expect(
        await win.evaluate(() =>
          window.jukpo.record.eraseSpace("s_000000000001").then(
            () => "allowed",
            (e: Error) => e.message,
          ),
        ),
      ).toContain("NOT_ARCHIVED");
      expect(
        await win.evaluate(() =>
          window.jukpo.record.writeText("erased/s_000000000001.json", "{}", "absent").then(
            () => "allowed",
            (e: Error) => e.message,
          ),
        ),
      ).toContain("DENIED");

      // The device folder shows only what the renderer may use: not Chromium's own files, not secrets.
      const denied = await win.evaluate(() =>
        window.jukpo.device.readText("secrets.json").catch((e: Error) => e.message),
      );
      expect(denied).toContain("DENIED: readText secrets.json");
      const writes = await win.evaluate(async () => {
        const out: string[] = [];
        for (const op of [
          () => window.jukpo.device.writeText("settings.json", "{}"),
          () => window.jukpo.device.appendText("Preferences", "x"),
          () => window.jukpo.device.remove("Cookies"),
          () => window.jukpo.device.readText("record/jukpo-record.json"),
        ]) {
          out.push(
            await op().then(
              () => "allowed",
              (e: Error) => e.message,
            ),
          );
        }
        return out;
      });
      for (const w of writes) expect(w).toContain("DENIED");
      expect(await win.evaluate(() => window.jukpo.device.writeText("drafts/x.json", "{}").then(() => "ok"))).toBe(
        "ok",
      );
      expect(await win.evaluate(() => window.jukpo.machine().then((m) => m.length))).toBe(32);
      const seen = await win.evaluate(async () => (await window.jukpo.device.list("")).map((e) => e.name));
      expect(seen.every((n) => DEVICE_VISIBLE.includes(n))).toBe(true);
      // Every file the core keeps on the device is one the renderer may write (a name left off the list was refused
      // silently).
      for (const name of DEVICE_VISIBLE.filter((n) => n.endsWith(".json"))) {
        expect(
          await win.evaluate(
            (n) =>
              window.jukpo.device.readText(n).then(
                () => "ok",
                (e: Error) => (e.message.includes("DENIED") ? "DENIED" : "ok"),
              ),
            name,
          ),
          name,
        ).toBe("ok");
      }

      // The shell's operations are fixed: no path, command or address goes in, and the clipboard is given a provider,
      // never a text.
      expect(await win.evaluate(() => Object.keys(window.jukpo.shell).sort())).toEqual([
        "about",
        "cancelRecordFolder",
        "chooseRecordFolder",
        "copyInstallCommand",
        "exportNotes",
        "openGuide",
        "openRecordFolder",
        "storage",
      ]);
      const shellBad = await win.evaluate(async () => {
        const shell = window.jukpo.shell as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
        const out: string[] = [];
        for (const call of [
          () => shell["openGuide"]!("https://example.com"),
          () => shell["openGuide"]!("openai"),
          () => shell["copyInstallCommand"]!("rm -rf /"),
          () => shell["openRecordFolder"]!("/etc"),
          () => shell["chooseRecordFolder"]!("/etc"),
          () => shell["exportNotes"]!("../../etc", []),
          () => shell["exportNotes"]!("ok", [{ name: "/etc/passwd.md", text: "" }]),
          () => shell["exportNotes"]!("/tmp/x", []),
        ]) {
          out.push(
            await call().then(
              () => "allowed",
              (e: Error) => e.message,
            ),
          );
        }
        return out;
      });
      for (const w of shellBad) expect(w).toMatch(/must be|expected/);

      // The clock and random bytes are the renderer's own.
      const bytes = await win.evaluate(() => window.jukpo.random.bytes(8).length);
      expect(bytes).toBe(8);

      // window.open is denied and navigation is blocked. Each is decided inside the page's own call, so there is
      // nothing to wait out: a denied window.open returns null, and the app's own will-navigate handler has run, and
      // prevented it, before a listener added after it is told.
      const before = app.windows().length;
      await app.evaluate(({ BrowserWindow }) => {
        const prevented = new Promise<boolean>((resolve) =>
          BrowserWindow.getAllWindows()[0]!.webContents.once("will-navigate", (event) =>
            resolve(event.defaultPrevented),
          ),
        );
        (globalThis as { refusedNavigation?: Promise<boolean> }).refusedNavigation = prevented;
      });
      expect(await win.evaluate(() => window.open("https://example.com"))).toBeNull();
      await win.evaluate(() => {
        location.href = "https://example.com/";
      });
      expect(await app.evaluate(() => (globalThis as { refusedNavigation?: Promise<boolean> }).refusedNavigation)).toBe(
        true,
      );
      expect(app.windows().length).toBe(before);
      expect(win.url()).toMatch(/^file:\/\/.*index\.html/);
    } finally {
      await close();
    }
  },
);
