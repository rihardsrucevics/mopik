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

type F = { geometry: { coordinates: [number, number] }; properties: Record<string, string> };
const place = (name: string, lon: number, lat: number, value: string, city: string): F => ({ geometry: { coordinates: [lon, lat] }, properties: { name, osm_key: "place", osm_value: value, city } });
/** A fake Photon: the biased list when the URL has a bias point, Photon's importance order when it has none. */
const photon = (biased: F[], unbiased: F[]) => {
  const urls: string[] = [];
  const fetcher = (async (input: URL | string) => {
    const url = new URL(String(input)); urls.push(url.search);
    return new Response(JSON.stringify({ features: url.searchParams.has("lat") ? biased : unbiased }), { status: 200 });
  }) as typeof fetch;
  return { fetcher, urls };
};

test("Corralejo from Latvia: Fuerteventura's town leads, although OSM calls it a suburb and eight Spanish localities are nearer", async () => {
  clearPlaceCache();
  const fv = place("Corralejo", -13.87, 28.74, "suburb", "La Oliva");
  const mainland = [place("Corralejo", -3.03, 42.94, "locality", "Berberana"), place("Corralejo", -3.37, 41.09, "hamlet", "El Cardoso de la Sierra"), place("Corralejo", -3.89, 42.41, "locality", "Isar")];
  const { fetcher } = photon(mainland, [fv, ...mainland]);
  const { places } = await searchPlacesDetailed("Corralejo", riga, { fetcher });
  assert.equal(places[0].lat, 28.74, `led with ${places[0].label}`);
});

test("from the island itself the near one leads without a second request", async () => {
  clearPlaceCache();
  const fv = place("Corralejo", -13.87, 28.74, "suburb", "La Oliva");
  const { fetcher, urls } = photon([place("Corralejo", -3.37, 41.09, "hamlet", "El Cardoso de la Sierra"), fv], []);
  const { places } = await searchPlacesDetailed("Corralejo", { lat: 28.5, lon: -13.9 }, { fetcher });
  assert.equal(places[0].lat, 28.74, `led with ${places[0].label}`);
  assert.equal(urls.length, 1, "a near exact name needs no unbiased search");
});

test("Arrecife and Playa Blanca from Latvia lead with Lanzarote", async () => {
  clearPlaceCache();
  const arrecife = place("Arrecife", -13.55, 28.96, "town", "Arrecife");
  const hamlets = [place("Arrecife", -2.41, 38.49, "hamlet", "Riópar"), place("Arrecife", -5.25, 38.43, "hamlet", "Hinojosa del Duque")];
  let r = await searchPlacesDetailed("Arrecife", riga, { fetcher: photon(hamlets, [arrecife, ...hamlets]).fetcher });
  assert.equal(r.places[0].lat, 28.96, `Arrecife led with ${r.places[0].label}`);
  // Photon's biased answer from Latvia buries Lanzarote under the Americas;
  // its unbiased answer is what lifts it (measured on the preview, 2026-12-01).
  const pb = place("Playa Blanca", -13.83, 28.86, "suburb", "Yaiza");
  const americas = [place("Playa Blanca", -76.01, 21.08, "village", "Rafael Freyre"), place("Playa Blanca", -114.87, 31.08, "village", "San Felipe"), place("Playa Blanca", -64.33, 10.39, "village", "Ayacucho")];
  r = await searchPlacesDetailed("Playa Blanca", riga, { fetcher: photon([...americas, pb], [pb, ...americas]).fetcher });
  assert.equal(r.places[0].lat, 28.86, `Playa Blanca led with ${r.places[0].label}`);
});

test("a Latvian search costs one request, as before", async () => {
  clearPlaceCache();
  const { fetcher, urls } = photon([place("Sigulda", 24.86, 57.15, "town", "Sigulda")], []);
  const { places } = await searchPlacesDetailed("Sigulda", riga, { fetcher });
  assert.equal(places[0].name, "Sigulda");
  assert.equal(urls.length, 1);
});
