import test from "node:test";
import assert from "node:assert/strict";
import { withinReach } from "../lib/chat/photon";

const riga = { lat: 56.95, lon: 24.1 };
const hit = (name: string, lon: number, lat: number) => ({ geometry: { coordinates: [lon, lat] as [number, number] }, properties: { name } });

test("a place typed exactly is found however far away (Lanzarote from Rīga)", () => {
  assert.equal(withinReach(riga, hit("Arrecife", -13.55, 28.96), "Arrecife"), true);
  assert.equal(withinReach(riga, hit("Teguise", -13.56, 29.06), "teguise"), true);
  assert.equal(withinReach(riga, hit("Haría", -13.5, 29.15), "Haría"), true);
});

test("far namesakes a case form drags in stay out", () => {
  assert.equal(withinReach(riga, hit("Tukumunga", 145.3, -6.1), "Tukumu"), false);
  assert.equal(withinReach(riga, hit("CESIM", -82.4, 23.1), "Cēsīm"), false);
});

test("anything named within reach is kept, as before", () => {
  assert.equal(withinReach(riga, hit("Telise", 23.45, 59.06), "Teguise"), true);
});
