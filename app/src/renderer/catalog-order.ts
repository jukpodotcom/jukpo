// Pure Account-group and per-Account Space ordering helpers (persisted by catalog-order.svelte.ts).

export type SavedCatalogOrder = {
  accounts: string[];
  spaces: Record<string, string[]>;
};

export function moveIdInOrder(
  currentIds: readonly string[],
  fromId: string,
  targetId: string,
  position: "before" | "after",
): string[] {
  if (fromId === targetId) return [...currentIds];
  if (!currentIds.includes(fromId) || !currentIds.includes(targetId)) return [...currentIds];
  const remaining = currentIds.filter((id) => id !== fromId);
  const targetIndex = remaining.indexOf(targetId);
  if (targetIndex === -1) return [...currentIds];
  const insertAt = position === "after" ? targetIndex + 1 : targetIndex;
  remaining.splice(insertAt, 0, fromId);
  return remaining;
}

export function sortByIds<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  savedIds: readonly string[] | undefined,
): T[] {
  if (!savedIds || savedIds.length === 0) return [...items];
  const rank = new Map<string, number>();
  savedIds.forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  return [...items].sort((a, b) => {
    const ra = rank.get(idOf(a));
    const rb = rank.get(idOf(b));
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry): entry is string => typeof entry === "string");

export function parseSavedOrder(raw: string | null): SavedCatalogOrder {
  if (raw === null || raw.trim() === "") return { accounts: [], spaces: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { accounts: [], spaces: {} };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { accounts: [], spaces: {} };
  }

  const rawAccounts: unknown = Reflect.get(parsed, "accounts");
  const rawSpaces: unknown = Reflect.get(parsed, "spaces");
  if (rawAccounts !== undefined || rawSpaces !== undefined) {
    const spaces: Record<string, string[]> = {};
    if (typeof rawSpaces === "object" && rawSpaces !== null && !Array.isArray(rawSpaces)) {
      for (const [accountId, value] of Object.entries(rawSpaces)) {
        if (isStringArray(value)) spaces[accountId] = value;
      }
    }
    return {
      accounts: isStringArray(rawAccounts) ? rawAccounts : [],
      spaces,
    };
  }

  // Accept flat v1 `{ [accountId]: spaceIds }` maps cleanly.
  const spaces: Record<string, string[]> = {};
  for (const [accountId, value] of Object.entries(parsed)) {
    if (isStringArray(value)) spaces[accountId] = value;
  }
  return { accounts: [], spaces };
}
