// Typed Bridge contract shared by Desktop (Electron IPC), Mobile (Capacitor in-process), and Renderer UI.
import { hasExactKeys, isUsername as isUsernameText, userChanges, type UserChange } from "@jukpo/core";
import type { BaseViewType } from "@jukpo/core/bases";
import type { CommentAnchor, CommentStatus } from "@jukpo/core/comments";
import type { NoteKind, PropertyType } from "@jukpo/core/note-doc";
import type { VersionDiff, VersionSnapshot } from "@jukpo/core/versions";
import { isServerOrigin } from "./server-address";
import { isNullableItemIcon, isSpaceColor, type SpaceColor, type SpaceLook } from "./space-look";
import type { WorkspaceEvent } from "./workspace-events";

export {
  formatLetterIcon,
  initialOf,
  isEmojiIcon,
  isItemIcon,
  isNullableItemIcon,
  parseEmojiIcon,
  parseLetterIcon,
  spaceColors,
  type SpaceColor,
  type SpaceLook,
} from "./space-look";
export { isNonEmptyBytes, isWorkspaceEvent, type WorkspaceEvent } from "./workspace-events";
export type { UserChange } from "@jukpo/core";
export { isCommentAnchor, isCommentStatus, type CommentAnchor, type CommentStatus } from "@jukpo/core/comments";
export type { NoteKind } from "@jukpo/core/note-doc";
export type { BlockChange, PropertyChange, TextChange, VersionDiff, VersionSnapshot } from "@jukpo/core/versions";

export type Role = "admin" | "user";

export type Person = {
  username: string;
  displayName: string;
};

export type Account = {
  serverAddress: string;
  serverName: string;
  username: string;
  displayName: string;
  role: Role;
};

export type Newcomer = {
  username: string;
  displayName: string;
  password: string;
  recoveryKey: readonly string[];
};

export type ServerSetup = {
  setupCode: string;
  serverName: string;
  admin: Newcomer;
};

export type TooManyTries = { kind: "too-many-tries"; seconds: number };

export type FoundServer = { kind: "new" } | { kind: "ready"; name: string };

export type SetupCheck = { kind: "ok" } | { kind: "wrong-setup-code" } | TooManyTries;

export type SignedIn = { kind: "ok"; account: Account };

export type SetupResult = SignedIn | { kind: "wrong-setup-code" } | TooManyTries;

export type LoginResult = SignedIn | { kind: "unknown-user" | "wrong-password" | "disabled" } | TooManyTries;

export type ResetResult = SignedIn | { kind: "unknown-user" | "wrong-key" | "disabled" } | TooManyTries;

export type InviteLookup =
  | { kind: "open" | "expired" | "used" | "revoked"; serverName: string; invitedBy: Person | null }
  | { kind: "unknown-invite" }
  | TooManyTries;

export type Availability =
  | { kind: "free" | "taken" }
  | { kind: "held"; until: number }
  | { kind: "unknown-invite" | "closed-invite" }
  | TooManyTries;

export type JoinResult =
  SignedIn | { kind: "unknown-invite" | "closed-invite" | "username-unavailable" } | TooManyTries;

export type UnlockResult = { kind: "ok" } | { kind: "wrong-password" } | TooManyTries;

export type CreatedInvite = { token: string; expiresAt: number };

/** A User on the Server as an Admin manages them; non-Admins see only enabled Users (U21, A5). */
export type ServerUser = { id: string; username: string; displayName: string; role: Role; disabled: boolean };

/** A deleted User an Admin can bring back until `heldUntil` (A11, A15). */
export type DeletedServerUser = { username: string; displayName: string; heldUntil: number };

/** An Invite an Admin can still hand out (I8). */
export type OpenServerInvite = { token: string; expiresAt: number; createdBy: Person };

export type SessionRefusal = "logged-out" | "disabled" | "deleted";

