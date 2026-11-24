/**
 * Where the unpacked packaged app is, for tests/packaged/ (launch.ts starts it when given its path).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

/** The unpacked packaged app's executable for this platform (built by `npm run package:dir` or `package`), or undefined. */
export function packagedExecutable(): string | undefined {
  const dist = join(__dirname, "../../dist");
  const candidates =
    process.platform === "linux"
      ? [join(dist, "linux-unpacked", "jukpo")]
      : process.platform === "darwin"
        ? ["mac-arm64", "mac", "mac-universal"].map((d) => join(dist, d, "Jukpo.app", "Contents", "MacOS", "Jukpo"))
        : [join(dist, "win-unpacked", "Jukpo.exe")];
  return candidates.find(existsSync);
}
