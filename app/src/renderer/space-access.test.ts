import { describe, expect, it } from "vitest";
import type { SpaceSummary } from "../bridge";
import { spaceBannerFor, spaceCapabilities } from "./space-access";

function space(change: Partial<SpaceSummary> = {}): SpaceSummary {
  return {
    id: "s1",
    accountId: "a1",
    serverAddress: "https://notes.example",
    name: "Studio",
    color: null,
    icon: null,
    role: "owner",
    folderCount: 0,
    noteCount: 0,
    createdAt: 0,
    updatedAt: 0,
    shared: false,
    locked: false,
    held: false,
    refusal: null,
    hasRefusedEdits: false,
    ...change,
  };
}

describe("spaceCapabilities", () => {
  it("lets an Owner of a solo Space do everything but leave it (M18)", () => {
    expect(spaceCapabilities(space())).toEqual({
      canEdit: true,
      canManageSpace: true,
      canViewMembers: true,
      canLeave: false,
      canDelete: true,
      canBrowse: true,
    });
    expect(spaceCapabilities(space({ shared: true })).canLeave).toBe(true);
  });

  it("lets an Editor edit and leave but not manage or delete the Space", () => {
    expect(spaceCapabilities(space({ role: "editor", shared: true }))).toEqual({
      canEdit: true,
      canManageSpace: false,
      canViewMembers: true,
      canLeave: true,
      canDelete: false,
      canBrowse: true,
    });
  });

  it("keeps a Reader to reading, the member list, and leaving", () => {
    expect(spaceCapabilities(space({ role: "reader", shared: true }))).toEqual({
      canEdit: false,
      canManageSpace: false,
      canViewMembers: true,
      canLeave: true,
      canDelete: false,
      canBrowse: true,
    });
  });

  it("locks everything behind the Lease, even browsing (D7)", () => {
    const locked = spaceCapabilities(space({ shared: true, locked: true }));
    expect(Object.values(locked).every((allowed) => !allowed)).toBe(true);
  });

  it("makes a Held Space read-only for its Owner too, though its members stay listed (D4)", () => {
    expect(spaceCapabilities(space({ held: true, shared: true }))).toEqual({
      canEdit: false,
      canManageSpace: false,
      canViewMembers: true,
      canLeave: false,
      canDelete: false,
      canBrowse: true,
    });
  });

  it("stops editing while refused edits wait, and hides a lost Space's members (N13)", () => {
    const readOnly = spaceCapabilities(space({ role: "editor", shared: true, refusal: "read-only" }));
    expect(readOnly).toMatchObject({ canEdit: false, canViewMembers: true, canLeave: true });
    const lost = spaceCapabilities(space({ role: "editor", shared: true, refusal: "not-a-member" }));
    expect(lost).toMatchObject({ canEdit: false, canViewMembers: false, canLeave: false, canBrowse: true });
  });
});

describe("spaceBannerFor", () => {
  it("shows nothing for a Space that works as its role says", () => {
    expect(spaceBannerFor(space())).toBeUndefined();
    expect(spaceBannerFor(space({ role: "reader" }))).toBeUndefined();
  });

  it("names the loudest edge state first", () => {
    const everything = space({ locked: true, held: true, refusal: "not-a-member", hasRefusedEdits: true });
    expect(spaceBannerFor(everything)).toEqual({ kind: "locked" });
    expect(spaceBannerFor({ ...everything, locked: false })).toEqual({ kind: "lost" });
    expect(spaceBannerFor(space({ held: true, refusal: "read-only" }))).toEqual({ kind: "held" });
    expect(spaceBannerFor(space({ refusal: "read-only", hasRefusedEdits: true }))).toEqual({
      kind: "refused-read-only",
    });
    expect(spaceBannerFor(space({ hasRefusedEdits: true }))).toEqual({ kind: "refused-notes" });
  });
});
