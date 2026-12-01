import type { ResolvedPlace } from "@/lib/chat/places";

/**
 * Place lookup on Photon (komoot's OSM geocoder). Used by the form's picker
 * and by the chat when it needs coordinates to reason about a plan (how far
 * is the focus area from the start?) before anything is routed.
 *
 * **Worldwide, biased rather than fenced.** This was Baltics-only — a bbox
 * plus a `{LV,LT,EE}` allowlist — which is why "Innsbruck" and "Warszawa"
 * returned nothing at all. The fence cannot simply go, though: Latvian case
 * forms depend on it. Measured without any bbox, "Cēsīm" returns Ćesim in
 * Bosnia and "Tukumu" returns Tukumunga in Papua New Guinea. So results are
 * *ranked* by distance from where the rider is instead, and the caller passes
 * that home point.
 */
const PHOTON = "https://photon.komoot.io/api/";
const PHOTON_REVERSE = "https://photon.komoot.io/reverse";
/** Where a rider is assumed to be until the app knows better. */
export const DEFAULT_HOME = { lat: 56.9496, lon: 24.1052 };
/**
 * A hit this far from home is almost certainly the geocoder reaching for a
 * same-spelled place on another continent, not what was typed. Generous
 * enough to plan a ride across Europe from the Baltics.
 */
const FAR_KM = 2500;
/** How long a real answer with places in it is kept. */
export const CACHE_TTL_MS = 10 * 60 * 1000;
/**
 * How long a real answer with NO places is kept (2026-09-28). Short: "nothing
 * found" is sometimes Photon's index being partial or a moment of trouble
 * that still answered 200, and a rider re-typing a real town must not be told
 * "nothing" for ten minutes.
 */
export const EMPTY_TTL_MS = 60 * 1000;
/**
 * Photon's time limit. The background paths (the chat, geocoding a typed
 * plan, the pre-search checks) keep 6 s: they have budgets of their own. The
 * form's search — a rider waiting on a list — gets 9 s and one retry, because
 * Photon was measured answering in 7–10 s on 2026-09-28, and at 6 s every
 * search then failed.
 */
export const SEARCH_TIMEOUT_MS = 6_000;
export const USER_SEARCH_TIMEOUT_MS = 9_000;

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string; osm_key?: string; osm_value?: string; countrycode?: string;
    state?: string; county?: string; city?: string; district?: string;
    street?: string; housenumber?: string;
  };
};

/** Bigger places first when the names tie. */
const RANK: Record<string, number> = { city: 5, town: 4, village: 3, hamlet: 2, isolated_dwelling: 1 };

/**
 * What a rider may pick, in the order the list shows it.
 *
 * Settlements-only was the 2026-09-11 fix for "Valmiera" resolving to a
 * company office in Rīga. But a rider planning a ride also wants a specific
 * address, a fuel stop before the forest, or a landmark to ride past, so the
 * rule is now ordering rather than exclusion: a settlement always outranks a
 * railway platform of the same name. Only things a motorcycle can reach are
 * offered — an information board or a bus platform never is.
 */
const KIND_GROUP: Record<string, number> = {
  // 0 — settlements
  "place:city": 0, "place:town": 0, "place:village": 0, "place:hamlet": 0,
  "place:suburb": 0, "place:isolated_dwelling": 0, "place:municipality": 0, "place:locality": 0,
  // 1 — a street or house number the rider typed
  "highway:residential": 1, "highway:unclassified": 1, "highway:tertiary": 1, "highway:secondary": 1,
  "highway:primary": 1, "highway:trunk": 1, "highway:living_street": 1, "highway:track": 1,
  // 2 — places a rider stops at
  "amenity:fuel": 2, "amenity:charging_station": 2, "amenity:restaurant": 2, "amenity:cafe": 2,
  "amenity:parking": 2, "tourism:hotel": 2, "tourism:guest_house": 2, "tourism:camp_site": 2,
  // 3 — landmarks worth riding past
  "tourism:attraction": 3, "tourism:viewpoint": 3, "tourism:museum": 3,
  "historic:castle": 3, "historic:ruins": 3, "historic:manor": 3, "historic:monument": 3,
  "natural:peak": 3, "natural:beach": 3, "natural:water": 3, "waterway:waterfall": 3,
  "leisure:nature_reserve": 3, "boundary:national_park": 3, "boundary:protected_area": 3,
  "historic:archaeological_site": 3, "historic:fort": 3, "historic:church": 3,
  "historic:memorial": 3, "tourism:artwork": 3, "amenity:place_of_worship": 3,
  "natural:cave_entrance": 3, "natural:cliff": 3, "natural:spring": 3, "leisure:park": 3,
};

