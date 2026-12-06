import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { httpsRedirect, cameOverPlainHttp, forwardedProto } from "../server/httpsRedirect.js";

const H = (proto, host = "airflow.example.org") => ({ host, ...(proto == null ? {} : { "x-forwarded-proto": proto }) });

describe("httpsRedirect", () => {
  it("leitet GET über HTTP mit 301 auf https um und behält Pfad und Query", () => {
    assert.deepEqual(httpsRedirect({ method: "GET", headers: H("http"), url: "/status?t=abc" }),
      { status: 301, location: "https://airflow.example.org/status?t=abc" });
  });

  it("nimmt 308 für POST, damit der Login nicht zu GET wird", () => {
    assert.equal(httpsRedirect({ method: "POST", headers: H("http"), url: "/api/login" }).status, 308);
  });

  it("lässt HTTPS-Anfragen durch", () => {
    assert.equal(httpsRedirect({ method: "GET", headers: H("https"), url: "/" }), null);
  });

  it("leitet ohne X-Forwarded-Proto nicht um (kein Loop, LAN-Betrieb)", () => {
    assert.equal(httpsRedirect({ method: "GET", headers: H(null, "192.168.1.10:3001"), url: "/" }), null);
  });

  it("nimmt bei mehreren Proxys den ersten Eintrag", () => {
    assert.equal(forwardedProto({ "x-forwarded-proto": "HTTP, https" }), "http");
    assert.equal(cameOverPlainHttp({ "x-forwarded-proto": "https, http" }), false);
  });

  it("weist kaputte Host-Header ab statt umzuleiten", () => {
    assert.equal(httpsRedirect({ method: "GET", headers: H("http", "evil.org/@x"), url: "/" }), null);
    assert.equal(httpsRedirect({ method: "GET", headers: H("http", ""), url: "/" }), null);
  });

  it("macht aus //fremd.de keinen protokollrelativen Sprung", () => {
    assert.equal(httpsRedirect({ method: "GET", headers: H("http"), url: "//fremd.de/x" }).location, "https://airflow.example.org/");
  });

  it("behält einen Port im Host", () => {
    assert.equal(httpsRedirect({ method: "GET", headers: H("http", "localhost:8080"), url: "/" }).location, "https://localhost:8080/");
  });
});
