import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_GUEST_LINKS, GUEST_LINKS_MAX, guestLinksOk, guestLinkUrlOk, guestLinksOf } from "../src/guestLinks.js";
import { DEFAULT_CONFIG, applyConfig, checkAction, configValueOk } from "../src/boardLogic.js";

describe("Infos & Links auf der Gäste-Statusseite", () => {
  it("Vorgabe: Akaflieg, edtf.info, Open Airport – alle gültig", () => {
    assert.deepEqual(DEFAULT_GUEST_LINKS.map((l) => l.url), ["https://www.akaflieg-freiburg.de/", "https://edtf.info/", "https://www.open-airport-freiburg.de/"]);
    assert.ok(guestLinksOk(DEFAULT_GUEST_LINKS));
    assert.deepEqual(DEFAULT_CONFIG.guestLinks, DEFAULT_GUEST_LINKS);
  });
  it("nur https-Links ohne Zugangsdaten", () => {
    assert.ok(guestLinkUrlOk("https://example.org/a?b=1"));
    for (const u of ["http://example.org", "javascript:alert(1)", "data:text/html,x", "https://user:pw@example.org", "https://exa mple.org", "", 5, null, "https://"]) assert.equal(guestLinkUrlOk(u), false, String(u));
  });
  it("Liste wird streng geprüft", () => {
    assert.ok(guestLinksOk([]));
    assert.equal(guestLinksOk([{ title: "", url: "https://a.de" }]), false);
    assert.equal(guestLinksOk([{ title: "A", url: "https://a.de", extra: 1 }]), false);
    assert.equal(guestLinksOk([{ title: "A", url: "https://a.de", text: 3 }]), false);
    assert.equal(guestLinksOk([{ title: "A".repeat(61), url: "https://a.de" }]), false);
    assert.equal(guestLinksOk(Array.from({ length: GUEST_LINKS_MAX + 1 }, () => ({ title: "A", url: "https://a.de" }))), false);
    assert.equal(guestLinksOk("x"), false);
  });
  it("setConfig speichert gültige Links, lehnt ungültige ab", () => {
    const links = [{ title: "Verein", text: "", url: "https://verein.de" }];
    assert.deepEqual(applyConfig({ ...DEFAULT_CONFIG }, { type: "setConfig", patch: { guestLinks: links } }).guestLinks, links);
    assert.equal(checkAction({ type: "setConfig", patch: { guestLinks: [{ title: "X", url: "javascript:x" }] } }).ok, false);
    assert.equal(configValueOk("guestLinks", links), true);
  });
  it("guestLinksOf: leere Liste bleibt leer, Kaputtes fällt auf die Vorgabe zurück", () => {
    assert.deepEqual(guestLinksOf({ guestLinks: [] }), []);
    assert.equal(guestLinksOf({ guestLinks: "kaputt" }).length, DEFAULT_GUEST_LINKS.length);
    assert.equal(guestLinksOf({}).length, DEFAULT_GUEST_LINKS.length);
    assert.deepEqual(guestLinksOf({ guestLinks: [{ title: " A ", url: "https://a.de" }] }), [{ title: "A", text: "", url: "https://a.de" }]);
  });
});