/**
 * The machine name of each kind, for the client to translate.
 *
 * These are *enum values*, never display text: the label a rider reads is
 * looked up per language in `lib/i18n/messages.ts` (`kind*` keys). This used
 * to hold Latvian words, which the API then baked into `label` too — so an
 * English or Lithuanian UI still read "adrese", and a Latvian word stored
 * with a recent place came back in whatever language the rider switched to.
 * A server that has no locale must not produce prose.
 */
const KIND_OF_TAG: Record<string, PlaceKind> = {
  "amenity:fuel": "fuel", "amenity:charging_station": "charging", "amenity:restaurant": "restaurant",
  "amenity:cafe": "cafe", "amenity:parking": "parking", "tourism:hotel": "hotel",
  "tourism:guest_house": "hotel", "tourism:camp_site": "campsite", "tourism:attraction": "attraction",
  "tourism:viewpoint": "viewpoint", "tourism:museum": "museum", "historic:castle": "castle",
  "historic:ruins": "ruins", "historic:manor": "manor", "historic:monument": "monument",
  "natural:peak": "peak", "natural:beach": "beach", "natural:water": "water",
  "waterway:waterfall": "waterfall", "leisure:nature_reserve": "natureReserve",
  "boundary:national_park": "nationalPark", "boundary:protected_area": "protectedArea",
  "historic:archaeological_site": "hillfort", "historic:fort": "fort", "historic:church": "church",
  "historic:memorial": "memorial", "tourism:artwork": "artwork", "amenity:place_of_worship": "church",
  "natural:cave_entrance": "cave", "natural:cliff": "cliff", "natural:spring": "spring",
  "leisure:park": "park",
};

/**
 * Every kind a suggestion can carry. `settlement` is the blank one — a city
 * or a village needs no word beside its name, because the name is the thing.
 */
export type PlaceKind =
  | "settlement" | "address" | "place"
  | "fuel" | "charging" | "restaurant" | "cafe" | "parking" | "hotel" | "campsite"
  | "attraction" | "viewpoint" | "museum" | "castle" | "ruins" | "manor" | "monument"
  | "peak" | "beach" | "water" | "waterfall" | "natureReserve" | "nationalPark"
  | "protectedArea" | "hillfort" | "fort" | "church" | "memorial" | "artwork"
  | "cave" | "cliff" | "spring" | "park";

/** Never offered: you cannot ride to a bench, a board or a bus platform. */
const EXCLUDED_KEYS = new Set(["information", "railway", "public_transport", "barrier", "entrance", "man_made", "power", "advertising", "office", "shop", "healthcare"]);

function kindOf(p: PhotonFeature["properties"]): { group: number; kind: PlaceKind } | null {
  const key = p.osm_key ?? "", value = p.osm_value ?? "";
  if (EXCLUDED_KEYS.has(key)) return null;
  const group = KIND_GROUP[`${key}:${value}`];
  // A house number is an address whatever the building happens to be tagged as.
  if (group === undefined && p.housenumber) return { group: 1, kind: "address" };
  // A named house with no number is how Latvian farmsteads are addressed —
  // "Veclodēni, Baldones pagasts" (rider, 2026-10-06: they were missing).
  // OSM tags them building=* or place=house; the name is the address.
  if (group === undefined && p.name && (key === "building" || (key === "place" && value === "house"))) return { group: 1, kind: "address" };
  if (group === undefined) return null;
  return {
    group,
    kind: group === 0 ? "settlement" : group === 1 ? "address" : KIND_OF_TAG[`${key}:${value}`] ?? "place",
  };
}

export type PlaceSuggestion = ResolvedPlace & {
  /**
   * What sort of place this is, as a machine value the client translates
   * (`kind*` in `lib/i18n/messages.ts`). Never a word a rider reads: this
   * server has no locale, and the Latvian it used to return showed up
   * verbatim in the English and Lithuanian lists.
   */
  kind: PlaceKind;
};

/**
 * Case-blind form of a name, to spot the exact match. Diacritics are kept on
 * purpose: folded, "Cēsīm" exactly matched Ćesim in Bosnia.
 */
const fold = (s: string) => s.normalize("NFC").toLowerCase().trim();

