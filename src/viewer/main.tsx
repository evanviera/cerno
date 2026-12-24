import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";

// A review link is /s/<id>, a delivery (files to download) /d/<id>. Each loads only its own page.
const Page = lazy(() => (location.pathname.startsWith("/d/") ? import("./DeliveryApp.js").then((m) => ({ default: m.DeliveryApp })) : import("./ViewerApp.js").then((m) => ({ default: m.ViewerApp }))));

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  </React.StrictMode>
);
