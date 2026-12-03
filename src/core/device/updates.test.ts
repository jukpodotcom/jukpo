import { expect, it } from "vitest";
import type { UpdateStatus } from "../port";
import { FakeUpdates } from "../testing/fake-port";
import { createUpdates, type UpdateLine } from "./updates";

/** The line About shows for `status`. */
const lineOf = (status: UpdateStatus) => {
  const port = new FakeUpdates();
  port.status_ = status;
  return createUpdates(port).status();
};

/** The lines a look shows, until the one that is not moving. */
const look = (port: FakeUpdates) =>
  new Promise<UpdateLine[]>((resolve) => {
    const shown: UpdateLine[] = [];
    createUpdates(port).check((line) => {
      shown.push(line);
      if (!line.moving) resolve(shown);
    });
  });

it("says updates are off, and why, under the title and on the disabled button", async () => {
  const line = await lineOf({ state: "off", why: "unsigned" });
  expect(line.text).toBe("Updates are off in this build");
  expect(line.checkDisabled).toMatch(/not signed/);
  expect(line.help).toBe(line.checkDisabled);
  expect((await lineOf({ state: "off", why: "unpackaged" })).checkDisabled).toMatch(/source/);
  expect((await lineOf({ state: "off", why: "package-type" })).checkDisabled).toMatch(/AppImage/);
  expect((await lineOf({ state: "off", why: "linux-off" })).checkDisabled).toMatch(/Linux build/);
  expect((await lineOf({ state: "off", why: "updater-missing" })).checkDisabled).toMatch(/could not be loaded/);
});

it("only a ready update offers a restart, and only a look or a download keeps the page looking", async () => {
  expect(await lineOf({ state: "ready", version: "1.2.0" })).toMatchObject({
    restartTo: "1.2.0",
    moving: false,
    checkDisabled: null,
  });
  expect(await lineOf({ state: "downloading", version: "1.2.0" })).toMatchObject({ restartTo: null, moving: true });
  expect(await lineOf({ state: "checking" })).toMatchObject({ moving: true });
  for (const state of ["idle", "current", "failed"] as const)
    expect(await lineOf({ state })).toMatchObject({ restartTo: null, moving: false, checkDisabled: null, help: null });
});

it("a look says Looking for updates… at once, then how it went", async () => {
  const port = new FakeUpdates();
  port.status_ = { state: "idle" };
  port.afterCheck = { state: "current" };
  expect((await look(port)).map((l) => l.text)).toEqual(["Looking for updates…", "Jukpo is up to date"]);
});

it("a look that fails reads as a line, not an error", async () => {
  const port = new FakeUpdates();
  port.check = () => Promise.reject(new Error("offline"));
  expect((await look(port)).at(-1)).toMatchObject({
    text: "Jukpo could not look for updates. Try again later",
    checkDisabled: null,
  });
});
