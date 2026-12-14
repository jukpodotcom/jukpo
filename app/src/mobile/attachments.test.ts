import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientAttachments, LocalAttachment } from "../client/workspace-client";
import { createMobileAttachments } from "./attachments";

type NativeFake = {
  platform: string;
  folders: Map<string, Map<string, string>>;
  shared: { title?: string; files?: string[] }[];
  shareError: Error | undefined;
};

/** Stand-ins for the Capacitor platform, file system, and share sheet, keyed by directory then path. */
const native = vi.hoisted((): NativeFake => ({
  platform: "web",
  folders: new Map(),
  shared: [],
  shareError: undefined,
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => native.platform } }));

vi.mock("@capacitor/filesystem", () => {
  const folder = (directory: string): Map<string, string> => {
    const files = native.folders.get(directory) ?? new Map<string, string>();
    native.folders.set(directory, files);
    return files;
  };
  return {
    Directory: { Documents: "DOCUMENTS", Cache: "CACHE", Data: "DATA" },
    Filesystem: {
      async stat({ path, directory }: { path: string; directory: string }) {
        if (!folder(directory).has(path)) throw new Error("File does not exist");
        return { type: "file", size: 0, ctime: 0, mtime: 0, uri: path, name: path };
      },
      async writeFile({ path, data, directory }: { path: string; data: string; directory: string }) {
        // Like the real plugin, a write replaces whatever file had that name.
        folder(directory).set(path, data);
        return { uri: `file:///${directory}/${path}` };
      },
      async rmdir({ path, directory }: { path: string; directory: string }) {
        for (const key of [...folder(directory).keys()]) {
          if (key.startsWith(`${path}/`)) folder(directory).delete(key);
        }
      },
    },
  };
});

vi.mock("@capacitor/share", () => ({
  Share: {
    async share(options: { title?: string; files?: string[] }) {
      native.shared.push(options);
      if (native.shareError !== undefined) throw native.shareError;
      return {};
    },
  },
}));

const noAccess = "This account does not have access to that space.";

/** A ClientAttachments whose reads wait for `release` and whose Space access can be withdrawn. */
function fakeClient(name = "a.png") {
  const state = { access: true, reads: 0 };
  const release = Promise.withResolvers<void>();
  const requireAccess = (): void => {
    if (!state.access) throw new Error(noAccess);
  };
  const client: ClientAttachments = {
    add: async () => {
      throw new Error("Not used");
    },
    discard: async () => {},
    async get(spaceId, attachmentId) {
      requireAccess();
      return { spaceId, id: attachmentId, name: "a.png", mime: "image/png", size: 3, state: "ready" };
    },
    async read(spaceId, attachmentId): Promise<LocalAttachment> {
      state.reads++;
      await release.promise;
      requireAccess();
      return { spaceId, id: attachmentId, name, mime: "image/png", data: Uint8Array.of(1, 2, 3) };
    },
  };
  return { client, state, release };
}

describe("mobile attachment URLs", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shares one blob URL between callers that ask at the same time", async () => {
    const created = vi.spyOn(URL, "createObjectURL");
    const revoked = vi.spyOn(URL, "revokeObjectURL");
    const { client, state, release } = fakeClient();
    const attachments = createMobileAttachments(client);
    const [space, id] = [randomUUID(), randomUUID()];

    const both = Promise.all([attachments.url(space, id), attachments.url(space, id)]);
    release.resolve();
    const [first, second] = await both;

    expect(second).toBe(first);
    expect(state.reads).toBe(1);
    expect(created).toHaveBeenCalledTimes(1);
    expect(revoked).not.toHaveBeenCalled();
    expect(await attachments.url(space, id)).toBe(first);
  });

  it("refuses a cached URL once access ends and revokes it to free the decrypted bytes", async () => {
    const revoked = vi.spyOn(URL, "revokeObjectURL");
    const { client, state, release } = fakeClient();
    release.resolve();
    const attachments = createMobileAttachments(client);
    const [space, id] = [randomUUID(), randomUUID()];
    const live = await attachments.url(space, id);

    state.access = false;
    await expect(attachments.url(space, id)).rejects.toThrow(noAccess);
    await attachments.revokeUnreadable();
    expect(revoked).toHaveBeenCalledExactlyOnceWith(live);

    state.access = true;
    const fresh = await attachments.url(space, id);
    expect(fresh).not.toBe(live);
    expect(state.reads).toBe(2);
  });

  it("keeps URLs the signed-in Accounts can still read", async () => {
    const revoked = vi.spyOn(URL, "revokeObjectURL");
    const { client, release } = fakeClient();
    release.resolve();
    const attachments = createMobileAttachments(client);
    const space = randomUUID();
    const id = randomUUID();
    const live = await attachments.url(space, id);

    await attachments.revokeUnreadable();
    expect(revoked).not.toHaveBeenCalled();
    expect(await attachments.url(space, id)).toBe(live);
  });
});