/**
 * The Server's Users as an Account sees them: a deleted Account learns only until when Undo is possible (A10),
 * an authoritative session refusal (`logged-out`, `disabled`, or `deleted`) evicts any prior snapshot, and only
 * an Admin's directory lists deleted Users and open Invites.
 */
export type ServerDirectory =
  | { kind: "deleted"; heldUntil: number }
  | { kind: "refused"; reason: SessionRefusal }
  | {
      kind: "user";
      serverName: string;
      users: ServerUser[];
      deleted: DeletedServerUser[];
      invites: OpenServerInvite[];
    };

export type SpaceRole = "owner" | "editor" | "reader";

/** Why the Server refused an Account's unsent edits to a Space: it became a Reader, or lost the Space (N13). */
export type SpaceRefusal = "read-only" | "not-a-member";

export type SpaceSummary = {
  id: string;
  accountId: string;
  serverAddress: string;
  name: string;
  color: SpaceColor | null;
  icon: string | null;
  role: SpaceRole;
  folderCount: number;
  noteCount: number;
  createdAt: number;
  updatedAt: number;
  /** Its roster names someone besides the Owner, so it locks after a Lease without sync (D7). */
  shared: boolean;
  /** Locked until a sync or the Account's Password unlocks it (D7). */
  locked: boolean;
  /** The Server holds it for its deleted Owner, so it is read-only until Undo or the Lease ends (D4). */
  held: boolean;
  /** Set while the Account has refused edits to export or drop; a `not-a-member` Space is no longer theirs. */
  refusal: SpaceRefusal | null;
  hasRefusedEdits: boolean;
};

/** A Member of a Space as its member list shows them (M11). */
export type SpaceMember = { userId: string; username: string; displayName: string; role: SpaceRole };

/** A User on the Server the Owner can grant a Space to (U21). */
export type ShareablePerson = { id: string; username: string; displayName: string };

/** One change an Owner makes to a Space's Members, naming each User by username. */
export type MemberChange =
  | { kind: "grant"; username: string; role: "editor" | "reader" }
  | { kind: "role"; username: string; role: "editor" | "reader" }
  | { kind: "remove"; username: string };

/** The usernames a grant could not name because the Server no longer has them (M22); the other changes saved. */
export type MemberUpdateResult = { missing: string[] };

export type RefusedEditReason = SpaceRefusal | "erased" | "reverted";

/** A Page whose unsent edits the Server refused, with its last local state to export (N13). */
export type RefusedNoteEdit = { noteId: string; title: string; state: Uint8Array; reason: RefusedEditReason };

/** What dropping refused edits would lose: Pages, and changes to the Space's tree, name, or Look. */
export type RefusedEdits = { refusal: SpaceRefusal | null; notes: RefusedNoteEdit[]; hasSpaceChanges: boolean };

export type ConnectionState =
  "connected" | "connecting" | "offline" | "unauthorized" | "app-too-old" | "server-too-old" | "disabled" | "deleted";

export type AccountCatalog = {
  accountId: string;
  account: Account;
  connection: ConnectionState;
  spaces: SpaceSummary[];
};

export type FolderSummary = {
  id: string;
  spaceId: string;
  parentId: string | null;
  name: string;
  icon: string | null;
  createdAt: number | null;
};

export type NoteSummary = {
  id: string;
  spaceId: string;
  kind?: NoteKind;
  parentId: string | null;
  title: string;
  icon: string | null;
  createdAt: number | null;
  updatedAt: number;
};

/** A Note's full Yjs state, as an editor opens it. */
export type NoteSnapshot = {
  spaceId: string;
  id: string;
  title: string;
  state: Uint8Array;
  updatedAt: number;
};

/** What a Page with a blank title is called wherever it is listed, so search finds it by that word too. */
export const untitledPageTitle = "Untitled";

/** Shared Space refusal messages emitted by the client and checked by the save queue so wording cannot drift. */
export const spaceRefusalMessages = {
  notSignedIn: "This account is not signed in.",
  noAccess: "This account does not have access to that space.",
  locked: "Unlock this space with your password to open it.",
  held: "This space is read-only while its owner's account is deleted.",
  refusedEdits: "Export or drop your unsaved changes to edit this space again.",
  noPermission: "You don't have permission to make that change in this space.",
} as const;

