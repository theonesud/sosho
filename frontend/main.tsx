import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/source-serif-4";
import "@ui-sdk/core/web.css";
import "./shell/styles/tokens.css";
import "./shell/styles/base.css";
import "./shell/styles/controls.css";
import "./shell/styles/overlays.css";
import "./shell/styles/app.css";
import "./shell/styles/shell.css";
import "./shell/styles/canvas.css";
import "./shell/styles/cards.css";
import "./shell/styles/zones.css";
import "./shell/styles/motion.css";
import "./shell/styles/shell-motion.css";
import "./shell/styles/rail.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Root element #root is missing");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
