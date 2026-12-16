// Zephyr's one Settings screen, shared by every page and opened from the gear icon.
// Units are saved on this device (see units.js), and inside the Android app they also set the
// unit used by wind alerts, the Now Bar and notifications.
window.Settings = (() => {
  const SPEEDS = [['auto', 'Auto'], ['mph', 'mph'], ['kmh', 'km/h'], ['kn', 'knots'], ['ms', 'm/s']];
  const TEMPS = [['auto', 'Auto'], ['f', '°F'], ['c', '°C']];
  const LABEL = { mph: 'mph', kmh: 'km/h', kn: 'knots', ms: 'm/s', f: '°F', c: '°C' };
  const inApp = !!window.Capacitor?.isPluginAvailable?.('ZephyrAlerts');
  let dlg = null, opener = null;

  const seg = (id, label, opts) => `
    <p class="zs-label" id="${id}Label">${label}</p>
    <div class="zs-seg" id="${id}" role="group" aria-labelledby="${id}Label">
      ${opts.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="false">${t}</button>`).join('')}
    </div>`;

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'zs';
    dlg.setAttribute('aria-labelledby', 'zsTitle');
    dlg.innerHTML = `
      <div class="zs-card">
        <header class="zs-head">
          <h2 id="zsTitle">Settings</h2>
          <button type="button" class="zs-close" aria-label="Close settings">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
          </button>
        </header>
        <section class="zs-group" aria-labelledby="zsUnits">
          <h3 id="zsUnits">Units</h3>
          ${seg('zsSpeed', 'Wind speed', SPEEDS)}
          ${seg('zsTemp', 'Temperature', TEMPS)}
          <p class="zs-note" id="zsNote"></p>
        </section>
        <p class="zs-foot">Saved on this device and used on every page${inApp ? ', and for wind alerts, the Now Bar and notifications' : ''}.</p>
      </div>`;
    document.body.append(dlg);
    dlg.querySelector('.zs-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });   // tap outside the card
    dlg.addEventListener('close', () => { opener?.focus(); opener = null; });
    const pick = kind => e => { const b = e.target.closest('button[data-v]'); if (b) Units.choose(kind, b.dataset.v); };
    dlg.querySelector('#zsSpeed').addEventListener('click', pick('speed'));
    dlg.querySelector('#zsTemp').addEventListener('click', pick('temp'));
    Units.onChange(sync);
  }

  function sync() {
    if (!dlg) return;
    const cur = Units.current();
    for (const [kind, id] of [['speed', '#zsSpeed'], ['temp', '#zsTemp']]) {
      const v = Units.isAuto(kind) ? 'auto' : cur[kind];
      dlg.querySelectorAll(`${id} button`).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v));
    }
    const auto = Units.isAuto('speed') || Units.isAuto('temp');
    dlg.querySelector('#zsNote').textContent = (auto
      ? 'Auto uses mph and °F in the US, km/h and °C elsewhere, depending on the place shown. '
      : '') + `Now showing ${LABEL[cur.speed]} and ${LABEL[cur.temp]}.`;
  }

  function open(from) {
    if (!dlg) build();
    opener = from || document.activeElement;
    sync();
    dlg.showModal();
    dlg.querySelector('[aria-pressed=true]')?.focus();
  }

  // Any gear button on the page opens it.
  document.querySelectorAll('[data-open-settings]').forEach(b => b.addEventListener('click', () => open(b)));
  return { open, isOpen: () => !!dlg?.open };
})();
