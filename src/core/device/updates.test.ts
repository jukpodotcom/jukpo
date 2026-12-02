import { expect, it } from "vitest";
import { updateLine } from "./updates";

it("says updates are off, and why the button is disabled", () => {
  const line = updateLine({ state: "off", why: "unsigned" });
  expect(line.text).toBe("Updates are off in this build");
  expect(line.checkDisabled).toMatch(/not signed/);
  expect(updateLine({ state: "off", why: "unpackaged" }).checkDisabled).toMatch(/source/);
  expect(updateLine({ state: "off", why: "package-type" }).checkDisabled).toMatch(/AppImage/);
  expect(updateLine({ state: "off", why: "linux-off" }).checkDisabled).toMatch(/Linux build/);
  expect(updateLine({ state: "off", why: "updater-missing" }).checkDisabled).toMatch(/could not be loaded/);
});

it("only a ready update offers a restart, and only a look or a download keeps the page looking", () => {
  expect(updateLine({ state: "ready", version: "1.2.0" })).toMatchObject({
    restartTo: "1.2.0",
    moving: false,
    checkDisabled: null,
  });
  expect(updateLine({ state: "downloading", version: "1.2.0" })).toMatchObject({ restartTo: null, moving: true });
  expect(updateLine({ state: "checking" })).toMatchObject({ moving: true });
  for (const state of ["idle", "current", "failed"] as const)
    expect(updateLine({ state })).toMatchObject({ restartTo: null, moving: false, checkDisabled: null });
});
