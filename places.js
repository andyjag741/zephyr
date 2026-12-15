// City search shared by the map and compass pages (Open-Meteo geocoding, no key needed).
// "Newark, New Jersey", "Newark, NJ", "Paris, France" or "Springfield, IL, US": the part before the
// first comma is searched as the place name, and the rest must match the place's state/region,
// county or country (names, codes and US state abbreviations all work).
window.Places = (() => {
  const API = 'https://geocoding-api.open-meteo.com/v1/search';
  const MAX_SHOWN = 8;
  const cache = new Map();

  const US_STATES = {
    AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
    DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
    IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
    MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
    NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
    NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
    RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
    VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
    PR: 'Puerto Rico',
  };
  // Other everyday ways of writing a country -> its two-letter code.
  const COUNTRY_ALIASES = {
    usa: 'US', 'u s a': 'US', 'u s': 'US', 'united states of america': 'US', america: 'US',
    uk: 'GB', 'u k': 'GB', britain: 'GB', 'great britain': 'GB', 'united kingdom': 'GB',
    uae: 'AE', holland: 'NL', 'south korea': 'KR', korea: 'KR', 'czech republic': 'CZ',
  };

  // Lower case, no accents or punctuation, single spaces: "Île-de-France" -> "ile de france".
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();

  // Does one qualifier ("NJ", "new jersey", "france", "us") describe this result?
  function matches(r, qual) {
    const q = norm(qual);
    if (!q) return true;
    const code = (r.country_code || '').toUpperCase();
    const up = q.toUpperCase();
    if (q.length === 2 && up === code) return true;                                   // "US", "FR"
    if (COUNTRY_ALIASES[q] && COUNTRY_ALIASES[q] === code) return true;               // "USA", "UK"
    if (q.length === 2 && code === 'US' && US_STATES[up] && norm(US_STATES[up]) === norm(r.admin1)) return true;   // "NJ"
    return [r.admin1, r.admin2, r.admin3, r.country].some(f => {
      const v = norm(f);
      if (!v) return false;
      return v === q || (q.length >= 3 && v.startsWith(q));   // "Ile-de-France" ~ "Île-de-France Region", or a partly typed name
    });
  }

  // e.g. "Newark, New Jersey, US"; if two results would read the same, the county is added.
  function addLabels(list) {
    list.forEach(r => { r.label = [r.name, r.admin1, (r.country_code || '').toUpperCase()].filter(Boolean).join(', '); });
    const seen = new Map();
    list.forEach(r => seen.set(r.label, (seen.get(r.label) || 0) + 1));
    list.forEach(r => { if (seen.get(r.label) > 1 && r.admin2) r.label += ` (${r.admin2})`; });
    return list;
  }

  async function query(name, count) {
    const res = await fetch(`${API}?${new URLSearchParams({ name, count, language: 'en', format: 'json' })}`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return (await res.json()).results || [];
  }

  // Towns and cities first (not airports or heliports), the exact name first, then the biggest.
  function rank(list, city) {
    const c = norm(city);
    const towns = list.filter(r => /^PPL/.test(r.feature_code || ''));
    const pool = towns.length ? towns : list;
    return pool
      .map((r, i) => ({ r, i, exact: norm(r.name) === c ? 0 : 1 }))
      .sort((a, b) => a.exact - b.exact || (b.r.population || 0) - (a.r.population || 0) || a.i - b.i)
      .map(x => x.r);
  }

  // Resolves to a list of places (possibly empty); rejects only when the search itself fails.
  async function search(text) {
    const parts = text.split(',').map(s => s.trim()).filter(Boolean);
    const city = parts[0] || '', quals = parts.slice(1);
    const key = norm(text);
    if (cache.has(key)) return cache.get(key);
    let out;
    if (!quals.length) {
      out = rank(await query(city, 10), city);
    } else {
      // Search the name alone (many results), then keep those whose state/country fits.
      out = rank((await query(city, 100)).filter(r => quals.every(q => matches(r, q))), city);
      if (!out.length) {   // e.g. a district name the API only finds with the full text
        out = rank((await query(text, 10)).filter(r => quals.every(q => matches(r, q))), city);
      }
    }
    out = addLabels(out.slice(0, MAX_SHOWN));
    cache.set(key, out);
    return out;
  }

  // ---------- place names for a spot (reverse geocoding) ----------
  // Nominatim (OpenStreetMap) names towns and neighbourhoods: "Jamaica, Queens, NY", "Stroudsburg, PA".
  // It has no names for open water, so then BigDataCloud's free client-side service is asked for the
  // ocean or sea ("Atlantic Ocean"). Names are cached in this browser for 90 days by ~1 km square, and
  // requests go out at most one per 1.1 s (Nominatim's usage policy), so a spot is only looked up once.
  const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse';
  const BDC = 'https://api.bigdatacloud.net/data/reverse-geocode-client';
  const NAME_KEY = 'wt.names', NAME_TTL = 90 * 864e5, NAME_MAX = 400;
  const WATER = /\b(ocean|sea|gulf|bay|strait|channel|sound|lake|bight|passage)\b/i;
  let names = {};
  try { names = JSON.parse(localStorage.getItem(NAME_KEY)) || {}; } catch { names = {}; }
  const pending = new Map();
  let nextSlot = 0;

  const nameKey = (lat, lon) => `${lat.toFixed(2)},${lon.toFixed(2)}`;
  function saveNames() {
    const keys = Object.keys(names);
    if (keys.length > NAME_MAX) keys.sort((a, b) => names[a][1] - names[b][1]).slice(0, keys.length - NAME_MAX).forEach(k => delete names[k]);
    try { localStorage.setItem(NAME_KEY, JSON.stringify(names)); } catch { /* storage full or blocked: keep in memory */ }
  }

  /** A name already known for this spot: a string, '' for "no name here", or undefined if never asked. */
  function cachedName(lat, lon) {
    const hit = names[nameKey(lat, lon)];
    return hit && Date.now() - hit[1] < NAME_TTL ? hit[0] : undefined;
  }

  // "Jamaica, Queens, NY" / "Stroudsburg, PA" / "4th Arrondissement, Paris, France".
  // Returns '' when OSM only knows the state or country here (open water, e.g. a lake).
  function formatAddress(a) {
    const town = a.city || a.town || a.village || a.hamlet || a.municipality;
    const us = a.country_code === 'us';
    // US: neighbourhood + borough/town ("Jamaica, Queens"); elsewhere: district + city ("4th Arrondissement, Paris").
    const local = (us ? [a.quarter, a.suburb, town] : [a.quarter || a.suburb, town])
      .filter((v, i, all) => v && all.indexOf(v) === i).slice(0, 2);
    if (!local.length && a.county) local.push(a.county);
    if (!local.length) return '';
    const iso = a['ISO3166-2-lvl4'] || '';
    return [...local, us && iso.startsWith('US-') ? iso.slice(3) : a.country].filter(Boolean).join(', ');
  }

  async function lookUp(lat, lon) {
    const wait = nextSlot - Date.now();
    nextSlot = Math.max(Date.now(), nextSlot) + 1100;
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    const q = { lat: lat.toFixed(4), lon: lon.toFixed(4), format: 'jsonv2', zoom: 14, 'accept-language': 'en' };
    const res = await fetch(`${NOMINATIM}?${new URLSearchParams(q)}`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const n = j.address ? formatAddress(j.address) : '';
    if (n) return n;
    // Open water: ask for the ocean, sea or lake; else just the state or country.
    const wide = j.address ? [j.address.state, j.address.country].filter(Boolean).join(', ') : '';
    try {
      const r2 = await fetch(`${BDC}?${new URLSearchParams({ latitude: lat.toFixed(4), longitude: lon.toFixed(4), localityLanguage: 'en' })}`);
      if (r2.ok) {
        const b = await r2.json();
        const water = (b.localityInfo?.informative || []).map(x => x.name).find(x => WATER.test(x || ''));
        if (water) return water;
      }
    } catch { /* fall through to the wider name */ }
    return wide;
  }

  /** Resolves to a place name, or '' when there isn't one (or the lookup failed). Never rejects. */
  function reverse(lat, lon) {
    const key = nameKey(lat, lon), known = cachedName(lat, lon);
    if (known !== undefined) return Promise.resolve(known);
    if (pending.has(key)) return pending.get(key);
    const p = lookUp(lat, lon)
      .then(n => { names[key] = [n, Date.now()]; saveNames(); return n; })
      .catch(() => '')   // network trouble: show the fallback now, try again next time
      .finally(() => pending.delete(key));
    pending.set(key, p);
    return p;
  }

  return { search, reverse, cachedName };
})();
