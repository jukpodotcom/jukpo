/**
 * The names of the bridge's channels, shared by the main process (which
 * answers them) and the preload (which asks). One list, so the two ends
 * cannot drift apart on a name.
 */
export const CHANNELS = {
  readText: "files:readText",
  writeText: "files:writeText",
  list: "files:list",
  remove: "files:remove",
  exists: "files:exists",
} as const;
