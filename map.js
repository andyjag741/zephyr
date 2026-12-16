{
  const $ = id => document.getElementById(id);
  const Data = window.WeatherData;
  // Where the map opens when your location isn't available.
  const FALLBACK = { name: 'New York', detail: 'New York, United States', lat: 40.7128, lon: -74.006 };

  // ---------- units & helpers (same rules as the compass page) ----------
  const SPEED = {
    mph: { label: 'mph', f: v => v * 0.621371 },
    kmh: { label: 'km/h', f: v => v },
    kn:  { label: 'kn', f: v => v * 0.539957 },
    ms:  { label: 'm/s', f: v => v / 3.6, dp: 1 },
  };
  const TEMP = { f: { label: '°F', f: v => v * 9 / 5 + 32 }, c: { label: '°C', f: v => v } };
  const BF_MAX = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
  const BF_NAME = ['Calm', 'Light air', 'Light breeze', 'Gentle breeze', 'Moderate breeze', 'Fresh breeze',
    'Strong breeze', 'Near gale', 'Gale', 'Strong gale', 'Storm', 'Violent storm', 'Hurricane force'];
  const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  // Speed colour ramp, lower bound in km/h (used for wind and gusts)
  const RAMP = [
    [0, '#5c9ded'], [8, '#2bb3c0'], [16, '#3fbf6f'], [25, '#c8c62a'],
    [35, '#f0a21c'], [50, '#e8542a'], [65, '#c42d6f'], [85, '#8a3fd1'],
  ];
  // Light mode: the same eight colours, darker and more saturated, so thin streaks stand out on the
  // pale land and grey water as well as the originals do on the dark map. Same order as RAMP.
  const RAMP_LIGHT = ['#1565d8', '#008b99', '#13924a', '#968c00', '#dc7400', '#d23810', '#ad1257', '#6f1fc4'];
  const rampColor = b => (darkQuery.matches ? RAMP[b][1] : RAMP_LIGHT[b]);
  // Temperature colours, fixed to real temperatures (°C) so a colour always means the same thing,
  // in °F and °C alike. Colours blend smoothly between these stops; beyond the ends they keep the end colour.
  const f2c = f => (f - 32) * 5 / 9;
  const TEMP_STOPS = [
    [f2c(0), '#4b1585'],    //  0 °F and below: deep purple
    [f2c(20), '#1d3fa6'],   // 20 °F: dark blue
    [f2c(32), '#62b6ee'],   // 32 °F, freezing: light blue
    [f2c(50), '#3cbd68'],   // 50 °F: green
    [f2c(65), '#e9d52b'],   // 65 °F: yellow
    [f2c(80), '#f5891f'],   // 80 °F: orange
    [f2c(95), '#d3271f'],   // 95 °F and up: red
  ];
  const TEMP_MIN = TEMP_STOPS[0][0], TEMP_MAX = TEMP_STOPS[TEMP_STOPS.length - 1][0];
  // Legend labels at the anchors: the same real temperatures in either unit.
  const TEMP_LABELS = { f: [0, 20, 32, 50, 65, 80, 95], c: [-18, -7, 0, 10, 18, 27, 35] };
  // Rain colours, fixed to real amounts (mm in the hour; snow counts as its melted water).
  // Below the first stop it is clear, so dry land shows through; colours blend on a log scale.
  const RAIN_STOPS = [
    [0.1, '#8fd8f2'],   // a trace: pale sky blue
    [0.5, '#3fa9ec'],   // light rain: blue
    [1, '#2b74d8'],     // steady rain: deep blue
    [2.5, '#2fb36a'],   // moderate: green
    [5, '#e6d02a'],     // heavy: yellow
    [10, '#f2861e'],    // very heavy: orange
    [25, '#d3271f'],    // downpour: red
    [50, '#b0249c'],    // extreme: magenta
  ];
  const RAIN_MIN = 0.1, RAIN_MAX = 50;
  const RAIN_LABELS = { in: [0.01, 0.1, 0.5, 1], mm: [0.1, 1, 5, 25] };   // where the legend marks fall
  const LAYERS = ['wind', 'temp', 'rain'];  // gusts is a mode of the wind layer
  const overlayLayer = () => layer === 'temp' || layer === 'rain';   // a colour map, with wind only on request
  const HOUR_MS = 1200;                      // playback speed: one forecast hour per 1.2 s
  const SETTLE_MS = 500;                     // wait this long after panning/zooming stops before fetching
  const MAX_HOUR = 12;

  const store = {
    get(k, d) { try { const v = localStorage.getItem('wt.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('wt.' + k, JSON.stringify(v)); } catch {} },
  };
  let units = Units.current();   // mph/°F in the US, km/h/°C elsewhere, unless you pick (see units.js)
  let layer = store.get('layer', 'wind');
  let gustMode = store.get('gusts', false);           // the Wind layer's "Speed / Gusts" switch, remembered
  if (layer === 'gusts') { layer = 'wind'; gustMode = true; }   // Gusts used to be its own chip
  if (!LAYERS.includes(layer)) layer = 'wind';
  const isGusts = () => layer === 'wind' && gustMode;

  const spd = v => { const u = SPEED[units.speed]; return +u.f(v).toFixed(u.dp || 0); };
  const tmp = v => Math.round(TEMP[units.temp].f(v));
  // Rain in inches where temperatures are in °F, else millimetres.
  const rainIn = () => units.temp === 'f';
  const rainUnit = () => (rainIn() ? 'in/h' : 'mm/h');
  const rainText = mm => {
    if (rainIn()) { const v = mm / 25.4; return v < 0.01 ? '<0.01' : v.toFixed(2); }
    return mm < 10 ? mm.toFixed(1) : String(Math.round(mm));
  };
  const cardinal = deg => POINTS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  const beaufort = kmh => { const i = BF_MAX.findIndex(m => kmh < m); return i === -1 ? 12 : i; };
  const wrapLon = lon => ((lon + 540) % 360) - 180;
  const coordText = (lat, lon) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
  const hourText = unix => new Date(unix * 1000).toLocaleTimeString([], { hour: 'numeric' });
  const dayHourText = unix => new Date(unix * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric' });
  const bearing = (u, v) => (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;   // direction the air moves toward
  const toUV = (speed, dir) => { const to = (dir + 180) * Math.PI / 180; return [speed * Math.sin(to), speed * Math.cos(to)]; };
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let statusTimer = 0;
  function setStatus(msg, opts = {}) {
    const s = $('status');
    clearTimeout(statusTimer);
    s.replaceChildren();
    if (!msg) { s.hidden = true; return; }
    s.append(msg);
    if (opts.retry) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = 'Retry'; b.addEventListener('click', opts.retry);
      s.append(b);
    }
    s.classList.toggle('err', !!opts.err);
    s.hidden = false;
    if (opts.timeout) statusTimer = setTimeout(() => { s.hidden = true; }, opts.timeout);
  }

  // When Open-Meteo's free limit is used up: say when it should be back, keep showing cached data,
  // and try once more at that time (no requests before then).
  let limitTimer = 0;
  function showLimit() {
    const b = Data.blocked();
    if (!b) return;
    setStatus(Data.limitMessage(b), { err: true });
    clearTimeout(limitTimer);
    limitTimer = setTimeout(() => { setStatus(''); loadGrid(); loadPoint(); }, Math.min(b.until - Date.now() + 1500, 2 ** 31 - 1));
  }
  const onFetchError = (err, what) => {
    console.warn(`Could not load ${what}:`, err);   // shown to no one, but keeps code errors findable
    if (err instanceof Data.LimitError) showLimit();
    else setStatus(`Could not load ${what}.`, { err: true, retry: () => { setStatus(''); loadGrid(); loadPoint(); } });
  };

  // ---------- map ----------
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const styleUrl = () => `https://tiles.openfreemap.org/styles/${darkQuery.matches ? 'dark' : 'positron'}`;
  const map = new maplibregl.Map({
    container: 'map', style: styleUrl(), center: [FALLBACK.lon, FALLBACK.lat], zoom: 6,
    minZoom: 1.5, maxZoom: 14, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    attributionControl: false,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Weather: <a href="https://open-meteo.com/">Open-Meteo</a> | Place names: <a href="https://nominatim.org/">Nominatim</a>, <a href="https://www.bigdatacloud.com/">BigDataCloud</a> | Alerts: <a href="https://www.weather.gov/">National Weather Service</a>' }), 'bottom-right');
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  // A full reload (not a diff) so 'style.load' fires and the weather layers are added back to the new style.
  darkQuery.addEventListener('change', () => { map.setStyle(styleUrl(), { diff: false }); renderSpot(); });   // hour bars use the theme's speed colours

  // OpenFreeMap's dark style paints land and sea almost the same black and its labels dim grey.
  // Lift them so coastlines, borders and place names read clearly under the weather.
  const DARK_TUNE = {
    background: ['background-color', '#1c2836'],
    water: ['fill-color', '#08111c'],
    waterway: ['line-color', '#08111c'],
    landcover_wood: ['fill-color', '#21303f'],
    landuse_residential: ['fill-color', '#223142'],
    park: ['fill-color', '#1f3036'],
    'boundary_country_z0-4': ['line-color', '#6a7d92'],
    'boundary_country_z5-': ['line-color', '#6a7d92'],
    boundary_state: ['line-color', '#465a70'],
  };
  function tuneDarkStyle() {
    if (!darkQuery.matches) return;
    Object.entries(DARK_TUNE).forEach(([id, [prop, val]]) => { if (map.getLayer(id)) map.setPaintProperty(id, prop, val); });
    map.getStyle().layers.forEach(l => {
      if (l.type === 'line' && /^(highway|railway|road|aeroway)/.test(l.id)) {
        map.setPaintProperty(l.id, 'line-color', /casing/.test(l.id) ? 'rgba(20,30,42,0.6)' : '#34465a');
        return;
      }
      if (l.type !== 'symbol') return;
      if (l.id.startsWith('place_')) {
        map.setPaintProperty(l.id, 'text-color', l.id.includes('country') || l.id.includes('state') ? '#9fb4c9' : '#dbe6f1');
        map.setPaintProperty(l.id, 'text-halo-color', 'rgba(8,17,28,0.9)');
        map.setPaintProperty(l.id, 'text-halo-width', 1.4);
      } else if (l.id.startsWith('highway_name')) {   // street names at close zoom: quiet grey, not dark-on-black
        map.setPaintProperty(l.id, 'text-color', '#8a9bb0');
        map.setPaintProperty(l.id, 'text-halo-color', 'rgba(8,17,28,0.9)');
        map.setPaintProperty(l.id, 'text-halo-width', 1.2);
      } else if (l.id === 'water_name') {
        map.setPaintProperty(l.id, 'text-color', '#6f8fb0');
        map.setPaintProperty(l.id, 'text-halo-color', 'rgba(8,17,28,0.8)');
      }
    });
  }
  // On the Temp layer, roads, railways and runways get thinner and mostly see-through so the heat map
  // leads. Place labels are left alone. The style's own values are kept and put back when you leave Temp.
  const ROAD_LINE = /^(highway|road|railway|aeroway|tunnel)/;
  const ROAD_WIDTH = 0.5, ROAD_OPACITY = 0.3;
  let roadOrig = new Map();   // layer id -> { w, o } as the style had them
  function scaleWidth(w, k) {
    if (typeof w === 'number') return w * k;
    if (Array.isArray(w) && (w[0] === 'interpolate' || w[0] === 'step')) {
      const first = w[0] === 'interpolate' ? 4 : 2;   // output values sit at every other slot from here
      return w.map((v, i) => (i >= first && (i - first) % 2 === 0 && typeof v === 'number' ? v * k : v));
    }
    if (w && Array.isArray(w.stops)) return { ...w, stops: w.stops.map(([z, v]) => [z, typeof v === 'number' ? v * k : v]) };
    return undefined;   // some other expression: leave its width as it is
  }
  function fadeRoads(on) {
    if (!map.getStyle()) return;
    map.getStyle().layers.forEach(l => {
      if (l.type !== 'line' || !ROAD_LINE.test(l.id)) return;
      if (on) {
        if (!roadOrig.has(l.id)) roadOrig.set(l.id, { w: map.getPaintProperty(l.id, 'line-width'), o: map.getPaintProperty(l.id, 'line-opacity') });
        const { w, o } = roadOrig.get(l.id);
        const nw = w === undefined ? ROAD_WIDTH : scaleWidth(w, ROAD_WIDTH);
        if (nw !== undefined) map.setPaintProperty(l.id, 'line-width', nw);
        map.setPaintProperty(l.id, 'line-opacity', (typeof o === 'number' ? o : 1) * ROAD_OPACITY);
      } else if (roadOrig.has(l.id)) {
        const { w, o } = roadOrig.get(l.id);
        map.setPaintProperty(l.id, 'line-width', w);
        map.setPaintProperty(l.id, 'line-opacity', o);
      }
    });
    if (!on) roadOrig = new Map();
  }
  map.on('style.load', () => {
    roadOrig = new Map(); tuneDarkStyle(); addWindLayer();
    renderLegend();         // the legend uses the light or dark particle colours
    if (step) rebuild();   // after a light/dark switch: redraw onto the new style's layers
  });
  map.once('load', () => {   // start the credits folded into the (i) button
    const a = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
    if (a) { a.classList.remove('maplibregl-compact-show'); a.removeAttribute('open'); }
  });
  const containerSize = () => { const c = map.getContainer(); return { x: c.clientWidth, y: c.clientHeight }; };

  // ---------- forecast grid ----------
  // Points sit on fixed latitude/longitude steps (multiples of `step` degrees), so panning reuses every
  // cached point and only fetches the new edge. The step widens as you zoom out: about 11 points across
  // the view up close, 8 at country scale, 6 at continent or world scale.
  const STEPS = [0.25, 0.5, 1, 2, 4, 8, 15, 30, 60];
  let step = 0;          // spacing in use for drawing (0 = nothing loaded yet)
  let base = 0;          // unix start of the current hour; forecast hour k = base + k * 3600
  let gridStarted = false, gridLoads = 0;
  const keyOf = (s, i, j) => `${s}:${((i % (360 / s)) + 360 / s) % (360 / s)}:${j}`;
  const times = () => Array.from({ length: MAX_HOUR + 1 }, (_, k) => base + k * 3600);

  function viewLattice() {
    const b = map.getBounds();
    const n = Math.min(b.getNorth(), 85), so = Math.max(b.getSouth(), -85);
    const w = b.getWest(), e = Math.min(b.getEast(), w + 360);
    const span = Math.max(e - w, n - so);
    const target = span > 90 ? 6 : span > 25 ? 8 : 11;
    const s = STEPS.find(x => x >= span / target) || 60;
    const pts = [], seen = new Set();
    const j0 = Math.max(Math.floor(so / s) - 1, Math.ceil(-85 / s)), j1 = Math.min(Math.ceil(n / s) + 1, Math.floor(85 / s));
    for (let j = j0; j <= j1; j++) {
      for (let i = Math.floor(w / s) - 1; i <= Math.ceil(e / s) + 1; i++) {
        const key = keyOf(s, i, j);
        if (!seen.has(key)) { seen.add(key); pts.push({ key, lat: j * s, lon: i * s }); }
      }
    }
    return { s, pts };
  }

  async function loadGrid() {
    gridStarted = true; gridLoads++;
    const L = viewLattice();
    base = Data.hourStart();
    const have = () => L.pts.filter(p => Data.gridPoint(p.key)).length;
    // Draw straight away with whatever is cached at this spacing (or keep the previous spacing meanwhile).
    if (have() > L.pts.length / 2 || !step) { step = L.s; rebuild(); }
    if (!Data.blocked()) setStatus('Loading forecast…', { timeout: 8000 });
    try {
      const fetched = await Data.fetchGrid(L.pts);
      if (!$('status').classList.contains('err')) setStatus('');
      if (fetched || step !== L.s) { step = L.s; rebuild(); }
    } catch (err) {
      onFetchError(err, 'the forecast');
      if (have() > 0 && step !== L.s) { step = L.s; rebuild(); }
    }
    $('play').disabled = !step;
    renderTicks();
    setHour(hour);
  }

  // The four cached points around a lat/lng at the current step, or null if any is missing.
  function corners(lat, lng, memo) {
    if (!step) return null;
    const fx = lng / step, fy = lat / step, i0 = Math.floor(fx), j0 = Math.floor(fy);
    const get = (i, j) => {
      const k = keyOf(step, i, j);
      if (memo) { if (!memo.has(k)) memo.set(k, Data.gridPoint(k)); return memo.get(k); }
      return Data.gridPoint(k);
    };
    const r = [get(i0, j0), get(i0 + 1, j0), get(i0, j0 + 1), get(i0 + 1, j0 + 1)];
    return r.every(Boolean) ? { r, dx: fx - i0, dy: fy - j0 } : null;
  }
  // Bilinear value of one variable ('u', 'v', 'g' or 'c' for temperature) at forecast hour h.
  function bil(c, key, h) {
    const at = rec => { const x = rec[key][(base - rec.t0) / 3600 + h]; return x == null ? NaN : x; };
    const [a, b, cc, d] = c.r;
    return (at(a) * (1 - c.dx) + at(b) * c.dx) * (1 - c.dy) + (at(cc) * (1 - c.dx) + at(d) * c.dx) * c.dy;
  }
  // Wind {u, v, gust} in km/h and temp in °C at a lat/lng for fractional hour t (bilinear in space, linear in time).
  function sampleAt(lat, lng, t) {
    const c = corners(lat, lng);
    if (!c) return null;
    const h0 = Math.min(Math.floor(t), MAX_HOUR), h1 = Math.min(h0 + 1, MAX_HOUR), dt = t - h0;
    const lerp = key => bil(c, key, h0) * (1 - dt) + bil(c, key, h1) * dt;
    const r = { u: lerp('u'), v: lerp('v'), gust: lerp('g'), temp: lerp('c'), rain: lerp('p') };
    return Number.isNaN(r.u) || Number.isNaN(r.v) ? null : r;
  }

  // ---------- wind particles ----------
  // Particles are drawn on an offscreen canvas that the map shows as a layer just under its labels.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  function viewCorners() {
    const s = containerSize();
    return [[0, 0], [s.x, 0], [s.x, s.y], [0, s.y]].map(pt => { const ll = map.unproject(pt); return [ll.lng, ll.lat]; });
  }
  // The temperature heat map is a second canvas layer, under the particles and the labels.
  const heat = document.createElement('canvas');
  heat.width = heat.height = 1;
  const hctx = heat.getContext('2d');
  const cells = document.createElement('canvas');   // one pixel per field cell, scaled up smoothly
  const cctx = cells.getContext('2d');
  function addWindLayer() {
    if (map.getSource('wind')) return;
    // Weather goes above every road, border and land layer and under the labels that follow them.
    // (Taking just the first label is not enough: the dark style draws a water label before its roads.)
    const layers = map.getStyle().layers;
    let lastShape = -1;
    layers.forEach((l, i) => { if (l.type !== 'symbol') lastShape = i; });
    const firstLabel = layers.slice(lastShape + 1).find(l => l.type === 'symbol');
    map.addSource('temp', { type: 'canvas', canvas: heat, coordinates: viewCorners(), animate: true });
    map.addLayer({ id: 'temp', type: 'raster', source: 'temp',
      paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': darkQuery.matches ? 0.72 : 0.78 } }, firstLabel && firstLabel.id);
    map.addSource('wind', { type: 'canvas', canvas, coordinates: viewCorners(), animate: true });
    map.addLayer({ id: 'wind', type: 'raster', source: 'wind',
      paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, firstLabel && firstLabel.id);
    syncMapLayers();
  }
  // Each chip shows only its own layer. The heat map is hidden on the map itself (not just cleared),
  // so a frame left in the paused canvas source can never show through on Wind or Gusts.
  // The particle layer is on for Wind and Gusts, and on Temp only with "Show wind".
  function syncMapLayers() {
    const heatOn = overlayLayer(), windOn = !heatOn || tempWind;
    if (map.getLayer('temp')) {
      map.setLayoutProperty('temp', 'visibility', heatOn ? 'visible' : 'none');
      // Rain is mostly clear, so its colours can be stronger than the all-over temperature map.
      map.setPaintProperty('temp', 'raster-opacity', layer === 'rain' ? 0.9 : darkQuery.matches ? 0.72 : 0.78);
    }
    if (map.getLayer('wind')) map.setLayoutProperty('wind', 'visibility', windOn ? 'visible' : 'none');
    const src = map.getSource('temp');
    if (src) heatOn ? src.play() : src.pause();   // only re-upload the heat canvas while it is shown
    if (map.getLayer('temp')) fadeRoads(layer === 'temp');
  }
  const CELL = 8, MAX_AGE = 90, SPEED_PX = 0.035;   // px per frame per km/h
  let W = 0, H = 0, F = null, fCols = 0, fRows = 0, parts = [], raf = 0, running = false, moving = false, frames = 0;
  let hour = 0;   // fractional forecast hour on screen, 0 = now
  let tempWind = false;   // "Show wind" on the Temp and Rain layers: off each time you enter one

  function sizeCanvas() {
    const s = containerSize(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = s.x; H = s.y;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    heat.width = W; heat.height = H;
    const corners4 = viewCorners();
    ['wind', 'temp'].forEach(id => { const src = map.getSource(id); if (src) src.setCoordinates(corners4); });
  }

  // Screen-space fields for every forecast hour, so playback only blends two neighbouring hours.
  function buildFields() {
    fCols = Math.ceil(W / CELL) + 1; fRows = Math.ceil(H / CELL) + 1;
    const n = fCols * fRows, nh = MAX_HOUR + 1, memo = new Map();
    const mk = () => Array.from({ length: nh }, () => new Float32Array(n).fill(NaN));
    F = { U: mk(), V: mk(), G: mk(), T: mk(), P: mk() };
    let any = false;
    for (let y = 0; y < fRows; y++) {
      for (let x = 0; x < fCols; x++) {
        const ll = map.unproject([x * CELL, y * CELL]), c = corners(ll.lat, ll.lng, memo), k = y * fCols + x;
        if (!c) continue;
        any = true;
        for (let h = 0; h < nh; h++) { F.U[h][k] = bil(c, 'u', h); F.V[h][k] = bil(c, 'v', h); F.G[h][k] = bil(c, 'g', h); F.T[h][k] = bil(c, 'c', h); F.P[h][k] = bil(c, 'p', h); }
      }
    }
    if (!any) F = null;
  }

  // ---------- temperature heat map ----------
  const hexRGB = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const LUT_STEP = 0.25;   // °C per entry: a colour lookup so playback stays smooth
  const LUT_N = Math.round((TEMP_MAX - TEMP_MIN) / LUT_STEP) + 1;
  const LUT = (() => {
    const out = new Uint8ClampedArray(LUT_N * 3), stops = TEMP_STOPS.map(([c, hex]) => [c, hexRGB(hex)]);
    for (let i = 0; i < LUT_N; i++) {
      const c = TEMP_MIN + i * LUT_STEP;
      let j = 0;
      while (j < stops.length - 2 && c > stops[j + 1][0]) j++;
      const [c0, a] = stops[j], [c1, b] = stops[j + 1], f = Math.max(0, Math.min(1, (c - c0) / (c1 - c0)));
      for (let m = 0; m < 3; m++) out[i * 3 + m] = a[m] + (b[m] - a[m]) * f;
    }
    return out;
  })();
  // Rain: an RGBA lookup on a log scale, from clear at a trace to solid by light rain.
  const RAIN_LOG0 = Math.log10(RAIN_MIN / 2), RAIN_LOG1 = Math.log10(RAIN_MAX), RAIN_STEP = 0.01;
  const RAIN_LUT = (() => {
    const n = Math.round((RAIN_LOG1 - RAIN_LOG0) / RAIN_STEP) + 1, out = new Uint8ClampedArray(n * 4);
    const stops = RAIN_STOPS.map(([mm, hex]) => [Math.log10(mm), hexRGB(hex)]);
    for (let i = 0; i < n; i++) {
      const l = RAIN_LOG0 + i * RAIN_STEP;
      let j = 0;
      while (j < stops.length - 2 && l > stops[j + 1][0]) j++;
      const [l0, a] = stops[j], [l1, b] = stops[j + 1], f = Math.max(0, Math.min(1, (l - l0) / (l1 - l0)));
      for (let m = 0; m < 3; m++) out[i * 4 + m] = a[m] + (b[m] - a[m]) * f;
      // Fade in by the amount itself (not its log): rain blends from one grid point to the next in
      // straight lines, so this spreads the fade across the edge of a shower instead of a hard rim.
      const mm = Math.pow(10, l);
      out[i * 4 + 3] = Math.round(255 * Math.pow(Math.min(1, mm / 0.8), 0.65));
    }
    return out;
  })();
  function drawRain(h0, h1, dt, px) {
    const P0 = F.P[h0], P1 = F.P[h1], n = RAIN_LUT.length / 4 - 1;
    for (let k = 0; k < P0.length; k++) {
      const p = P0[k] * (1 - dt) + P1[k] * dt;
      if (!(p >= RAIN_MIN / 2)) continue;   // dry, or no data: leave it clear
      const i = Math.max(0, Math.min(n, Math.round((Math.log10(p) - RAIN_LOG0) / RAIN_STEP))) * 4;
      px[k * 4] = RAIN_LUT[i]; px[k * 4 + 1] = RAIN_LUT[i + 1]; px[k * 4 + 2] = RAIN_LUT[i + 2]; px[k * 4 + 3] = RAIN_LUT[i + 3];
    }
  }
  function drawHeat() {
    hctx.clearRect(0, 0, W, H);
    if (!overlayLayer() || !F) return;
    const h0 = Math.min(Math.floor(hour), MAX_HOUR), h1 = Math.min(h0 + 1, MAX_HOUR), dt = hour - h0;
    const T0 = F.T[h0], T1 = F.T[h1];
    if (cells.width !== fCols || cells.height !== fRows) { cells.width = fCols; cells.height = fRows; }
    const img = cctx.createImageData(fCols, fRows), px = img.data;
    if (layer === 'rain') drawRain(h0, h1, dt, px);
    else for (let k = 0; k < T0.length; k++) {
      const t = T0[k] * (1 - dt) + T1[k] * dt;
      if (Number.isNaN(t)) continue;   // no data here: leave it clear
      const li = Math.round((Math.max(TEMP_MIN, Math.min(TEMP_MAX, t)) - TEMP_MIN) / LUT_STEP) * 3;
      px[k * 4] = LUT[li]; px[k * 4 + 1] = LUT[li + 1]; px[k * 4 + 2] = LUT[li + 2]; px[k * 4 + 3] = 255;
    }
    cctx.putImageData(img, 0, 0);
    // Cell (x, y) is the value at screen point (x * CELL, y * CELL), so centre each scaled pixel there.
    hctx.imageSmoothingEnabled = true;
    hctx.imageSmoothingQuality = 'high';
    if (layer === 'rain') {
      // Showers are often one grid point wide, and straight-line blending between points draws them as
      // boxes. Blurring by about a third of the point spacing rounds them off (ignored where unsupported).
      const c = map.getCenter(), a = map.project([c.lng, c.lat]), e = map.project([c.lng + step, c.lat]);
      hctx.filter = `blur(${Math.max(4, Math.min(48, Math.abs(e.x - a.x) * 0.3)).toFixed(0)}px)`;
    }
    hctx.drawImage(cells, -CELL / 2, -CELL / 2, fCols * CELL, fRows * CELL);
    hctx.filter = 'none';
  }

  function spawn(p) {
    p.x = Math.random() * W; p.y = Math.random() * H; p.age = Math.floor(Math.random() * MAX_AGE);
    return p;
  }
  const bucketOf = kmh => { let b = 0; while (b < RAMP.length - 1 && kmh >= RAMP[b + 1][0]) b++; return b; };

  function frame() {
    raf = 0;
    if (!running || !F) return;
    const h0 = Math.min(Math.floor(hour), MAX_HOUR), h1 = Math.min(h0 + 1, MAX_HOUR), dt = hour - h0;
    const U0 = F.U[h0], U1 = F.U[h1], V0 = F.V[h0], V1 = F.V[h1], G0 = F.G[h0], G1 = F.G[h1];
    const byGust = isGusts(), overlay = overlayLayer();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = 'rgba(0,0,0,0.92)';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    const paths = RAMP.map(() => new Path2D());
    let n = 0;
    for (const p of parts) {
      const drawn = !overlay || (n++ & 1) === 0;   // the overlay draws every other particle
      if (++p.age > MAX_AGE) { spawn(p); p.age = 0; continue; }
      const k = Math.round(p.y / CELL) * fCols + Math.round(p.x / CELL);
      const u0 = U0[k];
      if (u0 === undefined || Number.isNaN(u0)) { spawn(p); continue; }
      const u = u0 * (1 - dt) + U1[k] * dt, v = V0[k] * (1 - dt) + V1[k] * dt;
      if (Number.isNaN(u) || Number.isNaN(v)) { spawn(p); continue; }
      const val = byGust ? G0[k] * (1 - dt) + G1[k] * dt : Math.hypot(u, v);
      const nx = p.x + u * SPEED_PX, ny = p.y - v * SPEED_PX;
      if (drawn) { const path = paths[overlay ? 0 : bucketOf(val)]; path.moveTo(p.x, p.y); path.lineTo(nx, ny); }
      p.x = nx; p.y = ny;
      if (nx < 0 || ny < 0 || nx > W || ny > H) spawn(p);
    }
    ctx.lineCap = 'round';
    if (overlay) {   // thin single-colour streaks, so the temperature colours stay readable underneath
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = darkQuery.matches ? 'rgba(255,255,255,0.55)' : 'rgba(12,26,43,0.45)';
      ctx.stroke(paths[0]);
    } else {
      const light = !darkQuery.matches;   // light mode: slightly thicker strokes as well
      ctx.lineWidth = byGust ? (light ? 2.2 : 1.8) : (light ? 1.9 : 1.4);
      paths.forEach((path, b) => { ctx.strokeStyle = rampColor(b); ctx.stroke(path); });
    }
    frames++;
    if (reduceMotion && frames > 80) { running = false; return; }   // leave a still picture of the flow
    if (!document.hidden) raf = requestAnimationFrame(frame);
  }

  function start() {
    if (!F || (overlayLayer() && !tempWind)) return;   // Temp and Rain show particles only with "Show wind"
    running = true; frames = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function pause() {           // freeze the streaks; the layer moves with the map while dragging
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }
  function stop() { pause(); ctx.clearRect(0, 0, W, H); }
  function rebuild() {
    stop();
    sizeCanvas();
    if (!step) return;
    buildFields();
    drawHeat();
    const count = Math.round(Math.min(2400, Math.max(350, W * H / 600)));
    parts = Array.from({ length: count }, () => spawn({}));
    start();
    updateReadout();
  }

  // Nothing is fetched while you pan or zoom: cached data is redrawn at once, and new data is
  // requested only once the map has been still for SETTLE_MS.
  let settleTimer = 0;
  map.on('movestart', () => { moving = true; pause(); clearTimeout(settleTimer); });
  map.on('resize', () => rebuild());
  map.on('moveend', () => {
    moving = false;
    rebuild();
    clearTimeout(settleTimer);
    if (!gridStarted) return;
    settleTimer = setTimeout(() => { loadGrid(); loadPoint(); followCentre(); }, SETTLE_MS);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (running && !raf) raf = requestAnimationFrame(frame);
    if (gridStarted) { loadGrid(); loadPoint(); }   // cheap: only data older than 30 minutes is fetched again
  });

  // ---------- legend & layer chips ----------
  // The legend pill: a colour bar, small values under it where they fall, and the unit at the end.
  function renderLegend() {
    const labels = $('lgLabels');
    labels.replaceChildren();
    const mark = (text, pct) => {
      const b = document.createElement('b');
      b.textContent = text;
      b.style.left = Math.max(0, Math.min(100, pct)).toFixed(1) + '%';
      labels.append(b);
    };
    let unit, name;
    if (layer === 'temp') {   // the same fixed colour stops as the map, labelled in °F or °C
      const pos = c => (c - TEMP_MIN) / (TEMP_MAX - TEMP_MIN) * 100;
      $('lgBar').style.background = `linear-gradient(to right, ${TEMP_STOPS.map(([c, hex]) => `${hex} ${pos(c).toFixed(1)}%`).join(', ')})`;
      const fromU = units.temp === 'f' ? v => (v - 32) * 5 / 9 : v => v;
      TEMP_LABELS[units.temp].forEach(v => mark(String(v), pos(fromU(v))));
      unit = TEMP[units.temp].label; name = 'Temperature';
    } else if (layer === 'rain') {   // log scale, the same colours as the map; marks in in/h or mm/h
      const lg = Math.log10, pos = mm => (lg(mm) - lg(RAIN_MIN)) / (lg(RAIN_MAX) - lg(RAIN_MIN)) * 100;
      $('lgBar').style.background = `linear-gradient(to right, ${RAIN_STOPS.map(([mm, hex]) => `${hex} ${pos(mm).toFixed(1)}%`).join(', ')})`;
      const inch = rainIn();
      RAIN_LABELS[inch ? 'in' : 'mm'].forEach(v => mark(String(v), pos(inch ? v * 25.4 : v)));
      unit = rainUnit(); name = 'Rain';
    } else {   // wind and gusts: one even band per particle colour, values where each band starts
      const w = 100 / RAMP.length;
      $('lgBar').style.background = `linear-gradient(to right, ${RAMP.map((_, i) => `${rampColor(i)} ${(i * w).toFixed(1)}% ${((i + 1) * w).toFixed(1)}%`).join(', ')})`;
      RAMP.forEach(([kmh], i) => { if (i % 2 === 0) mark(String(Math.round(spd(kmh))), i * w); });
      unit = SPEED[units.speed].label; name = isGusts() ? 'Gust speed' : 'Wind speed';
    }
    $('lgUnit').textContent = unit;
    const vals = [...labels.children].map(b => b.textContent);
    $('lgKey').setAttribute('aria-label', `${name} scale in ${unit}, from ${vals[0]} to ${vals[vals.length - 1]} and up`);
  }
  function setLayer(l) {
    const entering = l !== layer || !layerSet;
    layerSet = true;
    layer = l;
    store.set('layer', l);
    if (l !== 'wind' && entering) tempWind = false;   // "Show wind" starts off every time you open Temp or Rain
    // Clean up the previous layer completely: clear the particle trails and the heat canvas.
    stop();
    hctx.clearRect(0, 0, W, H);
    document.querySelectorAll('#chips button').forEach(b => {
      if (b.getAttribute('aria-disabled') !== 'true') b.setAttribute('aria-pressed', b.dataset.l === l);
    });
    document.body.classList.toggle('temp', l === 'temp');
    document.body.classList.toggle('rain', l === 'rain');
    syncWindMode();
    syncTempWind();
    renderLegend();
    updateReadout();
    syncMapLayers();
    drawHeat();
    if (!moving) start();
  }
  let layerSet = false;
  // Wind layer: show steady wind or gusts (same particles, coloured and sized by gust speed).
  function syncWindMode() {
    const g = $('windMode');
    g.hidden = layer !== 'wind';
    g.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', (b.dataset.m === 'gusts') === gustMode));
    document.body.classList.toggle('gusts', isGusts());
  }
  $('windMode').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || (b.dataset.m === 'gusts') === gustMode) return;
    gustMode = b.dataset.m === 'gusts';
    store.set('gusts', gustMode);
    stop();               // clear the old trails so wind and gust colours never mix
    syncWindMode();
    renderLegend();
    updateReadout();
    if (!moving) start();
  });
  function syncTempWind() {
    const b = $('tempWind');
    b.hidden = !overlayLayer();
    b.setAttribute('aria-checked', tempWind);
  }
  $('tempWind').addEventListener('click', () => {
    tempWind = !tempWind;
    syncTempWind();
    stop();
    syncMapLayers();
    if (!moving) start();
  });
  $('chips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.getAttribute('aria-disabled') === 'true') { setStatus('The rain layer is coming soon.', { timeout: 2500 }); return; }
    setLayer(b.dataset.l);
  });

  // ---------- the crosshair spot: one cached forecast feeds the readout and the details card ----------
  // The grid is coarse, so the readout uses the exact spot once the map stops.
  // Hour 0 is "now" (current conditions); hour k is the forecast for base + k hours.
  let point = null;   // { lat, lon, rec }
  async function loadPoint() {
    const pl = centrePlace();
    try {
      const rec = await Data.spot(pl.lat, pl.lon);
      point = { lat: pl.lat, lon: pl.lon, rec };
      Units.setRegion(Units.regionFromTimezone(rec.timezone));   // the crosshair spot decides automatic units
      updateReadout();
      if (spot && spot.lat === pl.lat && spot.lon === pl.lon) { spotRec = rec; renderSpot(); }
    } catch (err) { onFetchError(err, 'conditions here'); }
  }
  // Values from a spot record at whole hour k (0 = now), or null.
  function recAt(rec, k) {
    if (k === 0) return rec.current;
    const i = rec.hourly.time.indexOf(base + k * 3600);
    if (i < 0) return null;
    const o = { time: rec.hourly.time[i] };
    Object.keys(rec.hourly).forEach(key => { if (key !== 'time') o[key] = rec.hourly[key][i]; });
    return o;
  }
  function pointAt(t) {
    if (!point || pxDist([point.lon, point.lat], map.getCenter()) > 3) return null;
    const h0 = Math.floor(t), dt = t - h0;
    const a = recAt(point.rec, h0), b = recAt(point.rec, Math.min(h0 + 1, MAX_HOUR)) || a;
    if (!a || a.wind_speed_10m == null) return null;
    const [ua, va] = toUV(a.wind_speed_10m, a.wind_direction_10m), [ub, vb] = toUV(b.wind_speed_10m, b.wind_direction_10m);
    return { u: ua * (1 - dt) + ub * dt, v: va * (1 - dt) + vb * dt, gust: a.wind_gusts_10m * (1 - dt) + b.wind_gusts_10m * dt,
      temp: a.temperature_2m * (1 - dt) + b.temperature_2m * dt,
      // hour 0 uses the current 15-minute rate; older cached spots have no rain (NaN: the grid fills in)
      rain: a.precipitation == null || b.precipitation == null ? NaN : a.precipitation * (1 - dt) + b.precipitation * dt };
  }

  // ---------- crosshair & readout ----------
  const cross = $('cross');
  let crossQueued = false;
  function placeCross() {
    const p = map.project(map.getCenter());
    cross.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
  }
  function updateReadout() {
    const c = map.getCenter(), exact = pointAt(hour), s = exact || sampleAt(c.lat, c.lng, hour);
    const su = SPEED[units.speed].label, arrow = $('roArrow');
    if (!s) {
      $('roLabel').textContent = ''; $('roVal').textContent = step ? '–' : '…'; $('roUnit').textContent = '';
      $('roDir').textContent = ''; arrow.toggleAttribute("hidden", true);
      return;
    }
    const approx = exact ? '' : '≈';
    if (layer === 'rain') {
      let mm = exact && !Number.isNaN(exact.rain) ? exact.rain : null, ap = approx;
      if (mm == null) { const g = sampleAt(c.lat, c.lng, hour); mm = g ? g.rain : NaN; ap = '≈'; }
      const ok = !Number.isNaN(mm), dry = ok && mm < RAIN_MIN;
      arrow.toggleAttribute('hidden', true);
      $('roLabel').textContent = ok && !dry ? ap : '';
      $('roVal').textContent = !ok ? '–' : dry ? 'Dry' : rainText(mm);
      $('roUnit').textContent = ok && !dry ? rainUnit() : '';
      $('roDir').textContent = '';
      $('readout').setAttribute('aria-label', !ok ? 'No rain data here yet. Show details.'
        : dry ? 'No rain here. Show details.'
        : `Rain ${ap ? 'about ' : ''}${rainText(mm)} ${rainIn() ? 'inches' : 'millimetres'} an hour. Show details.`);
      return;
    }
    if (layer === 'temp') {
      const ok = !Number.isNaN(s.temp);
      arrow.toggleAttribute("hidden", true);
      $('roLabel').textContent = ok ? approx : '';
      $('roVal').textContent = ok ? tmp(s.temp) : '–';
      $('roUnit').textContent = ok ? TEMP[units.temp].label : '';
      $('roDir').textContent = '';
      $('readout').setAttribute('aria-label', ok
        ? `Temperature ${exact ? '' : 'about '}${$('roVal').textContent} ${TEMP[units.temp].label}. Show details.`
        : 'No temperature here yet. Show details.');
      return;
    }
    const speed = Math.hypot(s.u, s.v), to = bearing(s.u, s.v), from = (to + 180) % 360;
    arrow.toggleAttribute("hidden", false);
    arrow.style.transform = `rotate(${to}deg)`;
    if (isGusts()) {
      $('roLabel').textContent = `Gusts ${approx}`.trim();
      $('roVal').textContent = spd(Math.max(s.gust, speed));
      $('roDir').textContent = '';
    } else {
      $('roLabel').textContent = approx;
      $('roVal').textContent = spd(speed);
      $('roDir').textContent = cardinal(from);
    }
    $('roUnit').textContent = su;
    $('readout').setAttribute('aria-label',
      `${isGusts() ? 'Gusts' : 'Wind'} ${exact ? '' : 'about '}${$('roVal').textContent} ${su} from ${cardinal(from)}. Show details.`);
  }
  map.on('move', () => {
    if (crossQueued) return;
    crossQueued = true;
    requestAnimationFrame(() => { crossQueued = false; placeCross(); updateReadout(); });
  });
  // A tap glides the map so the tapped spot sits under the crosshair.
  map.on('click', e => map.easeTo({ center: e.lngLat, duration: reduceMotion ? 0 : 450 }));
  $('readout').addEventListener('click', () => openSpot(centrePlace()));

  // Keep the crosshair in the middle of the clear part of the map, between the top controls and the dock
  // (or beside / above the details card when it is open).
  const isPhone = () => innerWidth <= 600;
  function updatePadding() {
    const H0 = map.getContainer().clientHeight;
    const dock = $('bottom').getBoundingClientRect(), sheet = $('sheet'), topH = Math.round(document.querySelector('.top').getBoundingClientRect().bottom);
    document.documentElement.style.setProperty('--dock-h', Math.round(H0 - dock.top + 6) + 'px');
    document.documentElement.style.setProperty('--top-h', topH + 'px');
    const pad = { top: topH + 66, bottom: Math.round(H0 - dock.top + 12), left: 0, right: 0 };
    if (!sheet.hidden) {
      const r = sheet.getBoundingClientRect();
      if (isPhone()) pad.bottom = Math.round(H0 - r.top + 12);
      else pad.left = Math.round(r.right + 12);
    }
    const cur = map.getPadding();
    if (cur.top === pad.top && cur.bottom === pad.bottom && cur.left === pad.left) { placeCross(); return; }
    map.easeTo({ padding: pad, duration: reduceMotion ? 0 : 300 });
    placeCross();
  }
  const padObserver = new ResizeObserver(() => updatePadding());
  padObserver.observe($('bottom'));
  padObserver.observe(document.querySelector('.top'));
  padObserver.observe($('sheet'));
  addEventListener('resize', updatePadding);

  // ---------- time dock ----------
  const slider = $('time');
  let playing = false, playRaf = 0, lastTs = 0, holdUntil = 0, shownHour = -1, stepAcc = 0;
  function renderTicks() {
    const t = $('ticks');
    t.replaceChildren();
    if (!step) return;
    const ts = times();
    [0, 3, 6, 9, 12].forEach(h => {
      const s = document.createElement('span');
      s.style.left = (h / MAX_HOUR * 100) + '%';
      s.textContent = h === 0 ? 'Now' : hourText(ts[h]);
      t.append(s);
    });
  }
  function setHour(t) {
    hour = Math.max(0, Math.min(t, MAX_HOUR));
    slider.value = hour;
    slider.style.setProperty('--p', (hour / MAX_HOUR * 100) + '%');
    const k = Math.round(hour);
    const label = !step ? '–' : k === 0 ? 'Now' : dayHourText(base + k * 3600);
    $('timeLabel').textContent = label;
    slider.setAttribute('aria-valuetext', label);
    updateReadout();
    drawHeat();
    if (k !== shownHour) { shownHour = k; renderSpot(); }
    if (!running && !moving && F) start();
  }
  function play() {
    if (!step) return;
    if (hour >= MAX_HOUR) setHour(0);
    playing = true; lastTs = 0; holdUntil = 0; stepAcc = 0;
    $('play').setAttribute('aria-pressed', 'true');
    $('play').setAttribute('aria-label', 'Pause forecast');
    if (!playRaf) playRaf = requestAnimationFrame(tick);
  }
  function stopPlay() {
    playing = false;
    if (playRaf) cancelAnimationFrame(playRaf);
    playRaf = 0;
    $('play').setAttribute('aria-pressed', 'false');
    $('play').setAttribute('aria-label', 'Play forecast');
  }
  function tick(ts) {
    playRaf = 0;
    if (!playing) return;
    const d = lastTs ? Math.min(ts - lastTs, 100) : 0;
    lastTs = ts;
    if (hour >= MAX_HOUR) {                     // rest on the last hour, then loop to now
      if (!holdUntil) holdUntil = ts + 1200;
      else if (ts >= holdUntil) { holdUntil = 0; setHour(0); }
    } else if (reduceMotion) {                  // whole-hour steps instead of a smooth sweep
      stepAcc += d;
      if (stepAcc >= HOUR_MS) { stepAcc = 0; setHour(Math.floor(hour) + 1); }
    } else {
      setHour(hour + d / HOUR_MS);
    }
    playRaf = requestAnimationFrame(tick);
  }
  // Pausing lands on a whole hour so the readout and the details card show the same forecast.
  $('play').addEventListener('click', () => { if (playing) { stopPlay(); setHour(Math.round(hour)); } else play(); });
  slider.addEventListener('input', () => { stopPlay(); setHour(Math.round(+slider.value)); });
  slider.addEventListener('keydown', e => {
    const steps = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 3, PageDown: -3 };
    let t = null;
    if (e.key in steps) t = Math.round(hour) + steps[e.key];
    else if (e.key === 'Home') t = 0;
    else if (e.key === 'End') t = MAX_HOUR;
    if (t === null) return;
    e.preventDefault(); stopPlay(); setHour(t);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlay(); });

  // ---------- details card (always about the crosshair spot) ----------
  let spot = null, spotRec = null, needleAngle = null, lastNamed = FALLBACK;

  function pxDist(a, b) { const p = map.project(a), q = map.project(b); return Math.hypot(p.x - q.x, p.y - q.y); }
  function centrePlace() {
    const c = map.getCenter();
    if (lastNamed && pxDist([lastNamed.lon, lastNamed.lat], c) < 24) return lastNamed;
    return { name: 'Selected spot', detail: '', lat: +c.lat.toFixed(3), lon: +wrapLon(c.lng).toFixed(3), unnamed: true };
  }
  function followCentre() {
    if ($('sheet').hidden || !spot) return;
    if (pxDist([spot.lon, spot.lat], map.getCenter()) > 24) openSpot(centrePlace());
  }

  async function openSpot(place) {
    spot = place; spotRec = null;
    const sheet = $('sheet');
    const wasHidden = sheet.hidden;
    sheet.hidden = false;
    sheet.classList.add('loading');
    showName(place);
    $('spotCoords').textContent = coordText(place.lat, place.lon);
    $('spotMeta').textContent = place.detail;
    if (place.unnamed) nameSpot(place);
    loadAlerts(place);
    if (wasHidden) updatePadding();
    try {
      const rec = await Data.spot(place.lat, place.lon);   // same cached forecast as the readout
      if (spot !== place) return;
      spotRec = rec;
      Units.setRegion(Units.regionFromTimezone(rec.timezone));
      renderSpot();
    } catch (err) {
      if (spot !== place) return;
      sheet.classList.remove('loading');
      $('spotMeta').textContent = err instanceof Data.LimitError ? Data.limitMessage() : 'Could not load conditions here. Tap the readout to retry.';
    }
  }

  function showName(place) {
    $('spotName').textContent = place.name;
    const link = new URLSearchParams({ lat: place.lat.toFixed(3), lon: place.lon.toFixed(3), name: place.name });
    if (place.detail) link.set('detail', place.detail);
    $('spotLink').href = 'spot.html?' + link;
  }
  // A tapped or panned-to spot gets its place name ("Jamaica, Queens, NY", "Atlantic Ocean").
  // Cached names show at once; new ones are looked up only after the map has been still for a moment.
  let nameTimer = 0;
  function nameSpot(place) {
    clearTimeout(nameTimer);
    const apply = n => {
      if (!n) return;   // no name here: keep "Selected spot"
      place.name = n; place.unnamed = false;
      if (spot === place) showName(place);
    };
    const known = Places.cachedName(place.lat, place.lon);
    if (known !== undefined) { apply(known); return; }
    nameTimer = setTimeout(() => { if (spot === place) Places.reverse(place.lat, place.lon).then(apply); }, 600);
  }

  // ---------- official NWS wind alerts (US only) ----------
  // In the Android app a link to another site opens in the phone's browser; on the web it opens a new tab.
  const inApp = !!window.Capacitor?.isNativePlatform?.();
  const ALERT_ICON = '<svg class="nws-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 22 20H2Z" fill="currentColor"/><path d="M12 9.5v5" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.3" fill="#fff"/></svg>';
  const GO_ICON = '<svg class="nws-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';   // opens the alert sheet
  let shownAlerts = [];
  function loadAlerts(place) {
    shownAlerts = []; renderAlerts();
    $('alertSheet').hidden = true;   // a new spot: its alerts may differ
    NWS.windAlerts(place.lat, place.lon).then(a => { if (spot === place) { shownAlerts = a; renderAlerts(); } });
  }
  // "Until Tue 6:00 AM" in the spot's own time zone (once the forecast has told us which one).
  function untilText(iso) {
    if (!iso) return 'Until further notice';
    const opts = { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
    if (spotRec?.timezone) opts.timeZone = spotRec.timezone;
    try { return 'Until ' + new Date(iso).toLocaleString([], opts); } catch { return 'Until ' + new Date(iso).toLocaleString([], { ...opts, timeZone: undefined }); }
  }
  function renderAlerts() {
    const box = $('nwsAlerts'), list = shownAlerts.filter(a => !a.ends || Date.parse(a.ends) > Date.now()).slice(0, 2);
    box.replaceChildren();
    box.hidden = !list.length;
    list.forEach(a => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `nws nws-${a.kind}`;
      el.setAttribute('aria-haspopup', 'dialog');
      el.innerHTML = `${ALERT_ICON}<span class="nws-t"><b></b><small></small></span>${GO_ICON}`;
      el.querySelector('b').textContent = a.event;
      el.querySelector('small').textContent = `${untilText(a.ends)} · National Weather Service`;
      el.setAttribute('aria-label', `${a.event}, ${untilText(a.ends)}. Show details.`);
      el.addEventListener('click', () => openAlert(a, el));
      box.append(el);
    });
  }

  // The alert's own sheet: What / Where / When / Impacts (and the NWS advice), then "View on weather.gov",
  // which opens the official page in the phone's browser (a new tab on the web).
  let alertOpener = null;
  function openAlert(a, opener) {
    alertOpener = opener;
    const sh = $('alertSheet');
    sh.className = `sheet alert-sheet nws-${a.kind}`;
    $('alKind').textContent = { warning: 'Warning', watch: 'Watch', advisory: 'Advisory' }[a.kind] || 'Statement';
    $('alTitle').textContent = a.event;
    $('alUntil').textContent = untilText(a.ends);
    const body = $('alBody');
    body.replaceChildren();
    const add = (label, text, cls) => {
      const div = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      if (cls) div.className = cls;
      dt.textContent = label; dd.textContent = text;
      div.append(dt, dd); body.append(div);
    };
    const sections = a.sections || [];
    sections.forEach(s => add(s.label, s.text));
    if (a.instruction) add('What to do', a.instruction, 'todo');
    if (!sections.length && !a.instruction) add('Details', 'The full text is on weather.gov.');
    const sent = a.sent ? new Date(a.sent).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', ...(spotRec?.timezone ? { timeZone: spotRec.timezone, timeZoneName: 'short' } : {}) }) : '';
    $('alSource').textContent = `Issued by ${a.sender || 'the National Weather Service'}${sent ? ', ' + sent : ''}.`;
    const link = $('alLink');
    link.href = a.url;
    if (inApp) link.removeAttribute('target'); else link.target = '_blank';
    sh.hidden = false;
    sh.scrollTop = 0;
    $('alBack').focus();
  }
  function closeAlert() {
    $('alertSheet').hidden = true;
    // Back to the banner (it may have been redrawn while the alert was open).
    (alertOpener?.isConnected ? alertOpener : document.querySelector('#nwsAlerts button'))?.focus();
    alertOpener = null;
  }
  $('alBack').addEventListener('click', closeAlert);

  // Shows "now" from the current conditions, or the forecast hour picked on the slider.
  const DIR_WORD = { N: 'north', NNE: 'north-northeast', NE: 'northeast', ENE: 'east-northeast', E: 'east', ESE: 'east-southeast',
    SE: 'southeast', SSE: 'south-southeast', S: 'south', SSW: 'south-southwest', SW: 'southwest', WSW: 'west-southwest',
    W: 'west', WNW: 'west-northwest', NW: 'northwest', NNW: 'north-northwest' };
  const localHour = (d, t, opts) => new Date((t + d.utc_offset_seconds) * 1000).toLocaleString([], { ...opts, timeZone: 'UTC' });

  // e.g. "Moderate breeze from the south, gusting to 38 mph. Easing to 9 mph by 4 AM."
  // " tomorrow" when a time is on the next calendar day at the spot (the spot's own time zone).
  const localDay = (d, t) => Math.floor((t + d.utc_offset_seconds) / 86400);
  const dayWord = (d, t) => localDay(d, t) === localDay(d, Date.now() / 1000) + 1 ? ' tomorrow' : '';
  function summaryText(d, k, vals) {
    const su = SPEED[units.speed].label, now = spd(vals.wind_speed_10m), g = spd(vals.wind_gusts_10m);
    let s = `${BF_NAME[beaufort(vals.wind_speed_10m)]} from the ${DIR_WORD[cardinal(vals.wind_direction_10m)]}`;
    if (g - now >= Math.max(5, now * 0.3)) s += `, gusting to ${g} ${su}`;
    s += '.';
    // Trend over the rest of the 12 hours: the biggest change from this hour, if it's a real one.
    let peak = null;
    for (let h = k + 1; h <= MAX_HOUR; h++) {
      const r = recAt(d, h); if (!r) continue;
      const diff = r.wind_speed_10m - vals.wind_speed_10m;
      if (!peak || Math.abs(diff) > Math.abs(peak.diff)) peak = { diff, r };
    }
    if (peak && Math.abs(peak.diff) >= Math.max(6, vals.wind_speed_10m * 0.3)) {
      s += ` ${peak.diff > 0 ? 'Picking up' : 'Easing'} to ${spd(peak.r.wind_speed_10m)} ${su} by ${localHour(d, peak.r.time, { hour: 'numeric' })}${dayWord(d, peak.r.time)}.`;
    } else if (k < MAX_HOUR) {
      s += ' Steady for the next few hours.';
    }
    return s;
  }
  const humWord = h => h < 30 ? 'Dry' : h < 60 ? 'Comfortable' : h < 80 ? 'Humid' : 'Very humid';

  // ---------- "What to wear": simple rules on feels-like, wind, rain chance and the next 12 hours ----------
  // Everything is judged in °C and km/h; only the "why" line shows numbers, in the units you picked.
  function partOfDay(d, t, t0) {
    if (t - t0 < 3600) return 'now';
    const h = new Date((t + d.utc_offset_seconds) * 1000).getUTCHours(), next = localDay(d, t) > localDay(d, t0);
    if (h >= 21 || h < 5) return next && h >= 5 ? 'tomorrow night' : 'tonight';
    const part = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
    return next ? `tomorrow ${part}` : `this ${part}`;
  }
  function wearAdvice(d, k) {
    const hrs = [];
    for (let h = k; h <= k + 12; h++) {
      const r = h === 0 ? { ...d.current } : recAt(d, h);   // a copy: rain chance is added below
      if (r && r.apparent_temperature != null) hrs.push(r);
    }
    if (!hrs.length) return null;
    // Rain chance comes with the hourly forecast only: for "now", use this hour's.
    const hourly = h => { const i = d.hourly.time.indexOf(base + h * 3600); return i < 0 ? null : i; };
    hrs.forEach((r, n) => {
      const i = hourly(k + n);
      r.chance = i == null ? null : d.hourly.precipitation_probability?.[i];
      if (r.precipitation == null && i != null) r.precipitation = d.hourly.precipitation?.[i];
    });
    const t0 = hrs[0].time, now = hrs[0];
    const feelNow = now.apparent_temperature;
    let lo = hrs[0], hi = hrs[0], gust = hrs[0], wet = null, maxChance = 0;
    for (const r of hrs) {
      if (r.apparent_temperature < lo.apparent_temperature) lo = r;
      if (r.apparent_temperature > hi.apparent_temperature) hi = r;
      if (r.wind_gusts_10m > gust.wind_gusts_10m) gust = r;
      const c = r.chance ?? (r.precipitation >= 0.3 ? 60 : 0);
      maxChance = Math.max(maxChance, c);
      if (!wet && (r.chance != null ? r.chance >= 50 : r.precipitation >= 0.5)) wet = r;   // go by the chance when there is one
    }
    const maybeWet = !wet && maxChance >= 30;
    const gusty = gust.wind_gusts_10m >= 40, breezy = Math.max(...hrs.map(r => r.wind_speed_10m)) >= 25;
    const snowy = wet && wet.temperature_2m <= 1;

    // 1. The base layer, from how it feels now.
    const OUTFITS = [   // [feels like up to °C, what to wear, the same as "bring … for later"]
      [-15, 'Heavy winter coat, hat, gloves and a scarf.', 'a heavy winter coat, hat, gloves and a scarf'],
      [-3, 'Warm coat, hat and gloves.', 'a warm coat, hat and gloves'],
      [5, 'Warm coat and a hat.', 'a warm coat and a hat'],
      [11, 'A warm jacket or a coat.', 'a warm jacket or a coat'],
      [16, 'A light jacket or a sweater.', 'a light jacket or a sweater'],
      [21, 'Long sleeves or a light layer.', 'long sleeves or a light layer'],
      [28, 'T-shirt weather.', ''],
      [Infinity, 'Light, loose clothes, and keep water with you.', ''],
    ];
    const level = t => OUTFITS.findIndex(([max]) => t <= max);
    const f = feelNow;
    let outfit = OUTFITS[level(f)][1];
    const jacket = f > 5 && f <= 16;   // the outfit is already a jacket: rain advice shapes it, not adds one
    if (breezy && jacket && !wet && !maybeWet) outfit = outfit.replace(/\.$/, ', ideally windproof.');

    // 2. Rain, snow and wind: what to carry, matched to the outfit (a coat, a jacket, or something lighter).
    const coat = f <= 5, hooded = coat ? 'one with a hood' : jacket ? 'a hooded one' : 'a hooded jacket';
    let extra = '';
    const when = r => partOfDay(d, r.time, t0);
    if (snowy) extra = `Snow likely ${when(wet)}, so wear waterproof boots${gusty ? ' and a hood' : ''}.`;
    else if (wet && gusty) extra = coat ? `Rain likely ${when(wet)} and gusty, so pick a waterproof coat with a hood and skip the umbrella.`
      : jacket ? `Rain likely ${when(wet)} and gusty, so make it a hooded, waterproof one and skip the umbrella.`
      : `Rain likely ${when(wet)} and gusty, so wear a hooded rain jacket instead of an umbrella.`;
    else if (wet) extra = `Rain likely ${when(wet)}, so bring an umbrella.`;
    else if (maybeWet) extra = coat || jacket ? (gusty ? 'Gusty with a chance of rain, so make it hooded and water-resistant.' : 'A chance of rain, so make it water-resistant.')
      : gusty ? 'A chance of rain and gusty, so a hooded jacket beats an umbrella.' : 'A chance of rain, so a light rain jacket is a good idea.';
    else if (gust.wind_gusts_10m >= 55) extra = `Very gusty ${when(gust)}, so wear ${hooded}${coat ? ' and keep your hat snug' : ''}.`;
    else if (gusty) extra = `Gusty ${when(gust)}, so ${hooded} is a good idea.`;

    // 3. How it changes over the next 12 hours.
    let change = '';
    if (feelNow - lo.apparent_temperature >= 6) {
      const later = OUTFITS[level(lo.apparent_temperature)][2];
      change = level(lo.apparent_temperature) < level(f) - 1 && later
        ? `It turns cold ${partOfDay(d, lo.time, t0)}, so you'll want ${later} later.`
        : `It turns colder ${partOfDay(d, lo.time, t0)}, so take an extra layer.`;
    }
    else if (hi.apparent_temperature - feelNow >= 6) change = `It warms up ${partOfDay(d, hi.time, t0)}, so dress in layers.`;

    const text = [outfit, extra, change].filter(Boolean).join(' ');
    const tl = TEMP[units.temp].label, su = SPEED[units.speed].label;
    const feel = tmp(lo.apparent_temperature) === tmp(hi.apparent_temperature) ? `${tmp(feelNow)}${tl}`
      : `${tmp(lo.apparent_temperature)}–${tmp(hi.apparent_temperature)}${tl}`;
    const why = [`Feels like ${feel}`, `gusts to ${spd(gust.wind_gusts_10m)} ${su}`,
      maxChance > 0 ? `${snowy ? 'snow' : 'rain'} chance up to ${Math.round(maxChance)}%` : `no ${lo.temperature_2m <= 1 ? 'snow' : 'rain'} expected`].join(' · ') + ' over the next 12 hours';
    return { text, why };
  }
  function renderWear(d, k) {
    const w = wearAdvice(d, k);
    $('wear').hidden = !w;
    if (!w) return;
    $('wearText').textContent = w.text;
    $('wearWhy').textContent = w.why;
  }

  // One button per hour, now to +12h: time, direction arrow, speed, gust and a bar in the map's speed colour.
  function renderHours(d, k) {
    const ol = $('hours'), su = SPEED[units.speed].label;
    ol.replaceChildren();
    for (let h = 0; h <= MAX_HOUR; h++) {
      const r = recAt(d, h); if (!r) continue;
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.dataset.h = h;
      if (h === k) b.setAttribute('aria-current', 'true');
      const t = h === 0 ? 'Now' : localHour(d, r.time, { hour: 'numeric' });
      const to = (r.wind_direction_10m + 180) % 360;
      b.setAttribute('aria-label', `${t}: wind ${spd(r.wind_speed_10m)} ${su} from ${cardinal(r.wind_direction_10m)}, gusts ${spd(r.wind_gusts_10m)}`);
      b.innerHTML = `<span class="h-t"></span><svg class="h-a" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${to}deg)"><path d="M12 3 18 15 13.2 13.4V21h-2.4v-7.6L6 15Z"/></svg>`
        + `<span class="h-s"></span><span class="h-g"></span><span class="h-bar"></span>`;
      b.querySelector('.h-t').textContent = t;
      b.querySelector('.h-s').textContent = spd(r.wind_speed_10m);
      b.querySelector('.h-g').textContent = spd(r.wind_gusts_10m);
      b.querySelector('.h-bar').style.background = rampColor(bucketOf(r.wind_speed_10m));
      li.append(b); ol.append(li);
    }
  }
  // Keep the outlined hour in view as the slider or Play moves (only the strip scrolls, never the page).
  function revealHour() {
    const ol = $('hours'), cur = ol.querySelector('[aria-current=true]');
    if (!cur) return;
    const li = cur.parentElement, left = li.offsetLeft - ol.offsetLeft, pad = 16;
    if (left < ol.scrollLeft + pad || left + li.offsetWidth > ol.scrollLeft + ol.clientWidth - pad) {
      ol.scrollTo({ left: Math.max(0, left - pad - li.offsetWidth), behavior: reduceMotion || playing ? 'auto' : 'smooth' });
    }
  }
  $('hours').addEventListener('click', e => {
    const b = e.target.closest('button[data-h]'); if (!b) return;
    stopPlay(); setHour(+b.dataset.h);
  });

  // "Now · updated 12 min ago" (when the data was fetched), or "Forecast · Tue 7:00 AM local" for a later hour.
  function ago(ms) {
    const min = Math.floor(ms / 60e3);
    if (min < 1) return 'updated just now';
    if (min < 60) return `updated ${min} min ago`;
    const hr = Math.floor(min / 60);
    return `updated ${hr} hr ago`;
  }
  function renderMeta(d, vals, isNow) {
    const tail = isNow ? `Now · ${ago(Date.now() - d.at)}`
      : `Forecast · ${localHour(d, vals.time, { weekday: 'short', hour: 'numeric', minute: '2-digit' })} local`;
    $('spotMeta').textContent = `${spot.detail ? spot.detail + ' · ' : ''}${tail}`;
    $('spotMeta').classList.toggle('fc', !isNow);
  }
  // While the sheet is open, keep "updated … ago" current, and fetch again once the data is 30 minutes old.
  let refreshing = false;
  function tickSpot() {
    if ($('sheet').hidden || !spotRec || !spot || document.hidden) return;
    if (Date.now() - spotRec.at > Data.TTL && !refreshing) {
      const place = spot;
      refreshing = true;
      Data.spot(place.lat, place.lon)
        .then(rec => { if (spot === place) { spotRec = rec; renderSpot(); } })
        .catch(() => {})
        .finally(() => { refreshing = false; });
    }
    const vals = recAt(spotRec, Math.round(hour)) || spotRec.current;
    renderMeta(spotRec, vals, vals === spotRec.current);
  }
  setInterval(tickSpot, 30e3);
  document.addEventListener('visibilitychange', tickSpot);

  function renderSpot() {
    if (!spotRec || $('sheet').hidden) return;
    const d = spotRec, k = Math.round(hour), su = SPEED[units.speed].label;
    const vals = recAt(d, k) || d.current;
    const isNow = vals === d.current;
    $('sheet').classList.remove('loading');
    renderMeta(d, vals, isNow);
    $('spotSummary').textContent = summaryText(d, k, vals);
    $('spotWind').textContent = spd(vals.wind_speed_10m);
    const bf = beaufort(vals.wind_speed_10m);
    $('spotBf').textContent = `${BF_NAME[bf]} · Beaufort ${bf}`;
    $('spotGust').textContent = spd(vals.wind_gusts_10m);
    $('spotDir').textContent = cardinal(vals.wind_direction_10m);
    $('spotDeg').textContent = Math.round(vals.wind_direction_10m) + '°';
    const hum = Math.round(vals.relative_humidity_2m);
    $('spotHum').textContent = hum;
    $('spotHumWord').textContent = humWord(hum);
    $('spotTemp').textContent = tmp(vals.temperature_2m);
    $('spotFeel').textContent = tmp(vals.apparent_temperature);
    document.querySelectorAll('[data-u=speed]').forEach(el => { el.textContent = su; });
    document.querySelectorAll('[data-u=temp]').forEach(el => { el.textContent = TEMP[units.temp].label; });
    const target = (vals.wind_direction_10m + 180) % 360;
    needleAngle = needleAngle === null ? target : needleAngle + (((target - needleAngle) % 360 + 540) % 360 - 180);
    $('spotNeedle').style.transform = `rotate(${needleAngle}deg)`;
    $('spotArrow').setAttribute('aria-label', `Compass: wind from the ${DIR_WORD[cardinal(vals.wind_direction_10m)]}, blowing toward ${cardinal(target)}`);
    renderHours(d, k);
    revealHour();
    renderWear(d, k);
    if (shownAlerts.length) renderAlerts();   // end times in the spot's time zone
  }

  function closeSpot() {
    $('alertSheet').hidden = true;
    $('sheet').hidden = true;
    spot = null; spotRec = null; shownAlerts = [];
    updatePadding();
  }
  $('close').addEventListener('click', closeSpot);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.activeElement === $('q') || Settings.isOpen()) return;   // Settings closes itself
    if (!$('alertSheet').hidden) closeAlert();
    else if (!$('sheet').hidden) closeSpot();
  });

  // ---------- units (chosen in the Settings screen: gear icon, settings.js) ----------
  function syncUnits() {
    document.querySelectorAll('[data-u=speed]').forEach(el => { el.textContent = SPEED[units.speed].label; });
    document.querySelectorAll('[data-u=temp]').forEach(el => { el.textContent = TEMP[units.temp].label; });
  }
  Units.onChange(() => {
    units = Units.current();
    syncUnits(); renderSpot(); renderLegend(); updateReadout(); drawHeat();
  });

  // ---------- search ----------
  const q = $('q'), list = $('results');
  let found = [], active = -1, timer = 0, seq = 0;
  function closeResults() { list.hidden = true; q.setAttribute('aria-expanded', 'false'); active = -1; }
  function showResults(items) {
    found = items; active = -1;
    list.replaceChildren();
    if (!items.length) {
      const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'No places found'; list.append(li);
    }
    items.forEach((r, i) => {   // one line each, e.g. "Newark, New Jersey, US"
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'option'); b.dataset.i = i; b.textContent = r.label;
      li.append(b); list.append(li);
    });
    list.hidden = false; q.setAttribute('aria-expanded', 'true');
  }
  // "City" or "City, State" / "City, Country" (see places.js).
  async function search(text) {
    const my = ++seq;
    try {
      const items = await Places.search(text);
      if (my === seq) showResults(items);
    } catch {
      if (my === seq) setStatus('City search failed. Check your connection.', { err: true, timeout: 4000 });
    }
  }
  function pick(i) {
    const r = found[i]; if (!r) return;
    q.value = ''; closeResults(); q.blur();
    const place = { name: r.name, detail: [r.admin1, r.country].filter(Boolean).join(', '), lat: +r.latitude.toFixed(3), lon: +r.longitude.toFixed(3) };
    lastNamed = place;
    Units.setRegion(Units.regionFromCountry(r.country_code));
    map.flyTo({ center: [place.lon, place.lat], zoom: Math.max(map.getZoom(), 7), duration: reduceMotion ? 0 : 1600 });
    openSpot(place);
  }
  q.addEventListener('input', () => {
    clearTimeout(timer);
    const t = q.value.trim();
    if (t.length < 2) { closeResults(); return; }
    timer = setTimeout(() => search(t), 350);
  });
  q.addEventListener('keydown', e => {
    const btns = [...list.querySelectorAll('button')];
    if (e.key === 'Escape') { closeResults(); return; }
    if (list.hidden || !btns.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
      btns.forEach((b, i) => b.classList.toggle('on', i === active));
    }
  });
  $('search').addEventListener('submit', async e => {
    e.preventDefault();
    if (!list.hidden && found.length) { pick(active >= 0 ? active : 0); return; }
    const t = q.value.trim();
    if (t.length >= 2) { await search(t); if (found.length === 1) pick(0); }
  });
  list.addEventListener('click', e => { const b = e.target.closest('button'); if (b) pick(+b.dataset.i); });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) closeResults(); });

  // ---------- my location ----------
  let meDot = null;
  const LOCATE_ZOOM = 11;   // the location button: your neighbourhood plus the areas around it
  function startData() { if (gridLoads === 0) { loadGrid(); loadPoint(); } }
  function locate(isStartup) {
    const btn = $('locate');
    if (!('geolocation' in navigator)) {
      if (!isStartup) setStatus('Location is not available in this browser.', { err: true, timeout: 4000 });
      return;
    }
    btn.disabled = true;
    if (!isStartup) setStatus('Finding your location…');
    navigator.geolocation.getCurrentPosition(pos => {
      btn.disabled = false;
      const ll = [pos.coords.latitude, pos.coords.longitude];
      if (!meDot) { const d = document.createElement('div'); d.className = 'me'; meDot = new maplibregl.Marker({ element: d }); }
      meDot.setLngLat([ll[1], ll[0]]).addTo(map);
      lastNamed = { name: 'Your location', detail: 'Your location', lat: +ll[0].toFixed(3), lon: +ll[1].toFixed(3), unnamed: true };   // named like any spot, e.g. "Jamaica, Queens, NY"
      if (!isStartup) setStatus('');
      gridStarted = true;   // the move below fetches for this spot once the map settles
      const center = [lastNamed.lon, lastNamed.lat];
      if (isStartup && alertFocus) { /* opened from an alert notification: stay on the alert */ }
      else if (isStartup) map.jumpTo({ center, zoom: Math.max(map.getZoom(), 7) });   // opening the app: regional view
      else if (reduceMotion) map.jumpTo({ center, zoom: LOCATE_ZOOM });
      else map.flyTo({ center, zoom: LOCATE_ZOOM, speed: 1.6, curve: 1.4, essential: true });   // the button: neighbourhood view
    }, err => {
      btn.disabled = false;
      startData();
      if (Data.blocked() || alertFocus) return;   // opened on an alert: no "showing New York"
      const msg = err.code === 1 ? 'Location is off, showing New York. Allow location or search for a city.' : 'Could not find your location, showing New York.';
      setStatus(isStartup ? msg : msg.replace(/, showing New York/, ''), { err: !isStartup, timeout: isStartup ? 4000 : 6000 });
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  }
  $('locate').addEventListener('click', () => locate(false));

  // ---------- wind alerts (Android app only) ----------
  // The Zephyr app adds a native "ZephyrAlerts" plugin; in a normal browser this does nothing.
  const Alerts = window.Capacitor?.isPluginAvailable?.('ZephyrAlerts') ? window.Capacitor.Plugins.ZephyrAlerts : null;
  if (Alerts) {
    const bell = $('alerts');
    const showStatus = () => Alerts.getStatus().then(s => {
      bell.classList.toggle('on', s.enabled || !!s.nws);
      const parts = [];
      if (s.enabled) parts.push(`${s.watch === 'gusts' ? 'gusts' : 'wind'} ${s.limit} ${s.unit} or more`);
      if (s.nws) parts.push('National Weather Service alerts');
      bell.setAttribute('aria-label', parts.length ? `Alerts on: ${parts.join(', ')}` : 'Alerts off');
    }).catch(() => {});
    // A tapped NWS alert notification opens that alert here.
    Alerts.addListener?.('openAlert', showAlertFrom);
    bell.hidden = false;
    bell.addEventListener('click', () => Alerts.openSettings());
    // Back from the settings screen: refresh the bell's dot.
    window.addEventListener('focus', showStatus);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) showStatus(); });
    showStatus();
  }

  // Opened from an alert notification: go to that spot, open its sheet and the alert (fresh from NWS).
  let alertFocus = null;
  function showAlertFrom(d) {
    const lat = +d.lat, lon = +d.lon;
    if (!isFinite(lat) || !isFinite(lon) || (!lat && !lon)) return;
    alertFocus = d;
    const go = () => {
      map.jumpTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 8) });
      const place = { name: 'Selected spot', detail: '', lat: +lat.toFixed(3), lon: +lon.toFixed(3), unnamed: true };
      openSpot(place);
      NWS.windAlerts(place.lat, place.lon, { fresh: true }).then(list => {
        if (spot !== place) return;
        shownAlerts = list; renderAlerts();
        const i = Math.max(0, list.findIndex(a => a.event === d.event));
        if (list[i]) openAlert(list[i], $('nwsAlerts').children[i]);
        else setStatus(`The ${d.event || 'alert'} has ended.`, { timeout: 5000 });
      });
    };
    if (map.loaded()) go(); else map.once('load', go);
  }

  // ---------- start ----------
  syncUnits();
  setLayer(layer);
  renderLegend();
  sizeCanvas();
  setHour(0);
  $('play').disabled = true;
  map.once('load', () => {
    updatePadding(); placeCross();
    if (Data.blocked()) showLimit();
    // Draw whatever is still cached from an earlier visit straight away.
    base = Data.hourStart();
    const L = viewLattice();
    if (L.pts.some(p => Data.gridPoint(p.key))) { step = L.s; rebuild(); renderTicks(); $('play').disabled = false; setHour(0); }
    // Give the location lookup a moment so the first data is fetched for where you are, not twice.
    setTimeout(startData, 3000);
  });
  locate(true);
  // Every 5 minutes, refresh only what has passed its 30 minutes (nothing while the tab is hidden).
  setInterval(() => { if (!document.hidden && gridStarted) { loadGrid(); loadPoint(); } }, 5 * 60 * 1000);
}