/** Text split into the runs a search matched and the runs around them, so a view marks matches without HTML. */
export type HighlightedText = readonly { readonly text: string; readonly match: boolean }[];

/** A Page found by search; a blank query finds recent Pages, with nothing matched and no snippet. */
export type SearchResult = {
  noteId: string;
  title: HighlightedText;
  icon: string | null;
  /** Names of the Folders holding the Page, outermost first. */
  folderPath: readonly string[];
  updatedAt: number;
  /** A stretch of the body around its first match, or its opening when only the title matched. */
  snippet: HighlightedText;
};

export type SpaceContents = {
  spaceId: string;
  folders: FolderSummary[];
  notes: NoteSummary[];
};

export type TreeItem = {
  kind: "folder" | "note";
  id: string;
};

export type SpaceLookChange = {
  name?: string;
  color?: SpaceColor | null;
  icon?: string | null;
};

export type ServersBridge = {
  lookUp(origin: string): Promise<FoundServer>;
  checkSetupCode(origin: string, setupCode: string): Promise<SetupCheck>;
  setUp(origin: string, setup: ServerSetup): Promise<SetupResult>;
  logIn(origin: string, username: string, password: string): Promise<LoginResult>;
  reset(origin: string, username: string, recoveryKey: string, password: string): Promise<ResetResult>;
  lookUpInvite(origin: string, token: string): Promise<InviteLookup>;
  availability(origin: string, token: string, username: string): Promise<Availability>;
  join(origin: string, token: string, newcomer: Newcomer): Promise<JoinResult>;
};

export type AccountsBridge = {
  list(): Promise<Account[]>;
  logOut(origin: string, username: string): Promise<Account[]>;
  unlock(origin: string, username: string, password: string): Promise<UnlockResult>;
  changePassword(origin: string, username: string, currentPassword: string, newPassword: string): Promise<UnlockResult>;
  replaceRecoveryKey(
    origin: string,
    username: string,
    password: string,
    words: readonly string[],
  ): Promise<UnlockResult>;
  createInvite(origin: string, username: string): Promise<CreatedInvite>;
  revokeInvite(origin: string, username: string, token: string): Promise<void>;
  /** The Server's Users as the Account sees them, refreshing its Server name, Display name, and role. */
  serverDirectory(origin: string, username: string): Promise<ServerDirectory>;
  /** Changes this Account's Display name (`POST /me/display-name`), refreshing the Server directory and catalog. */
  changeDisplayName(origin: string, username: string, displayName: string): Promise<ServerDirectory>;
  /** As an Admin, renames the Server (A1, S8); throws when the name is blank or the Account is no Admin. */
  renameServer(origin: string, username: string, name: string): Promise<ServerDirectory>;
  /** As an Admin, changes another User (A1, A3); throws with a message the App can show when refused. */
  changeUser(origin: string, username: string, targetUsername: string, change: UserChange): Promise<ServerDirectory>;
};

export type SpaceTask = {
  noteId: string;
  index: number;
  text: string;
  checked: boolean;
};

export type RecentPageEditor = "you" | "other" | "unknown";

export type RecentPageFilter = "all" | "you" | "other";

export type RecentPage = {
  accountId: string;
  spaceId: string;
  spaceName: string;
  spaceColor: SpaceColor | null;
  spaceIcon: string | null;
  noteId: string;
  title: string;
  icon: string | null;
  updatedAt: number;
  editedBy: RecentPageEditor;
  editorName: string | null;
};

/** One top-level item sitting in a Space's Trash (a trashed Page, or a trashed Folder with its taken Page count). */
export type TrashItem = {
  item: TreeItem;
  label: string;
  icon: string | null;
  deletedAt: number;
  noteCount: number;
};

