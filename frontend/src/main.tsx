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
const PayPage = lazy(() => import("./app/PayPage"));
const path = window.location.pathname.replace(/\/$/, "");
const Page = path === "/app" ? AppShell : path === "/pay" ? PayPage : null;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {Page ? (
      <Suspense fallback={<p className="app-loading">Loading…</p>}>
        <Page />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
