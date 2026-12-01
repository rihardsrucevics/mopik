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

import { clearPlaceCache, searchPlacesDetailed } from "../lib/chat/photon";

test("far exact names are ordered by distance: Lanzarote's Playa Blanca before eight villages in the Americas", async () => {
  clearPlaceCache();
  const f = (lon: number, lat: number, value: string, city: string) => ({ geometry: { coordinates: [lon, lat] }, properties: { name: "Playa Blanca", osm_key: "place", osm_value: value, city } });
  const features = [
    f(-76.01, 21.08, "village", "Rafael Freyre"), f(-114.87, 31.08, "village", "San Felipe"), f(-64.33, 10.39, "village", "Ayacucho"),
    f(-74.24, 11.22, "village", "Santa Marta"), f(-75.76, 9.41, "village", "Bolívar"), f(-78.45, 8.41, "village", "Gonzalo Vásquez"),
    f(-84.92, 9.92, "village", "Paquera"), f(-77.84, 2.68, "village", "Guapi"), f(-13.83, 28.86, "suburb", "Yaiza"),
  ];
  const fetcher = (async () => new Response(JSON.stringify({ features }), { status: 200 })) as typeof fetch;
  const { places } = await searchPlacesDetailed("Playa Blanca", riga, { fetcher });
  assert.ok(places.length, "nothing came back");
  assert.equal(places[0].lat, 28.86, `led with ${places[0].label}`);
});

test("weighed, not by distance alone: Lanzarote's Arrecife (a town) before two hamlets in mainland Spain", async () => {
  clearPlaceCache();
  const f = (lon: number, lat: number, value: string, city: string) => ({ geometry: { coordinates: [lon, lat] }, properties: { name: "Arrecife", osm_key: "place", osm_value: value, city } });
  const features = [f(-2.41, 38.49, "hamlet", "Riópar"), f(-5.25, 38.43, "hamlet", "Hinojosa del Duque"), f(-13.55, 28.96, "town", "Arrecife"), f(-71.82, 18.1, "town", "Anse-à-Pitres")];
  const fetcher = (async () => new Response(JSON.stringify({ features }), { status: 200 })) as typeof fetch;
  const { places } = await searchPlacesDetailed("Arrecife", riga, { fetcher });
  assert.equal(places[0].lat, 28.96, `led with ${places[0].label}`);
});
