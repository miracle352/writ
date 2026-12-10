import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/newsreader/standard.css";
import "@fontsource-variable/newsreader/standard-italic.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "./styles.css";
import { lazy, Suspense } from "react";
import App from "./App";

// The app pulls in the transaction builder (about 1.7 MB gzipped), so it only
// loads on /app; the landing page stays small.
const AppShell = lazy(() => import("./app/AppShell"));
const isApp = window.location.pathname.replace(/\/$/, "") === "/app";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isApp ? (
      <Suspense fallback={<p className="app-loading">Loading the app…</p>}>
        <AppShell />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
