// Shared unit choice for the map and compass pages.
// Automatic: mph and °F for places in the US (and its territories), km/h and °C elsewhere.
// Picking a unit in Settings (settings.js) overrides that everywhere and is saved on this device.
window.Units = (() => {
  const KEY = 'wt.unitChoice';
  const AUTO = { speed: 'auto', temp: 'auto' };

  // IANA time zones in the US and its territories, as Open-Meteo reports them for a location.
  const US_ZONES = new Set([
    'America/New_York', 'America/Detroit', 'America/Chicago', 'America/Menominee', 'America/Denver', 'America/Boise',
    'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'America/Juneau', 'America/Sitka',
    'America/Metlakatla', 'America/Yakutat', 'America/Nome', 'America/Adak', 'Pacific/Honolulu',
    'America/Puerto_Rico', 'America/St_Thomas', 'Pacific/Guam', 'Pacific/Saipan', 'Pacific/Pago_Pago',
    'US/Eastern', 'US/Central', 'US/Mountain', 'US/Pacific', 'US/Alaska', 'US/Hawaii', 'US/Arizona',
  ]);
  const US_PREFIXES = ['America/Indiana/', 'America/Kentucky/', 'America/North_Dakota/'];
  const US_CODES = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'UM']);

  // 'us' or 'intl'; null means "can't tell" (open ocean reports GMT / Etc/GMT+5 and the like).
  function regionFromTimezone(tz) {
    if (!tz || /^(GMT|UTC|Etc\/)/.test(tz)) return null;
    return US_ZONES.has(tz) || US_PREFIXES.some(p => tz.startsWith(p)) ? 'us' : 'intl';
  }
  function regionFromCountry(code) {
    if (!code) return null;
    return US_CODES.has(String(code).toUpperCase()) ? 'us' : 'intl';
  }

  function load() {
    try {
      localStorage.removeItem('wt.units');   // old setting, saved on every toggle; replaced by this
      const v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (v && typeof v === 'object') return { speed: v.speed || 'auto', temp: v.temp || 'auto' };
    } catch {}
    return { ...AUTO };
  }
  function save() {
    try {
      if (choice.speed === 'auto' && choice.temp === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, JSON.stringify(choice));
    } catch {}
  }

  let choice = load();
  // Inside the Zephyr Android app: alerts, the Now Bar and notifications use the same wind unit.
  function toApp() {
    const app = window.Capacitor?.isPluginAvailable?.('ZephyrAlerts') ? window.Capacitor.Plugins.ZephyrAlerts : null;
    app?.setUnits?.({ speed: choice.speed })?.catch?.(() => {});   // older app versions don't have it
  }
  toApp();
  // Until a place is known, guess from this device's own time zone.
  let region = regionFromTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone) || 'intl';
  const listeners = [];
  const notify = () => listeners.forEach(fn => fn());

  // Another tab in this browser changed the choice: follow it.
  addEventListener('storage', e => {
    if (e.key === KEY || e.key === null) { choice = load(); notify(); }
  });

  return {
    current() {
      return {
        speed: choice.speed === 'auto' ? (region === 'us' ? 'mph' : 'kmh') : choice.speed,
        temp: choice.temp === 'auto' ? (region === 'us' ? 'f' : 'c') : choice.temp,
      };
    },
    isAuto: kind => (kind ? choice[kind] === 'auto' : choice.speed === 'auto' && choice.temp === 'auto'),
    region: () => region,
    choose(kind, value) { choice[kind] = value; save(); toApp(); notify(); },
    useAuto() { choice = { ...AUTO }; save(); toApp(); notify(); },
    // Returns true when the region changed and automatic units now differ.
    setRegion(r) {
      if (!r || r === region) return false;
      region = r;
      if (choice.speed === 'auto' || choice.temp === 'auto') notify();
      return true;
    },
    regionFromTimezone,
    regionFromCountry,
    onChange(fn) { listeners.push(fn); },
    // One line describing where the units come from, for the note under the unit switch.
    describe() {
      if (choice.speed === 'auto' && choice.temp === 'auto') {
        return region === 'us' ? 'Automatic: US units for this location.' : 'Automatic: metric units for this location.';
      }
      return 'Your choice, saved in this browser.';
    },
  };
})();
