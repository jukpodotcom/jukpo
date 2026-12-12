// Platform capability ports implemented by Desktop (Electron) and Mobile (Capacitor) shells.

/** Encrypted-at-rest key-value persistence for the serialized session vault. */
export interface SecretStore {
  read(): Promise<string | undefined>;
  write(value: string): Promise<void>;
}

/** Platform HTTP transport used by the client engine. */
export type HttpClient = (url: string, init: RequestInit) => Promise<Response>;
