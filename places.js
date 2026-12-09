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

  return { search };
})();
