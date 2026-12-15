// Official National Weather Service wind alerts for a spot (api.weather.gov, free, US only, no key).
// Only wind-related alerts are kept: Wind Advisory, High Wind Warning, Gale Warning, Storm Warning,
// Hurricane/Tropical Storm alerts, Small Craft Advisory, Dust Storm and the like.
// Results are cached in this browser for 10 minutes per ~1 km square; spots outside the US and its
// coastal waters are never asked about. When there is an alert, one more cached request finds the
// spot's forecast zone and county, so the banner can open that alert's official page directly.
window.NWS = (() => {
  const API = 'https://api.weather.gov';
  const KEY = 'wt.nws2', TTL = 10 * 60e3, MAX = 200;
  const WIND = /\b(wind|gale|hurricane|tropical storm|dust storm|small craft|storm warning|storm watch)\b/i;
  const NOT_WIND = /\b(wind chill|winter storm|ice storm|snow|freez)/i;
  const RANK = { Warning: 0, Watch: 1, Advisory: 2, Statement: 3 };
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { cache = {}; }
  const pending = new Map();

  // NWS covers the US states, territories and their coastal waters. Rough boxes keep other countries
  // from costing a request; anything inside a box that NWS doesn't cover just comes back empty.
  const AREAS = [
    [23.5, 50, -126, -65],    // lower 48 and coastal waters
    [50, 72.5, -180, -129],   // Alaska
    [50, 56, 165, 180],       // western Aleutians
    [18, 23.5, -161.5, -154], // Hawaii
    [17, 19, -68.5, -64],     // Puerto Rico and the Virgin Islands
    [12.5, 21, 143.5, 146.5], // Guam and the Northern Marianas
    [-15, -10.5, -172, -168], // American Samoa
  ];
  const covered = (lat, lon) => AREAS.some(([s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e);

  const keyOf = (lat, lon) => `${lat.toFixed(2)},${lon.toFixed(2)}`;
  function save() {
    const now = Date.now();
    Object.keys(cache).forEach(k => { if (now - cache[k].t > TTL) delete cache[k]; });
    const keys = Object.keys(cache);
    if (keys.length > MAX) keys.sort((a, b) => cache[a].t - cache[b].t).slice(0, keys.length - MAX).forEach(k => delete cache[k]);
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage full or blocked */ }
  }

  async function getJSON(url) {
    const res = await fetch(url, { headers: { Accept: 'application/geo+json' } });
    if (res.status === 400 || res.status === 404) return null;   // outside NWS coverage
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // The official page for this alert at this spot, e.g. forecast.weather.gov/showsigwx.php?warnzone=NJZ014&…
  async function pageFor(lat, lon, event) {
    const ll = { lat: lat.toFixed(4), lon: lon.toFixed(4) };
    try {
      const p = (await getJSON(`${API}/points/${ll.lat},${ll.lon}`))?.properties;
      const id = u => (u ? u.split('/').pop() : '');
      if (p && p.forecastZone) {
        return 'https://forecast.weather.gov/showsigwx.php?' + new URLSearchParams({
          warnzone: id(p.forecastZone), warncounty: id(p.county) || 'marine', firewxzone: id(p.fireWeatherZone),
          local_place1: '', product1: event, ...ll });
      }
    } catch { /* fall back to the spot's forecast page, which lists its alerts */ }
    return 'https://forecast.weather.gov/MapClick.php?' + new URLSearchParams(ll);
  }

  // NWS text is hard-wrapped at ~70 characters: join the lines of each paragraph back together.
  const tidy = t => (t || '').trim().split(/\n\s*\n/).map(par => par.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).join('\n\n');
  const LABEL = { WHAT: 'What', WHERE: 'Where', WHEN: 'When', IMPACTS: 'Impacts', 'ADDITIONAL DETAILS': 'Additional details' };
  // "* WHAT...South winds 20 to 30 mph…" -> [{ label: 'What', text: 'South winds 20 to 30 mph…' }, …]
  function sectionsOf(desc) {
    const out = [];
    for (const part of (desc || '').split(/\n\s*\*\s+|^\s*\*\s+/)) {
      const m = part.match(/^([A-Z][A-Z /]+?)\.\.\.([\s\S]*)$/);
      if (m) out.push({ label: LABEL[m[1].trim()] || m[1].trim().toLowerCase().replace(/^./, c => c.toUpperCase()), text: tidy(m[2]) });
    }
    // No "* WHAT..." parts (some marine and tropical alerts): keep the whole text as one section.
    if (!out.length && desc) out.push({ label: 'Details', text: tidy(desc) });
    return out;
  }

  async function lookUp(lat, lon) {
    const q = new URLSearchParams({ point: `${lat.toFixed(4)},${lon.toFixed(4)}`, status: 'actual', message_type: 'alert,update' });
    const j = await getJSON(`${API}/alerts/active?${q}`);
    const seen = new Set(), out = [];
    for (const f of j?.features || []) {
      const p = f.properties;
      if (!p || !WIND.test(p.event) || NOT_WIND.test(p.event) || seen.has(p.event)) continue;
      seen.add(p.event);
      const kind = Object.keys(RANK).find(k => p.event.includes(k)) || 'Statement';
      out.push({ event: p.event, kind: kind.toLowerCase(), rank: RANK[kind], ends: p.ends || p.expires || null,
        sections: sectionsOf(p.description), instruction: tidy(p.instruction), sender: p.senderName || '', sent: p.sent || null });
    }
    out.sort((a, b) => a.rank - b.rank);
    if (out.length) {
      const url = await pageFor(lat, lon, out[0].event);
      // The page is per zone; other alerts get the same page with their own product highlighted.
      out.forEach(a => { a.url = url.includes('showsigwx') ? url.replace(/product1=[^&]*/, 'product1=' + encodeURIComponent(a.event).replace(/%20/g, '+')) : url; });
    }
    return out;
  }

  /** Active wind alerts for the spot, most serious first: [{ event, kind, ends, url }]. Never rejects. */
  function windAlerts(lat, lon, opts) {
    if (!covered(lat, lon)) return Promise.resolve([]);
    const key = keyOf(lat, lon), hit = cache[key];
    if (hit && Date.now() - hit.t < TTL && !opts?.fresh) {
      // Drop alerts that have ended since they were cached.
      return Promise.resolve(hit.a.filter(a => !a.ends || Date.parse(a.ends) > Date.now()));
    }
    if (pending.has(key)) return pending.get(key);
    const p = lookUp(lat, lon)
      .then(a => { cache[key] = { t: Date.now(), a }; save(); return a; })
      .catch(() => [])   // NWS unreachable: show nothing, try again next time
      .finally(() => pending.delete(key));
    pending.set(key, p);
    return p;
  }

  return { windAlerts };
})();
