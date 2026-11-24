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
