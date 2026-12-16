{
  const $ = id => document.getElementById(id);
  const DEFAULT_PLACE = { name: 'New York', detail: 'New York, United States', lat: 40.7128, lon: -74.006 };

  const SPEED = {
    mph: { label: 'mph', f: v => v * 0.621371 },
    kmh: { label: 'km/h', f: v => v },
    kn:  { label: 'knots', f: v => v * 0.539957 },
    ms:  { label: 'm/s', f: v => v / 3.6, dp: 1 },
  };
  const TEMP = {
    f: { label: '°F', f: v => v * 9 / 5 + 32 },
    c: { label: '°C', f: v => v },
  };
  // Beaufort scale: upper bound in km/h for force 0..11
  const BF_MAX = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
  const BF_NAME = ['Calm', 'Light air', 'Light breeze', 'Gentle breeze', 'Moderate breeze', 'Fresh breeze',
    'Strong breeze', 'Near gale', 'Gale', 'Strong gale', 'Storm', 'Violent storm', 'Hurricane force'];
  const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

  const store = {
    get(k, d) { try { const v = localStorage.getItem('wt.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('wt.' + k, JSON.stringify(v)); } catch {} },
  };

  // A spot opened from the map arrives as ?lat=..&lon=..&name=..
  const qp = new URLSearchParams(location.search);
  const qLat = parseFloat(qp.get('lat')), qLon = parseFloat(qp.get('lon'));
  const fromMap = Number.isFinite(qLat) && Number.isFinite(qLon) && Math.abs(qLat) <= 90 && Math.abs(qLon) <= 180
    ? {
        name: (qp.get('name') || 'Dropped pin').slice(0, 80),
        detail: (qp.get('detail') || `${Math.abs(qLat).toFixed(2)}°${qLat >= 0 ? 'N' : 'S'}, ${Math.abs(qLon).toFixed(2)}°${qLon >= 0 ? 'E' : 'W'}`).slice(0, 120),
        lat: qLat, lon: qLon,
      }
    : null;

  const state = {
    place: fromMap || store.get('place', DEFAULT_PLACE),
    units: Units.current(),   // mph/°F in the US, km/h/°C elsewhere, unless you pick (see units.js)
    data: null,
    arrowAngle: null,
  };
  let chart = null;

  // ---------- helpers ----------
  const spd = v => { const u = SPEED[state.units.speed]; return +u.f(v).toFixed(u.dp || 0); };
  const tmp = v => Math.round(TEMP[state.units.temp].f(v));
  const cardinal = deg => POINTS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  const beaufort = kmh => { const i = BF_MAX.findIndex(m => kmh < m); return i === -1 ? 12 : i; };
  const hourLabel = iso => {           // iso is local time at the place, e.g. 2026-12-07T15:00
    const h = +iso.slice(11, 13);
    return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM');
  };
  // Resolve a CSS colour variable (which uses light-dark()) to an rgb() string canvas can use.
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  const cssVar = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const withAlpha = (rgb, a) => { const [r, g, b] = rgb.match(/[\d.]+/g); return `rgba(${r}, ${g}, ${b}, ${a})`; };
  function setStatus(msg, isErr) {
    const s = $('status');
    s.textContent = msg || '';
    s.classList.toggle('err', !!isErr);
  }

  // ---------- "Use my phone": turn the dial with the phone's compass ----------
  // North on the dial matches the real world, the orange mark at the top is the way you face, and the
  // line under the dial says where the wind comes from relative to you. Off when you leave the page.
  const Phone = (() => {
    const box = $('phoneBox'), btn = $('usePhone');
    let on = false, heading = null, shown = null, raf = 0, waitTimer = 0, windFrom = null, windKmh = 0;
    let samples = [], unsureSince = 0, sureSince = 0, lastRel = '';
    const askFirst = typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
    const norm = a => ((a % 360) + 360) % 360;
    const diff = (a, b) => ((a - b) % 360 + 540) % 360 - 180;   // shortest turn from b to a
    const screenAngle = () => (screen.orientation ? screen.orientation.angle : window.orientation) || 0;

    // Wind relative to where you face: "Headwind", "Tailwind", "From your left", "From your right".
    function relative(face) {
      if (windFrom === null) return '';
      if (windKmh < 2) return 'Calm';
      const r = norm(windFrom - face);
      if (r <= 35 || r >= 325) return 'Headwind';
      if (r >= 145 && r <= 215) return 'Tailwind';
      return r < 180 ? 'From your right' : 'From your left';
    }

    function feed(h, iosAccuracy) {
      const now = performance.now();
      if (heading === null) { $('phoneMsg').hidden = true; clearTimeout(waitTimer); }
      heading = norm(h);
      // Unreliable? iOS says so; elsewhere the reading jitters back and forth without really turning.
      let unsure = iosAccuracy != null && (iosAccuracy < 0 || iosAccuracy > 25);
      samples.push([now, heading]);
      while (samples.length && now - samples[0][0] > 1500) samples.shift();
      if (iosAccuracy == null && samples.length > 8) {
        let path = 0;
        for (let i = 1; i < samples.length; i++) path += Math.abs(diff(samples[i][1], samples[i - 1][1]));
        const net = Math.abs(diff(samples[samples.length - 1][1], samples[0][1]));
        unsure = path > 90 && path > 4 * Math.max(net, 10);   // lots of movement that goes nowhere
      }
      if (unsure) { sureSince = 0; unsureSince ||= now; } else { unsureSince = 0; sureSince ||= now; }
      const tip = $('calTip');
      if (tip.hidden && unsureSince && now - unsureSince > 1200) tip.hidden = false;
      else if (!tip.hidden && sureSince && now - sureSince > 4000) tip.hidden = true;
      if (!raf) raf = requestAnimationFrame(draw);
    }
    const onAbsolute = e => { if (e.absolute !== false && e.alpha != null) feed(360 - e.alpha + screenAngle(), null); };
    const onIos = e => { if (e.webkitCompassHeading != null) feed(e.webkitCompassHeading + screenAngle(), e.webkitCompassAccuracy); };

    function draw() {
      raf = 0;
      if (!on || heading === null) return;
      shown = shown === null ? heading : norm(shown + diff(heading, shown) * 0.25);   // smooth the needle
      $('rose').setAttribute('transform', `rotate(${(-shown).toFixed(1)} 150 150)`);
      // keep N, E, S, W upright
      document.querySelectorAll('#rose .card').forEach(t => t.setAttribute('transform', `rotate(${shown.toFixed(1)} ${t.getAttribute('x')} ${t.getAttribute('y')})`));
      $('facingDir').textContent = `Facing ${cardinal(shown)} · wind from ${windFrom === null ? '–' : cardinal(windFrom)}`;
      const rel = relative(shown);
      if (rel !== lastRel) { lastRel = rel; $('relWind').textContent = rel; }
      if (Math.abs(diff(heading, shown)) > 0.3) raf = requestAnimationFrame(draw);
    }

    async function start() {
      let denied = false;
      if (askFirst) {   // iPhone and iPad ask before giving motion data
        try { denied = await DeviceOrientationEvent.requestPermission() !== 'granted'; } catch { denied = true; }
      }
      on = true; heading = null; shown = null; lastRel = ''; samples = []; unsureSince = sureSince = 0;
      btn.setAttribute('aria-checked', 'true');
      $('compass').classList.add('phone-on');
      $('facing').hidden = false;
      $('relWind').textContent = ''; $('facingDir').textContent = 'Finding north…';
      // Android gives a north-based reading; iPhone adds webkitCompassHeading to the ordinary event.
      addEventListener('deviceorientationabsolute', onAbsolute);
      addEventListener('deviceorientation', onIos);
      waitTimer = setTimeout(() => {
        if (on && heading === null) {
          stop();
          fail(denied ? 'Motion access was not allowed, so Zephyr can’t read the compass.' : 'No compass reading from this device.');
        }
      }, 3000);
    }
    function stop() {
      if (!on) return;
      on = false;
      clearTimeout(waitTimer);
      cancelAnimationFrame(raf); raf = 0;
      removeEventListener('deviceorientation', onIos);
      removeEventListener('deviceorientationabsolute', onAbsolute);
      btn.setAttribute('aria-checked', 'false');
      $('rose').removeAttribute('transform');
      document.querySelectorAll('#rose .card').forEach(t => t.removeAttribute('transform'));
      $('compass').classList.remove('phone-on'); $('facing').hidden = true; $('calTip').hidden = true;
    }
    function fail(msg) {
      const m = $('phoneMsg');
      m.textContent = msg; m.hidden = false;
      setTimeout(() => { m.hidden = true; }, 6000);
    }

    return {
      init() {
        // Phones and tablets only: a desktop has no compass.
        if (!matchMedia('(pointer:coarse)').matches || !('DeviceOrientationEvent' in window)) return;
        box.hidden = false;
        btn.addEventListener('click', () => (on ? stop() : start()));
        // Leaving the page (or the app going to the background) turns it off to save battery.
        document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
        addEventListener('pagehide', stop);
      },
      setWind(from, kmh) {
        windFrom = from; windKmh = kmh;
        if (on && shown !== null) { lastRel = ''; if (!raf) raf = requestAnimationFrame(draw); }
      },
    };
  })();

  // ---------- compass ticks ----------
  (() => {
    const g = $('ticks');
    let out = '';
    for (let a = 0; a < 360; a += 5) {
      const major = a % 30 === 0, r1 = 119, r2 = major ? 107 : 113;
      const rad = (a - 90) * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      out += `<line class="${major ? 'major' : ''}" x1="${(150 + r1 * c).toFixed(1)}" y1="${(150 + r1 * s).toFixed(1)}" x2="${(150 + r2 * c).toFixed(1)}" y2="${(150 + r2 * s).toFixed(1)}"/>`;
    }
    g.innerHTML = out;
  })();

  // ---------- data ----------
  // Uses the same 30-minute cache as the map (see data.js), so a spot opened from the map
  // costs no extra request. The cached record is turned into the shape render() expects:
  // local-time ISO strings and the 24 hours starting from this hour.
  function adapt(rec) {
    const off = rec.utc_offset_seconds, iso = t => new Date((t + off) * 1000).toISOString().slice(0, 16);
    const from = Math.max(0, rec.hourly.time.indexOf(WeatherData.hourStart()));
    const take = arr => arr.slice(from, from + 24);
    return {
      at: rec.at,   // when the data was fetched, for "Updated 5 min ago"
      timezone: rec.timezone,
      current: { ...rec.current, time: iso(rec.current.time) },
      hourly: {
        time: take(rec.hourly.time).map(iso),
        wind_speed_10m: take(rec.hourly.wind_speed_10m),
        wind_gusts_10m: take(rec.hourly.wind_gusts_10m),
        wind_direction_10m: take(rec.hourly.wind_direction_10m),
        temperature_2m: take(rec.hourly.temperature_2m || []),
      },
    };
  }
  let limitTimer = 0;
  async function loadWeather() {
    const p = state.place;
    $('place').textContent = p.name;
    const cached = WeatherData.cachedSpot(p.lat, p.lon);
    if (!cached) setStatus(WeatherData.blocked() ? WeatherData.limitMessage() : 'Loading wind data…', !!WeatherData.blocked());
    try {
      state.data = adapt(await WeatherData.spot(p.lat, p.lon));
      Units.setRegion(Units.regionFromTimezone(state.data.timezone));   // this place decides automatic units
      state.units = Units.current();
      setStatus('');
      render();
    } catch (e) {
      if (e instanceof WeatherData.LimitError) {
        setStatus(WeatherData.limitMessage(), true);
        clearTimeout(limitTimer);
        limitTimer = setTimeout(loadWeather, Math.min(e.until - Date.now() + 1500, 2 ** 31 - 1));
      } else {
        setStatus('Could not load wind data. Check your connection and try again.', true);
      }
    }
  }

  // ---------- "Updated 5 min ago" and the sky for the hour at the place ----------
  function renderUpdated() {
    const d = state.data;
    if (!d) return;
    const min = Math.floor((Date.now() - d.at) / 60e3);
    const ago = !d.at ? '' : min < 1 ? 'Updated just now' : min < 60 ? `Updated ${min} min ago` : `Updated ${Math.floor(min / 60)} hr ago`;
    const p = state.place;
    $('updated').textContent = [ago, p.detail && p.detail !== p.name ? p.detail : ''].filter(Boolean).join(' · ');
  }
  setInterval(() => { if (!document.hidden) renderUpdated(); }, 30e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderUpdated(); });
  function setTimeOfDay(hour) {
    document.documentElement.dataset.tod = hour >= 5 && hour < 10 ? 'morning' : hour >= 10 && hour < 17 ? 'day'
      : hour >= 17 && hour < 20 ? 'evening' : 'night';
  }

  // ---------- render ----------
  function render() {
    const d = state.data;
    if (!d) return;
    const c = d.current, su = SPEED[state.units.speed].label, tu = TEMP[state.units.temp].label;
    const p = state.place;

    $('place').textContent = p.name;
    renderUpdated();
    setTimeOfDay(+c.time.slice(11, 13));
    const bf = beaufort(c.wind_speed_10m);
    $('beaufort').textContent = `${BF_NAME[bf]} · Beaufort ${bf}`;

    // Stat cards (the wind speed itself is in the compass)
    const gustOver = spd(c.wind_gusts_10m) - spd(c.wind_speed_10m);
    $('sGust').textContent = spd(c.wind_gusts_10m);
    $('sGustSub').textContent = gustOver > 0 ? `${+gustOver.toFixed(1)} ${su} above the wind` : 'Same as the wind';
    $('sDir').textContent = cardinal(c.wind_direction_10m);
    $('sDeg').textContent = Math.round(c.wind_direction_10m) + '°';
    $('sDirSub').textContent = `From the ${cardinal(c.wind_direction_10m)}, blowing ${cardinal((c.wind_direction_10m + 180) % 360)}`;
    $('sTemp').textContent = tmp(c.temperature_2m);
    const temps = d.hourly.temperature_2m.filter(Number.isFinite);
    $('sTempSub').textContent = temps.length ? `Next 24 h: ${tmp(Math.min(...temps))}–${tmp(Math.max(...temps))}${tu}` : '';
    $('sFeel').textContent = tmp(c.apparent_temperature);
    const feelDiff = tmp(c.apparent_temperature) - tmp(c.temperature_2m);
    $('sFeelSub').textContent = Math.abs(feelDiff) < 2 ? 'About the same as the air'
      : feelDiff < 0 ? (c.wind_speed_10m >= 10 ? 'Colder in the wind' : 'Feels colder') : 'Feels warmer';
    $('sHum').textContent = Math.round(c.relative_humidity_2m);
    const hum = c.relative_humidity_2m;
    $('sHumSub').textContent = hum < 30 ? 'Dry' : hum < 60 ? 'Comfortable' : hum < 80 ? 'Humid' : 'Very humid';
    document.querySelectorAll('[data-u=speed]').forEach(el => el.textContent = su);
    document.querySelectorAll('[data-u=temp]').forEach(el => el.textContent = tu);

    // Dial: arrow points where the wind blows TO (from-direction + 180).
    $('dialSpeed').textContent = spd(c.wind_speed_10m);
    $('dialUnit').textContent = su;
    const target = (c.wind_direction_10m + 180) % 360;
    if (state.arrowAngle === null) state.arrowAngle = target;
    else {                                 // turn the short way round
      const delta = ((target - state.arrowAngle) % 360 + 540) % 360 - 180;
      state.arrowAngle += delta;
    }
    $('arrow').style.transform = `rotate(${state.arrowAngle}deg)`;
    $('compass').setAttribute('aria-label',
      `Wind from ${cardinal(c.wind_direction_10m)} at ${spd(c.wind_speed_10m)} ${su}, blowing toward ${cardinal(target)}`);
    Phone.setWind(c.wind_direction_10m, c.wind_speed_10m);

    // Hourly summary
    const h = d.hourly;
    let iMax = 0;
    h.wind_gusts_10m.forEach((g, i) => { if (g > h.wind_gusts_10m[iMax]) iMax = i; });
    const avg = h.wind_speed_10m.reduce((a, b) => a + b, 0) / h.wind_speed_10m.length;
    const tomorrow = h.time[iMax].slice(0, 10) !== c.time.slice(0, 10) ? ' tomorrow' : '';
    $('sPeak').textContent = spd(h.wind_gusts_10m[iMax]);
    $('sPeakSub').textContent = `Around ${hourLabel(h.time[iMax])}${tomorrow}`;
    $('hourSummary').textContent = `Average wind ${spd(avg)} ${su}. Arrows show where the wind blows.`;

    drawChart();
  }

  // Arrow-shaped point marker for the chart, drawn pointing up, rotated per point.
  function arrowMarker(color, n) {
    const r = window.devicePixelRatio || 1;
    const cv = document.createElement('canvas');
    cv.width = cv.height = n * r;
    cv.style.width = cv.style.height = n + 'px';
    const x = cv.getContext('2d');
    x.scale(r * n / 18, r * n / 18);
    x.fillStyle = color;
    x.beginPath();
    x.moveTo(9, 1); x.lineTo(16, 14); x.lineTo(9, 10.5); x.lineTo(2, 14); x.closePath();
    x.fill();
    return cv;
  }

  function drawChart() {
    const d = state.data, cv = $('chart');
    if (!d) return;
    if (typeof Chart === 'undefined') {
      cv.parentElement.innerHTML = '<div class="nochart">The chart library could not load. Check your connection and reload.</div>';
      return;
    }
    const h = d.hourly, su = SPEED[state.units.speed].label;
    const sky = cssVar('--sky'), gust = cssVar('--gust'), ink = cssVar('--muted'), line = cssVar('--line');
    const narrow = cv.parentElement.clientWidth < 520;
    const marker = arrowMarker(sky, narrow ? 13 : 18);
    const labels = h.time.map(hourLabel);
    const speeds = h.wind_speed_10m.map(spd), gusts = h.wind_gusts_10m.map(spd);

    if (chart) chart.destroy();
    chart = new Chart(cv, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Wind', data: speeds, borderColor: sky, borderWidth: 3, tension: .35,
            fill: true, backgroundColor: withAlpha(sky, .13),
            pointStyle: marker, pointHoverRadius: narrow ? 8 : 11,
            pointRadius: ctx => (narrow && ctx.dataIndex % 2 ? 0 : narrow ? 7 : 9),
            rotation: ctx => (h.wind_direction_10m[ctx.dataIndex] + 180) % 360,
          },
          {
            label: 'Gusts', data: gusts, borderColor: gust, borderWidth: 2, borderDash: [6, 5],
            tension: .35, pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: gust, fill: false,
          },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 10, right: 6 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y} ${su}`,
              footer: items => `From ${cardinal(h.wind_direction_10m[items[0].dataIndex])} (${Math.round(h.wind_direction_10m[items[0].dataIndex])}°)`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false }, border: { color: line },
            ticks: { color: ink, maxRotation: 0, autoSkip: true, maxTicksLimit: narrow ? 5 : 9, font: { family: 'Barlow', size: 13 } },
          },
          y: {
            beginAtZero: true, grid: { color: line }, border: { display: false },
            title: { display: !narrow, text: su, color: ink, font: { family: 'Barlow', size: 13 } },
            ticks: { color: ink, maxTicksLimit: 6, font: { family: 'Barlow', size: 13 } },
          },
        },
      },
    });
  }

  // ---------- units ----------
  // Chosen in the Settings screen (gear icon, settings.js).
  Units.onChange(() => { state.units = Units.current(); render(); });

  // ---------- place selection ----------
  function choosePlace(p) {
    state.place = p;
    store.set('place', p);
    loadWeather();
  }

  // ---------- search ----------
  const q = $('q'), list = $('results');
  let found = [], active = -1, timer = 0, seq = 0;

  function closeResults() {
    list.hidden = true; q.setAttribute('aria-expanded', 'false'); active = -1;
  }
  function showResults(items) {
    found = items; active = -1;
    list.replaceChildren();
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'empty'; li.textContent = 'No places found';
      list.append(li);
    }
    items.forEach((r, i) => {   // one line each, e.g. "Newark, New Jersey, US"
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'option'); b.dataset.i = i;
      b.textContent = r.label;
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
      if (my === seq) setStatus('City search failed. Check your connection.', true);
    }
  }
  function pick(i) {
    const r = found[i]; if (!r) return;
    q.value = ''; closeResults(); q.blur();
    Units.setRegion(Units.regionFromCountry(r.country_code));
    choosePlace({ name: r.name, detail: [r.admin1, r.country].filter(Boolean).join(', '), lat: +r.latitude.toFixed(3), lon: +r.longitude.toFixed(3) });
  }

  q.addEventListener('input', () => {
    clearTimeout(timer);
    const t = q.value.trim();
    if (t.length < 2) { closeResults(); return; }
    timer = setTimeout(() => search(t), 300);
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
  list.addEventListener('click', e => {
    const b = e.target.closest('button'); if (b) pick(+b.dataset.i);
  });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) closeResults(); });

  // ---------- geolocation ----------
  $('locate').addEventListener('click', () => {
    const btn = $('locate');
    if (!('geolocation' in navigator)) { setStatus('Your browser does not support location.', true); return; }
    btn.disabled = true;
    setStatus('Finding your location…');
    navigator.geolocation.getCurrentPosition(pos => {
      btn.disabled = false;
      const { latitude: lat, longitude: lon } = pos.coords;
      choosePlace({
        name: 'Your location',
        detail: `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`,
        lat: +lat.toFixed(3), lon: +lon.toFixed(3),
      });
    }, err => {
      btn.disabled = false;
      setStatus(err.code === 1
        ? 'Location access was denied. Allow it in your browser settings, or search for a city.'
        : 'Could not get your location. Try again or search for a city.', true);
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  });

  // ---------- theme & resize ----------
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  darkQuery.addEventListener('change', drawChart);
  const themeObserver = new MutationObserver(drawChart);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  let lastNarrow = null;
  const sizeObserver = new ResizeObserver(() => {
    const n = $('chart')?.parentElement?.clientWidth < 520;
    if (lastNarrow !== null && n !== lastNarrow) drawChart();
    lastNarrow = n;
  });
  sizeObserver.observe(document.querySelector('.fig'));

  Phone.init();

  // Refresh every 10 minutes while the page is open.
  // Every 5 minutes: free if the cached forecast is under 30 minutes old, one request otherwise.
  setInterval(() => { if (!document.hidden) loadWeather(); }, 5 * 60 * 1000);

  loadWeather();
}
