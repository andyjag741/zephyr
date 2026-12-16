// All Open-Meteo forecast requests for the map and compass pages go through here.
// - Forecasts are cached in this browser for 30 minutes (and survive reloads), so panning back,
//   reopening the app or opening the compass page reuses them.
// - When Open-Meteo says a free limit is used up, no further requests are sent until it should reset.
// Open-Meteo counts each location in a request as one call (a bit more past 10 variables).
window.WeatherData = (() => {
  const API = 'https://api.open-meteo.com/v1/forecast';
  const TTL = 30 * 60 * 1000;
  const SPOT_VARS = 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,wind_speed_10m,wind_direction_10m,wind_gusts_10m';
  // Wind, temperature and rain all come in this one request: up to 10 variables count as 1 call per location.
  const GRID_VARS = 'wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,precipitation';
  const GRID_HOURS = 14;      // 13 shown + 1 spare, so a 30-minute-old record still covers the next 12 hours
  const SPOT_HOURS = 25;      // the compass page shows 24 hours ahead
  const MAX_SPOTS = 40, MAX_GRID = 2500, CHUNK = 200;

  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch {} },
    keys(prefix) { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(prefix)) out.push(k); } } catch {} return out; },
  };
  const wrapLon = lon => ((lon + 540) % 360) - 180;
  const hourStart = () => Math.floor(Date.now() / 3600000) * 3600;   // unix seconds

  // ---------- free-tier limit ----------
  // Open-Meteo's free limits: 600 calls a minute, 5,000 an hour, 10,000 a day, counted per IP address.
  function blocked() {
    const b = ls.get('wt.limit');
    return b && b.until > Date.now() ? b : null;
  }
  function resetTime(kind) {
    const d = new Date();
    if (kind === 'minute') return Date.now() + 65 * 1000;
    if (kind === 'day') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 2);
    d.setHours(d.getHours() + 1, 2, 0, 0);       // start of the next hour, plus a little slack
    return d.getTime();
  }
  class LimitError extends Error {
    constructor(b) { super('Open-Meteo limit'); this.limit = b.kind; this.until = b.until; }
  }
  // e.g. "Open-Meteo's free hourly limit is used up for this network. Weather data should be back around 10:02 PM."
  function limitMessage(b = blocked()) {
    if (!b) return '';
    const kind = b.kind || b.limit, until = new Date(b.until);
    const label = { minute: 'per-minute', hour: 'hourly', day: 'daily' }[kind] || 'hourly';
    const time = until.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const when = kind === 'minute' ? 'in about a minute'
      : until.toDateString() === new Date().toDateString() ? `around ${time}` : `tomorrow around ${time}`;
    return `Open-Meteo's free ${label} limit is used up for this network. Weather data should be back ${when}.`;
  }

  async function request(params) {
    const b = blocked();
    if (b) throw new LimitError(b);
    const res = await fetch(`${API}?${params}`);
    if (res.status === 429) {
      let reason = '';
      try { reason = (await res.json()).reason || ''; } catch {}
      const kind = /minut/i.test(reason) ? 'minute' : /dai|day/i.test(reason) ? 'day' : 'hour';
      const nb = { kind, until: resetTime(kind) };
      ls.set('wt.limit', nb);
      throw new LimitError(nb);
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // ---------- one spot: crosshair readout, details card and compass page share this ----------
  const spotKey = (lat, lon) => `wt.p:${lat.toFixed(3)},${wrapLon(lon).toFixed(3)}`;
  const pendingSpots = new Map();
  function pruneSpots() {
    const recs = ls.keys('wt.p:').map(k => [k, ls.get(k)]);
    recs.forEach(([k, r]) => { if (!r || Date.now() - r.at > TTL) ls.del(k); });
    recs.filter(([, r]) => r && Date.now() - r.at <= TTL).sort((a, b) => a[1].at - b[1].at)
      .slice(0, Math.max(0, recs.length - MAX_SPOTS)).forEach(([k]) => ls.del(k));
  }
  function cachedSpot(lat, lon) {
    const r = ls.get(spotKey(lat, lon));
    // older records without rain chance (for "What to wear") are fetched again
    return r && Date.now() - r.at <= TTL && r.hourly && r.hourly.precipitation_probability ? r : null;
  }
  async function spot(lat, lon) {
    const k = spotKey(lat, lon), hit = cachedSpot(lat, lon);
    if (hit) return hit;
    if (pendingSpots.has(k)) return pendingSpots.get(k);
    const p = (async () => {
      const d = await request(new URLSearchParams({
        latitude: lat.toFixed(3), longitude: wrapLon(lon).toFixed(3), current: SPOT_VARS, hourly: SPOT_VARS + ',precipitation_probability',
        forecast_hours: SPOT_HOURS, timezone: 'auto', timeformat: 'unixtime', wind_speed_unit: 'kmh', temperature_unit: 'celsius',
      }));   // 15 variables: Open-Meteo counts this as 1.5 calls
      const rec = { at: Date.now(), lat, lon, timezone: d.timezone, utc_offset_seconds: d.utc_offset_seconds, current: d.current, hourly: d.hourly };
      if (!ls.set(k, rec)) { pruneSpots(); ls.set(k, rec); }
      return rec;
    })().finally(() => pendingSpots.delete(k));
    pendingSpots.set(k, p);
    return p;
  }

  // ---------- wind grid: points on fixed latitude/longitude steps, cached one by one ----------
  // Record: { at, t0, u, v, g, c, p } with one value per hour from t0: wind in km/h, c in °C, p (rain) in mm.
  let grid = ls.get('wt.grid') || {};
  (function pruneGrid() {
    const now = Date.now(), entries = Object.entries(grid).filter(([, r]) => r && now - r.at <= TTL);
    entries.sort((a, b) => b[1].at - a[1].at);
    grid = Object.fromEntries(entries.slice(0, MAX_GRID));
  })();
  pruneSpots();
  let saveTimer = 0;
  function saveGrid() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!ls.set('wt.grid', grid)) {   // storage full: keep the newest half
        const keep = Object.entries(grid).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_GRID / 2);
        grid = Object.fromEntries(keep);
        ls.set('wt.grid', grid);
      }
    }, 500);
  }
  // A cached point is usable if it is fresh and covers the next 12 hours from this hour.
  function gridPoint(key) {
    const r = grid[key];
    if (!r || !r.c || !r.p || Date.now() - r.at > TTL) return null;   // older records without temperature or rain are fetched again
    const off = (hourStart() - r.t0) / 3600;
    return off >= 0 && off + 12 < r.u.length ? r : null;
  }
  const pendingGrid = new Set();
  // points: [{ key, lat, lon }] - fetches the ones not cached, in as few requests as possible.
  async function fetchGrid(points) {
    const need = points.filter(p => !gridPoint(p.key) && !pendingGrid.has(p.key));
    for (let i = 0; i < need.length; i += CHUNK) {
      const part = need.slice(i, i + CHUNK);
      part.forEach(p => pendingGrid.add(p.key));
      try {
        let data = await request(new URLSearchParams({
          latitude: part.map(p => p.lat.toFixed(3)).join(','), longitude: part.map(p => wrapLon(p.lon).toFixed(3)).join(','),
          hourly: GRID_VARS, forecast_hours: GRID_HOURS, timezone: 'GMT', timeformat: 'unixtime', wind_speed_unit: 'kmh',
        }));
        if (!Array.isArray(data)) data = [data];
        const at = Date.now();
        data.forEach((d, j) => {
          const h = d.hourly, u = [], v = [], g = [], c = [], p = [];
          h.time.forEach((_, k) => {
            const te = h.temperature_2m[k];
            c.push(te == null ? null : Math.round(te * 10) / 10);
            const pr = h.precipitation[k];
            p.push(pr == null ? null : Math.round(pr * 10) / 10);
            const sp = h.wind_speed_10m[k], dir = h.wind_direction_10m[k], gu = h.wind_gusts_10m[k];
            if (sp == null || dir == null) { u.push(null); v.push(null); g.push(null); return; }
            const to = (dir + 180) * Math.PI / 180;             // direction the air moves toward
            u.push(Math.round(sp * Math.sin(to) * 10) / 10);   // east component
            v.push(Math.round(sp * Math.cos(to) * 10) / 10);   // north component
            g.push(Math.round((gu == null ? sp : gu) * 10) / 10);
          });
          grid[part[j].key] = { at, t0: h.time[0], u, v, g, c, p };
        });
        saveGrid();
      } finally {
        part.forEach(p => pendingGrid.delete(p.key));
      }
    }
    return need.length;
  }

  return { spot, cachedSpot, fetchGrid, gridPoint, blocked, limitMessage, LimitError, hourStart, TTL };
})();
