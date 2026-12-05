import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StudioShell } from "./components/studio-shell";
import "./index.css";
import "./studio.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StudioShell />
  </StrictMode>,
);
