// In-memory AttachmentStore for tests and tooling that need no platform file system.
import type { AttachmentStore } from "./ports";

export function createMemoryAttachmentStore(): AttachmentStore {
  const spaces = new Map<string, Map<string, Uint8Array>>();
  return {
    async write(spaceId, attachmentId, bytes) {
      const files = spaces.get(spaceId) ?? new Map<string, Uint8Array>();
      files.set(attachmentId, bytes.slice());
      spaces.set(spaceId, files);
    },
    async read(spaceId, attachmentId) {
      return spaces.get(spaceId)?.get(attachmentId)?.slice();
    },
    async has(spaceId, attachmentId) {
      return spaces.get(spaceId)?.has(attachmentId) ?? false;
    },
    async remove(spaceId, attachmentId) {
      spaces.get(spaceId)?.delete(attachmentId);
    },
    async removeSpace(spaceId) {
      spaces.delete(spaceId);
    },
    async listSpaces() {
      return [...spaces.keys()];
    },
  };
}
