# Simulation

Spielt komplette Rundflugtage im Zeitraffer gegen den echten Reducer
(`src/boardLogic.js`) und die echte W&B- und Slot-Rechnung des Clients
durch und prüft nach **jeder** Aktion, ob der Board-Stand noch stimmt.
Keine neue Abhängigkeit, nur synthetische Gästedaten.

```bash
npm run sim                                  # alle Szenarien, 20 Tage je Szenario
npm run sim -- --scenario chaos --runs 50
npm run sim -- --scenario ausfall --seed 7 --runs 1 --verbose
```

Exit-Code 1 bei harten Verletzungen. Jeder Befund wird auf die kürzeste
Aktionsfolge verkleinert, die ihn noch auslöst, und nach `sim/out/`
geschrieben (inkl. Ausgangsflotte, zum Nachstellen mit `replay()`).

## Szenarien

| Name | Was passiert |
|---|---|
| `normal` | Eventtag, Buchung 10–17 Uhr, gleichmäßiger Andrang |
| `ansturm` | dreifacher Andrang 14:00–15:30, mehr Familien |
| `wetterpause` | alle Flieger 13:15–14:15 gesperrt |
| `ausfall` | D-EICC fällt 12:30 aus, Backlog wird umverteilt |
| `chaos` | normaler Tag plus mehrere Tablets auf altem Stand, doppelte Zustellung, Stornos, Pilotwechsel |

## Geprüft nach jeder Aktion

**Hart** (Datenfehler): Gruppe verloren oder doppelt, Status passt nicht zur
Gruppe, Zähler ≠ Protokoll, Flug ohne Start im Protokoll, Zeiten nicht
aufsteigend, Reducer mutiert seine Eingabe, zweimal angewandt ≠ gleiches
Ergebnis, Absturz.

**Weich** (fachlich fragwürdig, vom Reducer bewusst erlaubt): Gruppe größer
als der Flieger, Gruppe außerhalb W&B ohne manuelle Freigabe.

## Aufbau

| Datei | Inhalt |
|---|---|
| `rng.js` | seedbarer Zufall, deterministische IDs |
| `clientLogic.js` | liest `evaluateWB`, `slotTimes` & Co. aus `RundflugBoard.jsx` |
| `invariants.js` | Prüfungen, Gruppen-Hauptbuch |
| `replay.js` | Aktion anwenden + prüfen, Folgen abspielen und verkleinern |
| `day.js` | Agenten: Dispatch, Groundcrew, Szenario-Ereignisse, Chaos |
| `scenarios.js` | Tagesprofile |
| `run.js` | Kommandozeile und Bilanz |

`test/sim.test.js` läuft mit `npm test` mit: Betriebs-Szenarien ohne harte
Verletzungen, Reproduzierbarkeit, und die gefundenen Befunde als minimale
Folgen (als `todo` markiert, bis sie behoben sind).