export type PropertyKeySuggestion = {
  key: string;
  type: PropertyType;
};

export type BaseCellValue =
  | { kind: "empty" }
  | { kind: "boolean"; value: boolean }
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "date"; iso: string; display: string }
  | { kind: "link"; target: string; label: string; noteId: string | null }
  | { kind: "list"; items: readonly string[] }
  | { kind: "error"; message: string };

export type BaseColumnSpec = {
  id: string;
  label: string;
  /** Property key on `Y.Map("properties")` when editable in Base views, or null for `file.*` / `formula.*`. */
  editableKey: string | null;
};

export type BaseViewSummary = {
  name: string;
  type: BaseViewType;
};

export type BaseResultRow = {
  noteId: string;
  name: string;
  folder: string;
  cells: Record<string, BaseCellValue>;
  propertyTypes: Record<string, PropertyType>;
};

export type BaseResultGroup = {
  label: string;
  rows: BaseResultRow[];
};

export type BaseCardOptions = {
  image?: string;
  imageFit?: "cover" | "contain";
  imageAspectRatio?: number;
  cardSize?: number;
};

export type BaseTableOptions = {
  columnSize?: Readonly<Record<string, number>>;
  rowHeight?: "short" | "medium" | "tall" | "extra";
};

export type BaseQueryResponse =
  | {
      ok: true;
      views: BaseViewSummary[];
      activeView: BaseViewSummary;
      columns: BaseColumnSpec[];
      availableColumns?: BaseColumnSpec[];
      formulas?: Readonly<Record<string, string>>;
      summaries?: Readonly<Record<string, string>>;
      customSummaryValues?: Readonly<Record<string, string>>;
      cardOptions?: BaseCardOptions;
      tableOptions?: BaseTableOptions;
      rows: BaseResultRow[];
      groups?: BaseResultGroup[];
      groupByProperty?: string | null;
      totalMatched: number;
    }
  | { ok: false; errors: readonly string[] };

export type BaseQueryRequestOptions = {
  viewName?: string;
  hostNoteId?: string;
};

/** Spaces the signed-in Accounts hold, and each one's look and folder tree. */
export type SpacesBridge = {
  catalog(): Promise<AccountCatalog[]>;
  create(accountId: string, name: string, look?: Partial<SpaceLook>): Promise<SpaceSummary>;
  updateLook(accountId: string, spaceId: string, change: SpaceLookChange): Promise<void>;
  load(spaceId: string): Promise<SpaceContents>;
  /** The Space's Owner and Members with their roles and current Display names (M11). */
  members(spaceId: string): Promise<SpaceMember[]>;
  /** The Users the Account can grant Spaces to, refreshed from the Server. */
  people(accountId: string): Promise<ShareablePerson[]>;
  /** As the Space's Owner, grants, recasts, and removes Members, rotating the key when anyone leaves (M5 to M13). */
  updateMembers(accountId: string, spaceId: string, changes: readonly MemberChange[]): Promise<MemberUpdateResult>;
  /** As the Space's Owner, hands it to a current Member and leaves it (M16). */
  handOver(accountId: string, spaceId: string, toUsername: string): Promise<void>;
  /** Leaves a Space the Account does not own (M15). */
  leave(accountId: string, spaceId: string): Promise<void>;
  /** As the Space's Owner, deletes it for every Member (D1). */
  remove(accountId: string, spaceId: string): Promise<void>;
  /** Opens the Account's Spaces the Lease locked, checking the Password on this Device alone (D7). */
  unlockOffline(accountId: string, password: string): Promise<boolean>;
  refusedEdits(accountId: string, spaceId: string): Promise<RefusedEdits>;
  /** Drops refused edits, or one erased Page's, and reverts to the Server's state (N13). */
  dropRefusedEdits(accountId: string, spaceId: string, noteId?: string): Promise<void>;
};

