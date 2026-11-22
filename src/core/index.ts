/**
 * The core's public face. The UI imports from here only. The core holds the
 * learning record and its rules and reaches the outside world only through
 * the `Port` it is given.
 */
import { summariseHome, type HomeSummary } from "./home";
import type { Port } from "./port";
import { openRecord, type LearningRecord } from "./record";

export interface Core {
  homeSummary(): Promise<HomeSummary>;
  /** Opens the learning record, making it (and this device's id) if the folder is new. */
  openRecord(): Promise<LearningRecord>;
}

export function createCore(port: Port): Core {
  return { homeSummary: () => summariseHome(port), openRecord: () => openRecord(port) };
}

export { RecordError } from "./record";
export type { LearningRecord, SpaceEntry, NewSpace, BridgeView, SpaceHandle } from "./record";
export type { SpaceState, AreaView, IdeaView, KeyPointView, AttemptView, LessonRef } from "./replay";
export type { NoteRef, Note, NoteVersion } from "./notes";
export type * from "./types";

export type { HomeSummary } from "./home";
export type * from "./ids";
export { isId, newId } from "./ids";
export type { Port, RecordFiles, DeviceFiles, DirEntry } from "./port";
