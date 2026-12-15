// Shared local SQLite store composed from focused domain modules over the platform-free SqlDriver port.
import type { SqlDriver } from "../ports";
import { createAccountsStore, type AccountsStore } from "./accounts";
import { createAttachmentsStore, type AttachmentsStore } from "./attachments";
import { createFoldersStore, type FoldersStore } from "./folders";
import { createKnownUsersStore, type KnownUsersStore } from "./known-users";
import { createMembershipStore, type MembershipStore } from "./membership";
import { createNotesStore, type NotesStore } from "./notes";
import { createOutboxStore, type OutboxStore } from "./outbox";
import { initializeStoreSchema } from "./schema";
import { createSearchStore, type SearchStore } from "./search";
import { createSpacesStore, type SpacesStore } from "./spaces";

export type Store = {
  accounts: AccountsStore;
  spaces: SpacesStore;
  folders: FoldersStore;
  notes: NotesStore;
  outbox: OutboxStore;
  membership: MembershipStore;
  knownUsers: KnownUsersStore;
  attachments: AttachmentsStore;
  search: SearchStore;
  close(): Promise<void>;
};

export async function openStore(driver: SqlDriver): Promise<Store> {
  await initializeStoreSchema(driver);
  return {
    accounts: createAccountsStore(driver),
    spaces: createSpacesStore(driver),
    folders: createFoldersStore(driver),
    notes: createNotesStore(driver),
    outbox: createOutboxStore(driver),
    membership: createMembershipStore(driver),
    knownUsers: createKnownUsersStore(driver),
    attachments: createAttachmentsStore(driver),
    search: createSearchStore(driver),
    close: () => driver.close(),
  };
}

export type { AccountsStore, StoredAccount, StoredAccountRole, UpsertAccountInput } from "./accounts";
export type {
  AttachmentFile,
  AttachmentsStore,
  DroppedFiles,
  DownloadedAttachmentInput,
  LocalAttachmentInput,
  PendingUpload,
  StoredAttachment,
  StoredAttachmentState,
} from "./attachments";
export type { FoldersStore, StoredFolder } from "./folders";
export type { KnownUser, KnownUsersStore, PinKnownUserInput, PinResult } from "./known-users";
export type { MembershipStore, StoredMembershipEntry } from "./membership";
export type { StoredNoteProperty } from "./note-properties";
export type { NotesStore, StoredNote, StoredNoteSummary } from "./notes";
export type { TrashErasure } from "./tree-projection";
export { MAX_OUTBOX_COALESCE_BYTES, type OutboxItem, type OutboxKind, type OutboxStore } from "./outbox";
export { STORE_SCHEMA_VERSION } from "./schema";
export type { SearchStore } from "./search";
export type {
  AccountSpaceSummary,
  CreateSpaceInput,
  EnsureRemoteSpaceInput,
  LocalSpaceRole,
  SpacesStore,
  StoredSpace,
  UnsavedReason,
} from "./spaces";