/** A Page's content: creating it, opening its Yjs state, and saving local edits. */
export type NotesBridge = {
  create(
    accountId: string,
    spaceId: string,
    parentId: string | null,
    title?: string,
    kind?: NoteKind,
  ): Promise<NoteSummary>;
  /** Resolves undefined when the Page does not exist or has been erased. */
  load(spaceId: string, noteId: string): Promise<NoteSnapshot | undefined>;
  /** Merges one local Yjs update into the Page and queues it for sync. */
  saveUpdate(accountId: string, spaceId: string, noteId: string, update: Uint8Array): Promise<void>;
};

/** Arranging a Space's tree: Folders, where items sit, and their icons. */
export type TreeBridge = {
  createFolder(accountId: string, spaceId: string, parentId: string | null, name: string): Promise<FolderSummary>;
  renameFolder(accountId: string, spaceId: string, folderId: string, name: string): Promise<void>;
  move(accountId: string, spaceId: string, item: TreeItem, parentId: string | null): Promise<void>;
  setIcon(accountId: string, spaceId: string, item: TreeItem, icon: string | null): Promise<void>;
};

/** A Space's Trash: putting items in, listing, restoring, and permanently erasing them. */
export type TrashBridge = {
  add(accountId: string, spaceId: string, item: TreeItem): Promise<void>;
  /** Top-level trashed Pages and Folders in the Space, most recently deleted first. */
  list(spaceId: string): Promise<TrashItem[]>;
  restore(accountId: string, spaceId: string, item: TreeItem): Promise<void>;
  /** Permanently erases a trashed Page or Folder after Server confirmation (N8). */
  erase(accountId: string, spaceId: string, item: TreeItem): Promise<void>;
  /** Permanently erases every item currently in the Space's Trash after Server confirmation (N8). */
  empty(accountId: string, spaceId: string): Promise<void>;
};

/** Read-only lookups over this Device's index of live (neither deleted nor erased) Pages. */
export type IndexBridge = {
  /**
   * Pages in the Space (or under `folderId` when set) holding every word of `query` as a word prefix, title matches
   * first; a blank `query` gives the most recently updated. Any text is a valid query; `limit` defaults to 20.
   */
  search(spaceId: string, query: string, limit?: number, folderId?: string): Promise<SearchResult[]>;
  /** Most recently updated Pages across all signed-in Accounts' Spaces, with last-editor attribution. */
  recentPages(limit?: number, filter?: RecentPageFilter): Promise<RecentPage[]>;
  /** To-do items across the Space's Pages. */
  tasks(spaceId: string): Promise<SpaceTask[]>;
  /** Pages that link to `noteId`, most recently updated first. */
  linkedFrom(spaceId: string, noteId: string): Promise<NoteSummary[]>;
  /** Distinct property keys used across the Space's Pages, ordered by usage frequency. */
  propertyKeys(spaceId: string): Promise<PropertyKeySuggestion[]>;
  /** Distinct tags across the Space's Pages (frontmatter + inline), optionally excluding one Page. */
  tags(spaceId: string, excludeNoteId?: string): Promise<string[]>;
  /** Evaluates an Obsidian `.base` YAML definition against the Space's local SQLite index. */
  queryBase(spaceId: string, source: string, options?: BaseQueryRequestOptions): Promise<BaseQueryResponse>;
};

/**
 * Who wrote a comment or saved a Version, named as the member list names them; `username` is null for a User this
 * Device never knew.
 */
export type CommentAuthor = { userId: string; username: string | null; displayName: string };

export type CommentReplySummary = {
  id: string;
  author: CommentAuthor;
  body: string;
  createdAt: number;
  /** When its text last changed, or null if never edited. */
  editedAt: number | null;
  /** Not yet filed by the Server. */
  pending: boolean;
  /** Whether the Account wrote it, and so may edit or delete it. */
  mine: boolean;
};

/** A comment thread on a Page, its comments oldest first; the first is the one that opened it. */
export type CommentThreadSummary = {
  id: string;
  creator: CommentAuthor;
  anchor: CommentAnchor;
  status: CommentStatus;
  createdAt: number;
  replies: CommentReplySummary[];
  /** Whether the Account may resolve or reopen it: the Owner, an Editor, or the thread's creator. */
  canResolve: boolean;
};