/** Great-circle km; only used to rank and to cut off other continents. */
function distanceKm(home: { lat: number; lon: number }, [lon, lat]: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat - home.lat), dLon = toRad(lon - home.lon);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(home.lat)) * Math.cos(toRad(lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Keep a search hit? Anything with a name within `FAR_KM` of the bias point,
 * and beyond it only a place whose name IS what was typed.
 *
 * The cut-off exists for the far-flung namesakes a Latvian case form drags in
 * — "Cēsīm" → CESIM in Cuba, "Tukumu" → Tukumunga in Papua New Guinea — none
 * of which is spelled the way the rider typed it. But it also hid every real
 * place more than 2500 km from the rider: planning Lanzarote from Latvia,
 * "Arrecife" and "Playa Blanca" found nothing and "Teguise" offered Telise in
 * Estonia (measured 2026-12-01; Lanzarote is ~4300 km from Rīga). An exact
 * name is a deliberate answer, so it is kept however far away; ranking still
 * puts it after anything near with the same standing.
 */
/**
 * Beyond this an exact name is ranked as "far away": prominence and a
 * size-and-distance weighing instead of size first. 1000 km keeps every
 * Baltic and Polish search, and a Munich-biased "Neustadt", on the old order.
 */
const NEAR_EXACT_KM = 1000;
const farExact = (x: { distanceKm: number }) => (x.distanceKm > NEAR_EXACT_KM ? 1 : 0);
/** Ranking among far exact names: settlement size, less one step per 1000 km. */
const farScore = (x: { rank: number; distanceKm: number }) => x.rank - x.distanceKm / 1000;

export function withinReach(home: { lat: number; lon: number }, f: { geometry: { coordinates: [number, number] }; properties: { name?: string; street?: string } }, query: string): boolean {
  if (distanceKm(home, f.geometry.coordinates) <= FAR_KM) return true;
  const name = f.properties.name ?? "";
  return !!name && fold(name) === fold(query);
}

/**
 * Answers kept per query and bias point. **Only real answers go in** (bug
 * found 2026-09-28: a Photon timeout used to be cached as an empty list and
 * served for ten minutes — "nothing found" for Sigulda until the server
 * restarted). A timeout, an error or an aborted request is never cached; a
 * real empty answer only for `EMPTY_TTL_MS`.
 */
const cache = new Map<string, { at: number; places: PlaceSuggestion[] }>();

/** Tests only: forget every cached answer. */
export function clearPlaceCache(): void { cache.clear(); }

/**
 * `ok`: Photon answered (the places may be none). `timeout`: it did not
 * answer in time, even after the retry. `error`: it answered with an error,
 * or could not be reached. Only `ok` says anything about the place.
 */
export type PlaceSearchStatus = "ok" | "timeout" | "error";

export type PlaceSearchOptions = {
  timeoutMs?: number;
  /** Tries after a timeout (not after an error, which a retry rarely cures). */
  retries?: number;
  /** For tests: the network, and the clock. */
  fetcher?: typeof fetch;
  now?: () => number;
};

const isTimeout = (err: unknown) => err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");

async function photonFeatures(url: URL, opts: PlaceSearchOptions): Promise<{ status: PlaceSearchStatus; features: PhotonFeature[] }> {
  const fetcher = opts.fetcher ?? fetch;
  const tries = 1 + Math.max(0, opts.retries ?? 0);
  let status: PlaceSearchStatus = "error";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetcher(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? SEARCH_TIMEOUT_MS), headers: { "User-Agent": "Mopik/0.1 (adventure motorcycle route planner)" } });
      if (!res.ok) { console.warn("place search failed:", res.status); return { status: "error", features: [] }; }
      return { status: "ok", features: ((await res.json()) as { features?: PhotonFeature[] }).features ?? [] };
    } catch (err) {
      console.warn("place search failed:", err);
      status = isTimeout(err) ? "timeout" : "error";
      if (status !== "timeout") break;
    }
  }
  return { status, features: [] };
}

/** The picker's list — `searchPlacesDetailed` without the status, for the background callers. */
export async function searchPlaces(q: string, home = DEFAULT_HOME, opts: PlaceSearchOptions = {}): Promise<PlaceSuggestion[]> {
  return (await searchPlacesDetailed(q, home, opts)).places;
}

/**
 * Places for what was typed, and whether Photon actually answered — so the
 * form can say „Vietu meklēšana šobrīd atbild lēni – mēģini vēlreiz” instead
 * of an empty list that reads as "no such place".
 */
