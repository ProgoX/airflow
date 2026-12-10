import React, { Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";

/* /status ist die öffentliche Gäste-Statusseite, alles andere das Board.
   Beide als eigene Chunks: Gäste laden das Board nie mit. */
const pfad = location.pathname.replace(/\/+$/, "");
const Seite = pfad === "/status"
  ? lazy(() => import("./GuestStatus.jsx"))
  : pfad === "/pilot"
    ? lazy(() => import("./PilotForm.jsx")) // Pilot-Link: Flieger eintragen
    : lazy(() => import("./RundflugBoard.jsx"));

createRoot(document.getElementById("root")).render(
  <Suspense fallback={null}><Seite /></Suspense>
);
