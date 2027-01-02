// Shared local SQLite store composed from focused domain modules over the platform-free SqlDriver port.
import type { SqlDriver } from "../ports";
import { createAccountsStore, type AccountsStore } from "./accounts";
import { createAttachmentsStore, type AttachmentsStore } from "./attachments";
import { createBasesStore, type BasesStore } from "./bases";
import { createCommentsStore, type CommentsStore } from "./comments";
import { createFoldersStore, type FoldersStore } from "./folders";
import { createKnownUsersStore, type KnownUsersStore } from "./known-users";
import { createMembershipStore, type MembershipStore } from "./membership";
import { createNotesStore, type NotesStore } from "./notes";
import { createOutboxStore, type OutboxStore } from "./outbox";
import { createRefusedEditsStore, type RefusedEditsStore } from "./refused-edits";
import { initializeStoreSchema } from "./schema";
import { createSearchStore, type SearchStore } from "./search";
import { createSpaceMembersStore, type SpaceMembersStore } from "./space-members";
import { createSpacesStore, type SpacesStore } from "./spaces";
import { createVersionsStore, type VersionsStore } from "./versions";

export type Store = {
  accounts: AccountsStore;
  spaces: SpacesStore;
  members: SpaceMembersStore;
  folders: FoldersStore;
  notes: NotesStore;
  outbox: OutboxStore;
  membership: MembershipStore;
  knownUsers: KnownUsersStore;
  refusedEdits: RefusedEditsStore;
  attachments: AttachmentsStore;
  comments: CommentsStore;
  versions: VersionsStore;
  search: SearchStore;
  bases: BasesStore;
  close(): Promise<void>;
};

export async function openStore(driver: SqlDriver): Promise<Store> {
  await initializeStoreSchema(driver);
  return {
    accounts: createAccountsStore(driver),
    spaces: createSpacesStore(driver),
    members: createSpaceMembersStore(driver),
    folders: createFoldersStore(driver),
    notes: createNotesStore(driver),
    outbox: createOutboxStore(driver),
    membership: createMembershipStore(driver),
    knownUsers: createKnownUsersStore(driver),
    refusedEdits: createRefusedEditsStore(driver),
    attachments: createAttachmentsStore(driver),
    comments: createCommentsStore(driver),
    versions: createVersionsStore(driver),
    search: createSearchStore(driver),
    bases: createBasesStore(driver),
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
export type { BasesStore, SpaceBaseQueryOptions, SpaceBaseYamlResult } from "./bases";
export type { CommentsStore, ConfirmedCommentEvent, PendingCommentEvent, StoredCommentThread } from "./comments";
export type { FoldersStore, StoredFolder } from "./folders";
export type { KnownUser, KnownUsersStore, PinKnownUserInput, PinResult } from "./known-users";
export type { MembershipStore, StoredMembershipEntry } from "./membership";
export type { StoredNoteProperty } from "./note-properties";
export type { NotesStore, StoredNote, StoredNoteSummary } from "./notes";
export type { TrashErasure } from "./tree-projection";
export { MAX_OUTBOX_COALESCE_BYTES, type OutboxItem, type OutboxKind, type OutboxStore } from "./outbox";
export type { ErasedNoteFallback, RefusedEditsStore } from "./refused-edits";
export { STORE_SCHEMA_VERSION } from "./schema";
export type { SearchStore } from "./search";
export type { ConfirmedVersion, PendingVersion, StoredVersion, StoredVersionSummary, VersionsStore } from "./versions";
export type { RosterUser, SpaceMembersStore, StoredSpaceMember } from "./space-members";
export type {
  AccountSpaceSummary,
  CreateSpaceInput,
  EnsureRemoteSpaceInput,
  LocalSpaceRole,
  SpaceAccess,
  SpaceHolder,
  SpacesStore,
  StoredSpace,
} from "./spaces";
