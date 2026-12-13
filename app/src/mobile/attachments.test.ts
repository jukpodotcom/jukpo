import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientAttachments, LocalAttachment } from "../client/workspace-client";
import { createMobileAttachments } from "./attachments";

const noAccess = "This account does not have access to that space.";

/** A ClientAttachments whose reads wait for `release` and whose Space access can be withdrawn. */
function fakeClient() {
  const state = { access: true, reads: 0 };
  const release = Promise.withResolvers<void>();
  const requireAccess = (): void => {
    if (!state.access) throw new Error(noAccess);
  };
  const client: ClientAttachments = {
    add: async () => {
      throw new Error("Not used");
    },
    async get(spaceId, attachmentId) {
      requireAccess();
      return { spaceId, id: attachmentId, name: "a.png", mime: "image/png", size: 3, state: "ready" };
    },
    async read(spaceId, attachmentId): Promise<LocalAttachment> {
      state.reads++;
      await release.promise;
      requireAccess();
      return { spaceId, id: attachmentId, name: "a.png", mime: "image/png", data: Uint8Array.of(1, 2, 3) };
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
