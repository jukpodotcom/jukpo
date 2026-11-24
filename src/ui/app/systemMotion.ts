/**
 * Whether the operating system asks for reduced motion. Only the window can know it, so the
 * appearance's "System" choice is resolved in the window (shell/App.tsx, Appearance), not in the core.
 */
import { useEffect, useState } from "react";

/** Whether the operating system asks for reduced motion, kept up to date. */
export function useSystemReducesMotion(): boolean {
  const [reduces, setReduces] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduces(query.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, []);
  return reduces;
}
