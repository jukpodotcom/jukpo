/**
 * The renderer's entry: the window (shell/App.tsx) drawn into the page with the
 * one theme file. The ui/ tree is the screens (screens/, one folder per page),
 * what stays around them (shell/), the wiring they share (app/), and the pieces
 * several screens use (components/, content/, learn/, notes/, splits/, style/);
 * a folder used by one screen sits inside it. The UI decides nothing the core
 * decides, and reaches the platform only through app/core.ts.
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
