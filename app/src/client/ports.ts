// Platform capability ports implemented by Desktop (Electron) and Mobile (Capacitor) shells.

/** Encrypted-at-rest key-value persistence for the serialized session vault. */
export interface SecretStore {
  read(): Promise<string | undefined>;
  write(value: string): Promise<void>;
}

/** Platform HTTP transport used by the client engine. */
export type HttpClient = (url: string, init: RequestInit) => Promise<Response>;

export type SqlParam = string | number | Uint8Array | null;
export type SqlRow = Record<string, SqlParam>;

/** Async SQLite query interface used inside and outside transactions. */
export interface SqlConnection {
  execute(sql: string, params?: readonly SqlParam[]): Promise<void>;
  query(sql: string, params?: readonly SqlParam[]): Promise<SqlRow[]>;
}

/** Platform SQLite driver implemented by Desktop (node:sqlite) and Mobile (@capacitor-community/sqlite). */
export interface SqlDriver extends SqlConnection {
  transaction<T>(fn: (tx: SqlConnection) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Platform storage for decrypted Attachment bytes, keyed by Space and Attachment ID. SQLite holds their metadata,
 * so `write` must be durable before the caller records the Attachment, and a missing file reads as undefined.
 */
export interface AttachmentStore {
  write(spaceId: string, attachmentId: string, bytes: Uint8Array): Promise<void>;
  read(spaceId: string, attachmentId: string): Promise<Uint8Array | undefined>;
  has(spaceId: string, attachmentId: string): Promise<boolean>;
  remove(spaceId: string, attachmentId: string): Promise<void>;
  removeSpace(spaceId: string): Promise<void>;
  /** Spaces that have files on this Device, so files outliving their Space in SQLite can be swept. */
  listSpaces(): Promise<string[]>;
}