/** Comment threads on a Page, kept beside its body so its Markdown never changes; any Member may comment. */
export type CommentsBridge = {
  /** The Page's threads in the order they were opened. */
  list(accountId: string, spaceId: string, noteId: string): Promise<CommentThreadSummary[]>;
  create(
    accountId: string,
    spaceId: string,
    noteId: string,
    anchor: CommentAnchor,
    body: string,
  ): Promise<CommentThreadSummary>;
  reply(accountId: string, spaceId: string, noteId: string, threadId: string, body: string): Promise<void>;
  /** Resolves or reopens a thread; does nothing when it already has `status`. */
  setStatus(accountId: string, spaceId: string, noteId: string, threadId: string, status: CommentStatus): Promise<void>;
  /** Replaces the text of a comment the Account wrote. */
  edit(
    accountId: string,
    spaceId: string,
    noteId: string,
    threadId: string,
    commentId: string,
    body: string,
  ): Promise<void>;
  /** Deletes a comment the Account wrote; deleting the thread's first comment deletes the whole thread. */
  delete(accountId: string, spaceId: string, noteId: string, threadId: string, commentId: string): Promise<void>;
};

/** A saved Version of a Page as its history lists it; `pending` until the Server files it. */
export type VersionSummary = {
  id: string;
  savedAt: number;
  author: CommentAuthor;
  pending: boolean;
  title: string;
};

/** A Version with what it kept, and how the Page has changed since (`diff` runs from the Version to the Page). */
export type VersionDetail = VersionSummary & { snapshot: VersionSnapshot; diff: VersionDiff };

/**
 * A Page's saved Versions (N9, N11). Any Member may read them; only the Owner and Editors save and restore them. The
 * App also saves one 2 minutes after the last edit, 10 minutes into continuous editing, and as the App quits.
 */
export type VersionsBridge = {
  /** The Page's Versions, newest first. */
  list(accountId: string, spaceId: string, noteId: string): Promise<VersionSummary[]>;
  /** Resolves null when this Device holds no such Version, such as one thinned out since it was listed. */
  read(accountId: string, spaceId: string, noteId: string, versionId: string): Promise<VersionDetail | null>;
  /** Saves the Page as a Version now; resolves null when its newest Version already holds it or the Account reads. */
  save(accountId: string, spaceId: string, noteId: string): Promise<VersionSummary | null>;
  /** Saves the Page as a Version if this Device edited it since its last one; the App calls it as the Page closes. */
  flush(accountId: string, spaceId: string, noteId: string): Promise<void>;
  /**
   * Saves the Page as it is, then makes it read as the Version in one ordinary edit that syncs. Resolves the ID of a
   * Version holding the Page as it was just before, so restoring that one takes this restore back.
   */
  restore(accountId: string, spaceId: string, noteId: string, versionId: string): Promise<string>;
};

/**
 * `pending-upload`: on this Device, not yet on the Server. `ready`: on this Device and the Server.
 * `remote`: on the Server only, downloaded when first viewed or opened.
 */
export type AttachmentState = "pending-upload" | "ready" | "remote";

/** An Attachment as this Device knows it; name, MIME type, and size stay null until a remote one downloads. */
export type AttachmentSummary = {
  spaceId: string;
  id: string;
  name: string | null;
  mime: string | null;
  size: number | null;
  state: AttachmentState;
};

/** A file the User picked to attach to a Note. */
export type NewAttachment = { name: string; mime: string; data: Uint8Array };

/** A file type that could run code is never opened; the App offers to save it instead. */
export type OpenAttachmentResult = { kind: "opened" } | { kind: "blocked-unsafe-extension" };

export type SaveAttachmentResult = { kind: "saved" } | { kind: "cancelled" };