export async function searchPlacesDetailed(q: string, home = DEFAULT_HOME, opts: PlaceSearchOptions = {}): Promise<{ places: PlaceSuggestion[]; status: PlaceSearchStatus }> {
  const now = opts.now ?? Date.now;
  const query = q.trim();
  if (query.length < 2) return { places: [], status: "ok" };
  const key = `${query.toLowerCase()}|${home.lat.toFixed(1)},${home.lon.toFixed(1)}`;
  const hit = cache.get(key);
  if (hit && now() - hit.at < (hit.places.length ? CACHE_TTL_MS : EMPTY_TTL_MS)) return { places: hit.places, status: "ok" };

  const url = new URL(PHOTON);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "30");
  // Bias, not a fence: Photon sorts by distance from this point but still
  // returns Innsbruck when Innsbruck is what was typed.
  url.searchParams.set("lat", String(home.lat));
  url.searchParams.set("lon", String(home.lon));
  // No osm_tag filter any more: addresses, fuel stops and landmarks are
  // wanted too. KIND_GROUP below decides what is rideable and in what order,
  // so a settlement still outranks a railway platform of the same name.

  const answer = await photonFeatures(url, opts);
  if (answer.status !== "ok") return { places: [], status: answer.status };
  let features = answer.features;

  // Exact names nobody near the bias point carries — a rider in Latvia
  // planning the Canaries types "Corralejo" and every hit within 1000 km is
  // missing, while eight hamlets and localities in mainland Spain sit nearer
  // than Fuerteventura's town (OSM tags it a suburb of La Oliva, so by rank it
  // lost to them too, even searched from the island itself). In that case ask
  // Photon once more without a bias point: unbiased, it orders by its own
  // importance, and its top exact names are the places people mean. Only
  // then, so an ordinary Latvian search still costs one request.
  // Position in Photon's unbiased order, for its top exact names only.
  const prominent = new Map<string, number>();
  // "Near" counts any name that starts with what was typed, not only an exact
  // one: the picker searches as the rider types, and "Sigul" must not cost a
  // second request because Sigulda is not spelled "Sigul" yet.
  const nearExact = features.some((f) => {
    const name = f.properties.name ?? "";
    return name && fold(name).startsWith(fold(query)) && distanceKm(home, f.geometry.coordinates) <= NEAR_EXACT_KM;
  });
  // An empty biased answer stays empty unbiased (the bias only reorders).
  if (!nearExact && features.length) {
    const wide = new URL(PHOTON);
    wide.searchParams.set("q", query);
    wide.searchParams.set("limit", "10");
    const unbiased = await photonFeatures(wide, opts);
    if (unbiased.status === "ok") {
      unbiased.features
        .filter((f) => fold(f.properties.name ?? "") === fold(query))
        .slice(0, 3)
        .forEach((f, i) => prominent.set(`${f.geometry.coordinates[1].toFixed(3)},${f.geometry.coordinates[0].toFixed(3)}`, i));
      features = [...features, ...unbiased.features];
    }
  }

  const seen = new Set<string>();
  const places: PlaceSuggestion[] = features
    .filter((f) => (f.properties.name || f.properties.street) && withinReach(home, f, query))
    .flatMap((f) => {
      const kind = kindOf(f.properties);
      if (!kind) return [];
      const q = f.properties;
      // An address carries no name of its own: "Brīvības iela 105, Rīga".
      const street = [q.street ?? q.name, q.housenumber].filter(Boolean).join(" ");
      // A farmstead's name is its address; its `street` is only the nearest road.
      const namedHouse = kind.group === 1 && !q.housenumber && !!q.name;
      const name = kind.group === 1 && street && !namedHouse ? street : q.name ?? street;
      if (!name) return [];
      // A named POI needs its street: Rīga has a dozen Circle K, and
      // "Circle K · Rīga" is the same line for every one of them. The address
      // is what tells them apart, so it goes between the name and the town.
      // Addresses already carry theirs in `name`.
      //
      // The kind itself is deliberately *not* in this label any more. It used
      // to be, as a Latvian word, which is how "adrese" reached the English
      // and Lithuanian lists — and how it got stored, in Latvian, with every
      // recent place. The client renders the kind beside the label instead,
      // translated.
      const at = (kind.group > 1 || namedHouse) && street && street !== name ? street : "";
      const where = q.city ?? q.district ?? q.county ?? q.state ?? "";
      const suffix = [at, where && where !== name ? where : ""].filter(Boolean).join(" · ");
      return [{
        name, label: suffix ? `${name} · ${suffix}` : name,
        lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
        kind: kind.kind,
        group: kind.group, rank: RANK[q.osm_value ?? ""] ?? 0, distanceKm: distanceKm(home, f.geometry.coordinates),
        exact: fold(name) === fold(query) ? 0 : 1,
        prominent: prominent.get(`${f.geometry.coordinates[1].toFixed(3)},${f.geometry.coordinates[0].toFixed(3)}`) ?? 99,
      }];
    })
    // Settlements first, then addresses, stops and landmarks; Latvia before
    // its neighbours; bigger places before smaller ones of the same name.
    // Kind, then importance, then nearness. Sorting on distance before rank
    // was measured putting "Siguldas novads" above Sigulda and a hamlet called
    // Warszawa above the capital: the nearest thing with the right name is
    // rarely the one meant. Distance only separates equals — which is exactly
    // what "LV first" used to do, without assuming the rider is in Latvia.
    //
    // The exact name goes before all of that (2026-10-06): typing "Veclodēni"
    // returned eight fuzzy hamlets — Veclodiņi, Vecaudēni… — and the
    // farmstead actually called Veclodēni fell off the end of the list.
    //
    // Exact names more than `NEAR_EXACT_KM` away (2026-12-01, the Canary
    // Islands from Latvia) come after the near ones, and among themselves
    // Photon's own prominence leads, then size and distance weighed together
    // — one rank step per 1000 km. Rank alone put Lanzarote's Playa Blanca
    // (a suburb) behind eight villages in the Americas; distance alone put
    // two hamlets called Arrecife in mainland Spain before the island's
    // capital; neither found Fuerteventura's Corralejo at all.
    .sort((a, b) => a.exact - b.exact || a.group - b.group
      || (a.exact === 0 ? farExact(a) - farExact(b) : 0)
      || (a.exact === 0 && farExact(a)
        ? a.prominent - b.prominent || farScore(b) - farScore(a)
        : b.rank - a.rank || a.distanceKm - b.distanceKm))
    .filter((x) => {
      const k = `${x.label}|${x.lat.toFixed(4)}|${x.lon.toFixed(4)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 8)
    .map(({ name, label, lat, lon, kind }) => ({ name, label, lat, lon, kind }));

  cache.set(key, { at: now(), places });
  return { places, status: "ok" };
}

/** The most likely place for a typed name, or null when Photon has nothing. */
export async function lookupPlace(name: string, home = DEFAULT_HOME): Promise<PlaceSuggestion | null> {
  return (await searchPlaces(name, home))[0] ?? null;
}

// The pre-routing arithmetic lives in `feasibility.ts` (pure, shared with the
// client); re-exported here for the callers that reason about places.
export { estimateTransit } from "./feasibility";


/**
 * Coordinates → the place they are in, for "Mana atrašanās vieta" in the form.
 *
 * The browser gives a point; a rider needs a name they recognise before
 * spending a generation on it. Photon's reverse endpoint answers with the same
 * feature shape as the search, so the label is built the same way — a rider
 * sees "Ķekava" or "Brīvības iela 105 · Rīga", not a pair of numbers.
 * Returns null rather than throwing: the caller falls back to typing.
 */
export async function reverseGeocode(lat: number, lon: number): Promise<PlaceSuggestion | null> {
  const url = new URL(PHOTON_REVERSE);
  url.searchParams.set("lat", String(lat));
  url.searchParams.set("lon", String(lon));
  url.searchParams.set("limit", "1");
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { "User-Agent": "Mopik/0.1 (adventure motorcycle route planner)" } });
    if (!res.ok) return null;
    const features = ((await res.json()) as { features?: PhotonFeature[] }).features ?? [];
    const f = features[0];
    if (!f) return null;
    const q = f.properties;
    const street = [q.street ?? q.name, q.housenumber].filter(Boolean).join(" ");
    // A point in a field has no name of its own; the town it sits in is the
    // useful answer, so fall back through the administrative levels.
    const name = q.name ?? street ?? q.city ?? q.district ?? q.county ?? q.state ?? "";
    if (!name) return null;
    const where = q.city ?? q.district ?? q.county ?? q.state ?? "";
    return {
      name,
      label: where && where !== name ? `${name} · ${where}` : name,
      // The browser's point, not Photon's — the rider is standing here, and
      // the match is only there to give the place a name.
      lat, lon,
      // The rider is standing here; naming the spot is the whole job, and a
      // kind word beside their own location would say nothing.
      kind: "settlement" as const,
    };
  } catch (err) {
    console.warn("reverse geocode failed:", err);
    return null;
  }
}
