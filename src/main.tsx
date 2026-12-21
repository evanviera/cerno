import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// A scrub benchmark build for a real machine (src/selftest/run.ts); empty, and gone, in every other build.
if (__SELFTEST__) void import("./selftest/run.js").then((m) => m.run(__SELFTEST__));