export type AttachmentsBridge = {
  /**
   * Stores a file for a Note; it uploads only once a saved body of the Note shows it, so a file whose Block never
   * lands never leaves this Device. Throws RangeError when it would exceed 50 MB once sealed.
   */
  add(accountId: string, spaceId: string, noteId: string, file: NewAttachment): Promise<AttachmentSummary>;
  /** Resolves undefined when this Device knows no such Attachment. */
  get(spaceId: string, attachmentId: string): Promise<AttachmentSummary | undefined>;
  /** Downloads the Attachment when needed, then resolves a URL the page can render it from. */
  url(spaceId: string, attachmentId: string): Promise<string>;
  /** Resolves an image of a PDF Attachment's first page, or null when the platform or file has none. */
  pdfThumbnailUrl(spaceId: string, attachmentId: string): Promise<string | null>;
  /** Opens the Attachment in the operating system's viewer when its file type is on the safe allowlist. */
  open(spaceId: string, attachmentId: string): Promise<OpenAttachmentResult>;
  saveAs(spaceId: string, attachmentId: string): Promise<SaveAttachmentResult>;
  /**
   * Deletes an Attachment `add` stored whose Block never landed, such as when its Note closed first. One that a saved
   * Note shows, or that already uploaded, is kept.
   */
  discard(spaceId: string, attachmentId: string): Promise<void>;
};

export type ClipboardBridge = {
  readText(): Promise<string>;
};

export type SaveFileResult = { kind: "saved" } | { kind: "cancelled" };

/** Files the App hands the User to keep outside jukpo, such as refused Pages exported as Markdown (N13). */
export type FilesBridge = {
  /** Asks where to save `markdown`, offering `suggestedName` with a `.md` extension. */
  saveMarkdown(suggestedName: string, markdown: string): Promise<SaveFileResult>;
};

export type WebBridge = {
  open(url: string): Promise<void>;
};

export const CLOSE_FLUSH_BUDGET_MS = 2_000;
export const LEASE_MS = 7 * 24 * 60 * 60 * 1000;

export type Bridge = {
  servers: ServersBridge;
  accounts: AccountsBridge;
  spaces: SpacesBridge;
  notes: NotesBridge;
  tree: TreeBridge;
  trash: TrashBridge;
  index: IndexBridge;
  comments: CommentsBridge;
  versions: VersionsBridge;
  attachments: AttachmentsBridge;
  clipboard: ClipboardBridge;
  files: FilesBridge;
  web: WebBridge;
  onWorkspaceEvent(listener: (event: WorkspaceEvent) => void): () => void;
  /**
   * Registers work to run as the App closes or, on Mobile, hides; Desktop awaits it a few seconds at most before
   * closing. Returns an unregister.
   */
  onBeforeClose(task: () => Promise<void>): () => void;
};

/** The part of Bridge that reads and edits Spaces, their trees, and their Pages, identical on every platform. */
export type WorkspaceBridge = Pick<Bridge, "spaces" | "notes" | "tree" | "trash" | "index" | "comments" | "versions">;

export const isOrigin = (value: unknown): value is string => typeof value === "string" && isServerOrigin(value);

export function isWebAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export const isRecoveryWords = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length === 12 &&
  value.every((word) => typeof word === "string" && /^[a-z]+$/i.test(word));

export const isUserChange = (value: unknown): value is UserChange => userChanges.some((change) => change === value);

export function isNewcomer(value: unknown): value is Newcomer {
  if (!hasExactKeys(value, ["username", "displayName", "password", "recoveryKey"])) return false;
  return (
    typeof Reflect.get(value, "username") === "string" &&
    typeof Reflect.get(value, "displayName") === "string" &&
    typeof Reflect.get(value, "password") === "string" &&
    isRecoveryWords(Reflect.get(value, "recoveryKey"))
  );
}

