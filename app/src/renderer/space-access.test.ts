import { describe, expect, it } from "vitest";
import type { SpaceSummary } from "../bridge";
import { showsReadOnlyTag, spaceBadgeFor, spaceBannerFor, spaceCapabilities } from "./space-access";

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
      canComment: true,
      canManageSpace: true,
      canViewMembers: true,
      canLeave: false,
      canDelete: true,
      canBrowse: true,
      canReviewRefusedEdits: false,
    });
    expect(spaceCapabilities(space({ shared: true })).canLeave).toBe(true);
  });

  it("lets an Editor edit and leave but not manage or delete the Space", () => {
    expect(spaceCapabilities(space({ role: "editor", shared: true }))).toEqual({
      canEdit: true,
      canComment: true,
      canManageSpace: false,
      canViewMembers: true,
      canLeave: true,
      canDelete: false,
      canBrowse: true,
      canReviewRefusedEdits: false,
    });
  });

  it("keeps a Reader to reading, commenting, the member list, and leaving", () => {
    expect(spaceCapabilities(space({ role: "reader", shared: true }))).toEqual({
      canEdit: false,
      canComment: true,
      canManageSpace: false,
      canViewMembers: true,
      canLeave: true,
      canDelete: false,
      canBrowse: true,
      canReviewRefusedEdits: false,
    });
  });

  it("locks everything behind the Lease, even browsing and reviewing refused edits (D7)", () => {
    const locked = spaceCapabilities(space({ shared: true, locked: true, hasRefusedEdits: true }));
    expect(Object.values(locked).every((allowed) => !allowed)).toBe(true);
  });

  it("makes a Held Space read-only for its Owner too, though its members stay listed (D4)", () => {
    expect(spaceCapabilities(space({ held: true, shared: true }))).toEqual({
      canEdit: false,
      canComment: false,
      canManageSpace: false,
      canViewMembers: true,
      canLeave: false,
      canDelete: false,
      canBrowse: true,
      canReviewRefusedEdits: false,
    });
  });

  it("stops editing but not commenting while refused edits wait, and hides a lost Space's members (N13)", () => {
    const readOnly = spaceCapabilities(
      space({ role: "editor", shared: true, refusal: "read-only", hasRefusedEdits: true }),
    );
    expect(readOnly).toMatchObject({
      canEdit: false,
      canComment: true,
      canViewMembers: true,
      canLeave: true,
      canReviewRefusedEdits: true,
    });
    const lost = spaceCapabilities(
      space({ role: "editor", shared: true, refusal: "not-a-member", hasRefusedEdits: true }),
    );
    expect(lost).toMatchObject({
      canEdit: false,
      canComment: false,
      canViewMembers: false,
      canLeave: false,
      canBrowse: true,
      canReviewRefusedEdits: true,
    });
  });
});

describe("spaceBannerFor", () => {
  it("shows nothing for a healthy Space or a Lease-locked Space (which uses the unlock gate)", () => {
    expect(spaceBannerFor(space())).toBeUndefined();
    expect(spaceBannerFor(space({ role: "reader" }))).toBeUndefined();
    expect(spaceBannerFor(space({ locked: true, held: true, hasRefusedEdits: true }))).toBeUndefined();
  });

  it("names the loudest edge state first", () => {
    const everything = space({ held: true, refusal: "not-a-member", hasRefusedEdits: true });
    expect(spaceBannerFor(everything)).toEqual({ kind: "lost" });
    expect(spaceBannerFor(space({ held: true, refusal: "read-only" }))).toEqual({ kind: "held" });
    expect(spaceBannerFor(space({ refusal: "read-only", hasRefusedEdits: true }))).toEqual({
      kind: "refused-read-only",
    });
    expect(spaceBannerFor(space({ hasRefusedEdits: true }))).toEqual({ kind: "refused-notes" });
  });
});

describe("spaceBadgeFor and showsReadOnlyTag", () => {
  it("orders tile and card badges as locked, unsaved changes, then held read-only", () => {
    expect(spaceBadgeFor(space())).toBeUndefined();
    expect(spaceBadgeFor(space({ role: "reader" }))).toBeUndefined();
    expect(spaceBadgeFor(space({ held: true }))).toEqual({ kind: "read-only", label: "Read-only" });
    expect(spaceBadgeFor(space({ held: true, hasRefusedEdits: true }))).toEqual({
      kind: "unsaved",
      label: "Unsaved changes",
    });
    expect(spaceBadgeFor(space({ locked: true, held: true, hasRefusedEdits: true }))).toEqual({
      kind: "locked",
      label: "Locked",
    });
  });

  it("shows the Read-only tag only for a plain Reader with no louder banner or lock", () => {
    expect(showsReadOnlyTag(space({ role: "editor" }))).toBe(false);
    expect(showsReadOnlyTag(space({ role: "reader" }))).toBe(true);
    expect(showsReadOnlyTag(space({ role: "reader", locked: true }))).toBe(false);
    expect(showsReadOnlyTag(space({ role: "reader", held: true }))).toBe(false);
    expect(showsReadOnlyTag(space({ role: "reader", refusal: "read-only", hasRefusedEdits: true }))).toBe(false);
  });
});
