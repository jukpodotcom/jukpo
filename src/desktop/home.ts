/** Where the home folder is: JUKPO_HOME if set and non-empty, else the platform's per-user data folder. */
export function homeFolder(env: NodeJS.ProcessEnv, userData: string): string {
  const fromEnv = env["JUKPO_HOME"];
  return fromEnv ? fromEnv : userData;
}
