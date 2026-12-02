/**
 * The renderer's entry: the window (shell/App.tsx) drawn into the page with the one theme file. The UI decides nothing
 * the core decides, and reaches the platform only through app/core.ts.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./shell/App";
import "./theme.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element for the window to draw into.");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