export function isServerSetup(value: unknown): value is ServerSetup {
  if (!hasExactKeys(value, ["setupCode", "serverName", "admin"])) return false;
  return (
    typeof Reflect.get(value, "setupCode") === "string" &&
    typeof Reflect.get(value, "serverName") === "string" &&
    isNewcomer(Reflect.get(value, "admin"))
  );
}

export const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value.length > 0;

export const isNullableId = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && value.length > 0);

export const isOptionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

export const isOptionalNonEmptyString = (value: unknown): value is string | undefined =>
  value === undefined || isNonEmptyString(value);

export const isOptionalPositiveInteger = (value: unknown): value is number | undefined =>
  value === undefined || (typeof value === "number" && Number.isSafeInteger(value) && value > 0);

export const isOptionalRecentPageFilter = (value: unknown): value is RecentPageFilter | undefined =>
  value === undefined || value === "all" || value === "you" || value === "other";

export const isOptionalNoteKind = (value: unknown): value is NoteKind | undefined =>
  value === undefined || value === "page" || value === "base";

export function isOptionalBaseQueryOptions(value: unknown): value is BaseQueryRequestOptions | undefined {
  if (value === undefined) return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  for (const key of Object.keys(value)) {
    if (key !== "viewName" && key !== "hostNoteId") return false;
  }
  const viewName: unknown = Reflect.get(value, "viewName");
  const hostNoteId: unknown = Reflect.get(value, "hostNoteId");
  return isOptionalNonEmptyString(viewName) && isOptionalNonEmptyString(hostNoteId);
}

export function isTreeItem(value: unknown): value is TreeItem {
  if (!hasExactKeys(value, ["kind", "id"])) return false;
  const kind = Reflect.get(value, "kind");
  const id = Reflect.get(value, "id");
  return (kind === "folder" || kind === "note") && isNonEmptyString(id);
}

export function isSpaceLookChange(value: unknown): value is SpaceLookChange {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const allowed = new Set(["name", "color", "icon"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return false;
  }
  const name: unknown = Reflect.get(value, "name");
  if (name !== undefined && typeof name !== "string") return false;
  const color: unknown = Reflect.get(value, "color");
  if (color !== undefined && color !== null && !isSpaceColor(color)) return false;
  const icon: unknown = Reflect.get(value, "icon");
  if (icon !== undefined && !isNullableItemIcon(icon)) return false;
  return true;
}

export function isOptionalSpaceLook(value: unknown): value is Partial<SpaceLook> | undefined {
  if (value === undefined) return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const allowed = new Set(["color", "icon"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return false;
  }
  const color: unknown = Reflect.get(value, "color");
  if (color !== undefined && color !== null && !isSpaceColor(color)) return false;
  const icon: unknown = Reflect.get(value, "icon");
  if (icon !== undefined && !isNullableItemIcon(icon)) return false;
  return true;
}

const maxMemberChanges = 500;

export function isMemberChanges(value: unknown): value is MemberChange[] {
  return Array.isArray(value) && value.length <= maxMemberChanges && value.every(isMemberChange);
}

function isMemberChange(value: unknown): value is MemberChange {
  const role = (candidate: object) => {
    const named = Reflect.get(candidate, "role");
    return named === "editor" || named === "reader";
  };
  const kind = typeof value === "object" && value !== null ? Reflect.get(value, "kind") : undefined;
  if (kind === "remove") return hasExactKeys(value, ["kind", "username"]) && isUsername(Reflect.get(value, "username"));
  if (kind !== "grant" && kind !== "role") return false;
  return hasExactKeys(value, ["kind", "username", "role"]) && isUsername(Reflect.get(value, "username")) && role(value);
}

const isUsername = (value: unknown): value is string => typeof value === "string" && isUsernameText(value);

export function isNewAttachment(value: unknown): value is NewAttachment {
  if (!hasExactKeys(value, ["name", "mime", "data"])) return false;
  return (
    typeof Reflect.get(value, "name") === "string" &&
    typeof Reflect.get(value, "mime") === "string" &&
    Reflect.get(value, "data") instanceof Uint8Array
  );
}