describe("mobile attachment opening and saving", () => {
  beforeEach(() => {
    native.platform = "ios";
    native.folders.clear();
    native.shared.length = 0;
    native.shareError = undefined;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("saves a second copy of a name beside the first instead of overwriting it", async () => {
    const { client, release } = fakeClient("scan.pdf");
    release.resolve();
    const attachments = createMobileAttachments(client);
    const space = randomUUID();

    await attachments.saveAs(space, randomUUID());
    await Promise.all([attachments.saveAs(space, randomUUID()), attachments.saveAs(space, randomUUID())]);

    expect([...(native.folders.get("DOCUMENTS")?.keys() ?? [])]).toEqual(["scan.pdf", "scan (2).pdf", "scan (3).pdf"]);
  });

  it("opens a native copy through the share sheet, replacing the copy shared before it", async () => {
    const { client, release, state } = fakeClient("scan.pdf");
    release.resolve();
    const attachments = createMobileAttachments(client);
    const space = randomUUID();

    expect(await attachments.open(space, randomUUID())).toEqual({ kind: "opened" });
    native.shareError = new Error("Share canceled");
    expect(await attachments.open(space, randomUUID())).toEqual({ kind: "opened" });

    const cached = [...(native.folders.get("CACHE")?.keys() ?? [])];
    expect(cached).toHaveLength(1);
    expect(cached[0]).toMatch(/^opened\/[0-9a-f-]{36}\/scan\.pdf$/);
    expect(native.shared).toEqual([
      { title: "scan.pdf", files: [expect.stringMatching(/^file:\/\/\/CACHE\/opened\/.+\/scan\.pdf$/)] },
      { title: "scan.pdf", files: [`file:///CACHE/${cached[0] ?? ""}`] },
    ]);
    expect(state.reads).toBe(2);

    native.shareError = new Error("No app can open this file");
    await expect(attachments.open(space, randomUUID())).rejects.toThrow("No app can open this file");
  });

  it("opens in a new tab on the web platform, reading the bytes once", async () => {
    native.platform = "web";
    const opened = vi.fn();
    vi.stubGlobal("window", { open: opened });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:scan");
    const { client, release, state } = fakeClient("scan.pdf");
    release.resolve();
    const attachments = createMobileAttachments(client);
    const [space, id] = [randomUUID(), randomUUID()];

    expect(await attachments.open(space, id)).toEqual({ kind: "opened" });
    expect(opened).toHaveBeenCalledExactlyOnceWith("blob:scan", "_blank", "noopener,noreferrer");
    expect(state.reads).toBe(1);
    expect(await attachments.url(space, id)).toBe("blob:scan");
    expect(state.reads).toBe(1);
    expect(native.shared).toEqual([]);
  });

  it("refuses to open a file type the operating system might run", async () => {
    const { client, release } = fakeClient("setup.exe");
    release.resolve();
    const attachments = createMobileAttachments(client);
    expect(await attachments.open(randomUUID(), randomUUID())).toEqual({ kind: "blocked-unsafe-extension" });
    expect(native.shared).toEqual([]);
  });
});
