import { describe, expect, it } from "vitest";
import { createUpdates, offUpdates, updatesOff, type Updater, type UpdatesHost } from "./updates";

type Listener = (info: { version: string }) => void;

/** An updater that does what the test says when asked to look. */
function fakeUpdater(onCheck: (emit: (event: string, info?: { version: string }) => void) => void | Promise<void>) {
  const listeners = new Map<string, Listener>();
  const emit = (event: string, info = { version: "" }) => listeners.get(event)?.(info);
  const updater: Updater & { checks: number; installs: number } = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    checks: 0,
    installs: 0,
    on(event: string, listener: Listener) {
      listeners.set(event, listener);
      return updater;
    },
    async checkForUpdates() {
      updater.checks++;
      await onCheck(emit);
    },
    quitAndInstall() {
      updater.installs++;
    },
  };
  return updater;
}

const host = (over: Partial<UpdatesHost> = {}): UpdatesHost => ({
  packaged: true,
  enabled: true,
  platform: "win32",
  appImage: false,
  ...over,
});

describe("whether a build may update", () => {
  it("is off unpackaged, not enabled, and as a Linux install that is not the AppImage; on otherwise", () => {
    expect(updatesOff(host({ packaged: false }))).toBe("unpackaged");
    expect(updatesOff(host({ enabled: false }))).toBe("unsigned");
    expect(updatesOff(host({ enabled: false, platform: "linux", appImage: true }))).toBe("linux-off");
    expect(updatesOff(host({ platform: "linux" }))).toBe("package-type");
    expect(updatesOff(host({ platform: "linux", appImage: true }))).toBeNull();
    expect(updatesOff(host({ platform: "darwin" }))).toBeNull();
    expect(updatesOff(host())).toBeNull();
  });
  it("names the first thing that is wrong: a source copy is 'unpackaged' even though it is unsigned", () => {
    expect(updatesOff(host({ packaged: false, enabled: false }))).toBe("unpackaged");
  });
  it("an off port says why and does nothing", async () => {
    const off = offUpdates("unsigned");
    expect(await off.status()).toEqual({ state: "off", why: "unsigned" });
    expect(await off.check()).toEqual({ state: "off", why: "unsigned" });
    await off.restart();
  });
});

describe("the updates port", () => {
  it("starts idle, and downloads by itself and installs when the learner restarts", async () => {
    const u = fakeUpdater((emit) => {
      emit("update-available", { version: "1.2.0" });
      emit("update-downloaded", { version: "1.2.0" });
    });
    let prepared = 0;
    const updates = createUpdates(u, async () => void prepared++);
    expect(u.autoDownload && u.autoInstallOnAppQuit).toBe(true);
    expect(await updates.status()).toEqual({ state: "idle" });
    expect(await updates.check()).toEqual({ state: "ready", version: "1.2.0" });
    await updates.restart();
    expect([prepared, u.installs]).toEqual([1, 1]);
  });

  it("says current when nothing is newer, and a download under way is shown, not restarted", async () => {
    const current = createUpdates(
      fakeUpdater((emit) => emit("update-not-available")),
      async () => undefined,
    );
    expect(await current.check()).toEqual({ state: "current" });

    const u = fakeUpdater((emit) => emit("update-available", { version: "2.0.0" }));
    const updates = createUpdates(u, async () => undefined);
    expect(await updates.check()).toEqual({ state: "downloading", version: "2.0.0" });
    expect(await updates.check()).toEqual({ state: "downloading", version: "2.0.0" });
    expect(u.checks).toBe(1);
  });

  it("restart does nothing unless an update is ready", async () => {
    const u = fakeUpdater(() => undefined);
    let prepared = 0;
    const updates = createUpdates(u, async () => void prepared++);
    await updates.restart();
    expect([prepared, u.installs]).toEqual([0, 0]);
  });

  it(
    "a failed look is 'failed' with no cause, whether the updater throws or " + "emits, and the next look can succeed",
    async () => {
      let fail: "throw" | "emit" | "no" = "throw";
      const u = fakeUpdater((emit) => {
        if (fail === "throw") throw new Error("ENOTFOUND /home/someone/secret");
        if (fail === "emit") emit("error");
        else emit("update-not-available");
      });
      const updates = createUpdates(u, async () => undefined);
      expect(await updates.check()).toEqual({ state: "failed" });
      fail = "emit";
      expect(await updates.check()).toEqual({ state: "failed" });
      fail = "no";
      expect(await updates.check()).toEqual({ state: "current" });
    },
  );

  it("two looks at once make one", async () => {
    let release: () => void = () => undefined;
    const u = fakeUpdater(async (emit) => {
      await new Promise<void>((r) => (release = r));
      emit("update-not-available");
    });
    const updates = createUpdates(u, async () => undefined);
    const a = updates.check();
    const b = updates.check();
    expect(await updates.status()).toEqual({ state: "checking" });
    release();
    expect(await Promise.all([a, b])).toEqual([{ state: "current" }, { state: "current" }]);
    expect(u.checks).toBe(1);
  });
});
