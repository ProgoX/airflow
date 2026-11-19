import React, { Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";

/* /status ist die öffentliche Gäste-Statusseite, alles andere das Board.
   Beide als eigene Chunks: Gäste laden das Board nie mit. */
const istGastseite = location.pathname.replace(/\/+$/, "") === "/status";
const Seite = istGastseite
  ? lazy(() => import("./GuestStatus.jsx"))
  : lazy(() => import("./RundflugBoard.jsx"));

createRoot(document.getElementById("root")).render(
  <Suspense fallback={null}><Seite /></Suspense>
);
