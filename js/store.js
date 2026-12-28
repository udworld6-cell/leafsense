// LeafSense data layer: date math, watering schedule, growth chart geometry
// and localStorage persistence. No DOM, no network.

export const KEYS = {
  plants: 'leafsense.plants.v1',
  settings: 'leafsense.settings.v1',
  lastScan: 'leafsense.lastScan.v1',
};

/* ------------------------------------------------------------------ */
/* Date helpers (all dates are local 'YYYY-MM-DD' strings)             */
/* ------------------------------------------------------------------ */

export function toDateOnly(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateOnly(iso) {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return d;
}

// Whole days from `fromISO` to `toISO` (positive when `toISO` is later).
export function daysBetween(fromISO, toISO) {
  const a = parseDateOnly(fromISO), b = parseDateOnly(toISO);
  if (!a || !b) return NaN;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function addDays(iso, n) {
  const d = parseDateOnly(iso);
  if (!d) return null;
  d.setDate(d.getDate() + Number(n));
  return toDateOnly(d);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatShortDate(iso) {
  const d = parseDateOnly(iso);
  if (!d) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function formatLongDate(iso) {
  const d = parseDateOnly(iso);
  if (!d) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/* ------------------------------------------------------------------ */
/* Watering schedule                                                   */
/* ------------------------------------------------------------------ */

export function wateringStatus(plant, todayISO = toDateOnly()) {
  const interval = Math.min(60, Math.max(1, Math.round(Number(plant && plant.intervalDays) || 7)));
  const last = plant && parseDateOnly(plant.lastWatered) ? plant.lastWatered : null;
  if (!last) {
    return { state: 'never', interval, daysSince: null, dueIn: null, dueDate: null, text: 'No watering logged yet' };
  }
  const daysSince = daysBetween(last, todayISO);
  const dueIn = interval - daysSince;
  const dueDate = addDays(last, interval);
  const state = dueIn < 0 ? 'overdue' : dueIn === 0 ? 'due' : 'ok';
  let text;
  if (state === 'overdue') text = `Give water now · ${-dueIn} day${dueIn === -1 ? '' : 's'} late`;
  else if (state === 'due') text = 'Give water today';
  else text = `Next water in ${dueIn} day${dueIn === 1 ? '' : 's'}`;
  return { state, interval, daysSince, dueIn, dueDate, text };
}

// Overdue (most late first) -> due today -> later -> never watered.
export function sortByUrgency(plants, todayISO = toDateOnly()) {
  const rank = { overdue: 0, due: 1, ok: 2, never: 3 };
  return (plants || [])
    .map((p) => ({ plant: p, status: wateringStatus(p, todayISO) }))
    .sort((a, b) => {
      const d = rank[a.status.state] - rank[b.status.state];
      if (d !== 0) return d;
      const ai = a.status.dueIn === null ? Infinity : a.status.dueIn;
      const bi = b.status.dueIn === null ? Infinity : b.status.dueIn;
      if (ai !== bi) return ai - bi;
      return String(a.plant.name).localeCompare(String(b.plant.name));
    });
}

/* ------------------------------------------------------------------ */
/* Growth chart geometry (pure numbers -> an SVG line chart)           */
/* ------------------------------------------------------------------ */

function round2(n) { return Math.round(n * 100) / 100; }

export function growthStats(entries) {
  const pts = cleanGrowth(entries);
  if (!pts.length) return { count: 0, first: null, latest: null, delta: null, min: null, max: null };
  const values = pts.map((p) => p.heightCm);
  const first = values[0], latest = values[values.length - 1];
  return {
    count: pts.length,
    first,
    latest,
    delta: round2(latest - first),
    min: Math.min(...values),
    max: Math.max(...values),
    firstDate: pts[0].date,
    lastDate: pts[pts.length - 1].date,
  };
}

function cleanGrowth(entries) {
  return (entries || [])
    .filter((e) => e && Number.isFinite(Number(e.heightCm)) && Number(e.heightCm) > 0 && parseDateOnly(e.date))
    .map((e) => ({ ...e, heightCm: Number(e.heightCm), _t: parseDateOnly(e.date).getTime() }))
    .sort((a, b) => a._t - b._t || String(a.id).localeCompare(String(b.id)));
}

export function chartGeometry(entries, opts = {}) {
  const width = opts.width || 340;
  const height = opts.height || 190;
  const padL = 52, padR = 18, padT = 14, padB = 28;
  const pts = cleanGrowth(entries);
  if (!pts.length) {
    return { empty: true, width, height, points: '', dots: [], yTicks: [], xLabels: [], padL, padR, padT, padB };
  }
  const values = pts.map((p) => p.heightCm);
  let min = Math.min(...values), max = Math.max(...values);
  if (min === max) {
    const p = Math.max(1, Math.abs(min) * 0.15);
    min = Math.max(0, min - p);
    max = max + p;
  } else {
    const p = (max - min) * 0.12;
    min = Math.max(0, min - p);
    max = max + p;
  }
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const xAt = (i) => (pts.length === 1 ? padL + innerW / 2 : padL + (innerW * i) / (pts.length - 1));
  const yAt = (v) => padT + ((max - v) / (max - min)) * innerH;

  const dots = pts.map((p, i) => ({
    x: round2(xAt(i)),
    y: round2(yAt(p.heightCm)),
    date: p.date,
    heightCm: p.heightCm,
    note: p.note || '',
  }));
  const points = dots.map((d) => `${d.x},${d.y}`).join(' ');

  const yTicks = [0, 0.5, 1].map((f) => {
    const value = round2(max - (max - min) * f);
    return { value, label: formatHeight(value), y: round2(yAt(value)) };
  });

  const xLabels = [];
  if (pts.length === 1) {
    xLabels.push({ x: round2(xAt(0)), label: formatShortDate(pts[0].date) });
  } else {
    xLabels.push({ x: round2(padL), label: formatShortDate(pts[0].date) });
    if (pts.length > 2) {
      const mid = Math.floor((pts.length - 1) / 2);
      if (mid > 0 && mid < pts.length - 1) xLabels.push({ x: round2(xAt(mid)), label: formatShortDate(pts[mid].date) });
    }
    xLabels.push({ x: round2(width - padR), label: formatShortDate(pts[pts.length - 1].date) });
  }
  return { empty: false, width, height, points, dots, yTicks, xLabels, padL, padR, padT, padB, min, max, innerW, innerH };
}

export function formatHeight(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1)) + ' cm';
}

/* ------------------------------------------------------------------ */
/* Store (localStorage with an injectable storage for tests)           */
/* ------------------------------------------------------------------ */

export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function makeId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function normalizeGrowth(entry) {
  const heightCm = Number(entry.heightCm);
  if (!parseDateOnly(entry.date) || !Number.isFinite(heightCm) || heightCm <= 0 || heightCm > 10000) return null;
  return {
    id: entry.id || makeId(),
    date: entry.date,
    heightCm: Math.round(heightCm * 10) / 10,
    note: String(entry.note || '').slice(0, 200),
  };
}

export function createStore(storage) {
  const store = storage || globalThis.localStorage;

  function read(key, fallback) {
    try {
      const raw = store.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      return JSON.parse(raw);
    } catch (_e) {
      return fallback;
    }
  }

  function write(key, value) {
    store.setItem(key, JSON.stringify(value)); // may throw QuotaExceededError
  }

  function getPlants() {
    const list = read(KEYS.plants, []);
    if (!Array.isArray(list)) return [];
    return list.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string').map((p) => ({
      id: p.id,
      name: p.name,
      careId: p.careId || '',
      photo: typeof p.photo === 'string' ? p.photo : '',
      intervalDays: Math.min(60, Math.max(1, Math.round(Number(p.intervalDays) || 7))),
      lastWatered: parseDateOnly(p.lastWatered) ? p.lastWatered : null,
      createdAt: p.createdAt || '',
      growth: Array.isArray(p.growth) ? p.growth.map(normalizeGrowth).filter(Boolean) : [],
    }));
  }

  function savePlants(list) {
    write(KEYS.plants, list);
    return list;
  }

  function getPlant(id) {
    return getPlants().find((p) => p.id === id) || null;
  }

  function addPlant(data) {
    const name = String((data && data.name) || '').trim().slice(0, 40);
    if (!name) throw new Error('Plant name is required.');
    const plant = {
      id: makeId(),
      name,
      careId: data.careId || '',
      photo: typeof data.photo === 'string' ? data.photo : '',
      intervalDays: Math.min(60, Math.max(1, Math.round(Number(data.intervalDays) || 7))),
      lastWatered: parseDateOnly(data.lastWatered) ? data.lastWatered : null,
      createdAt: toDateOnly(new Date()),
      growth: [],
    };
    const list = getPlants();
    list.push(plant);
    savePlants(list);
    return plant;
  }

  function updatePlant(id, patch) {
    const list = getPlants();
    const i = list.findIndex((p) => p.id === id);
    if (i === -1) return null;
    const p = list[i];
    if (patch.name !== undefined) {
      const name = String(patch.name).trim().slice(0, 40);
      if (name) p.name = name;
    }
    if (patch.careId !== undefined) p.careId = patch.careId || '';
    if (patch.photo !== undefined) p.photo = patch.photo || '';
    if (patch.intervalDays !== undefined) p.intervalDays = Math.min(60, Math.max(1, Math.round(Number(patch.intervalDays) || p.intervalDays)));
    if (patch.lastWatered !== undefined) p.lastWatered = parseDateOnly(patch.lastWatered) ? patch.lastWatered : null;
    list[i] = p;
    savePlants(list);
    return p;
  }

  function deletePlant(id) {
    const list = getPlants();
    const next = list.filter((p) => p.id !== id);
    savePlants(next);
    return next.length !== list.length;
  }

  function waterPlant(id, dateISO = toDateOnly()) {
    const date = parseDateOnly(dateISO) ? dateISO : toDateOnly();
    return updatePlant(id, { lastWatered: date });
  }

  function addGrowth(plantId, entry) {
    const g = normalizeGrowth(entry);
    if (!g) throw new Error('Add a valid date and a height in cm.');
    const list = getPlants();
    const plant = list.find((p) => p.id === plantId);
    if (!plant) return null;
    plant.growth.push(g);
    plant.growth.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    savePlants(list);
    return g;
  }

  function deleteGrowth(plantId, entryId) {
    const list = getPlants();
    const plant = list.find((p) => p.id === plantId);
    if (!plant) return false;
    const before = plant.growth.length;
    plant.growth = plant.growth.filter((g) => g.id !== entryId);
    if (plant.growth.length === before) return false;
    savePlants(list);
    return true;
  }

  function getSettings() {
    const s = read(KEYS.settings, {});
    return { theme: s && s.theme === 'light' ? 'light' : s && s.theme === 'dark' ? 'dark' : '' };
  }

  function saveSettings(patch) {
    const next = { ...getSettings(), ...patch };
    write(KEYS.settings, next);
    return next;
  }

  return {
    getPlants, savePlants, getPlant, addPlant, updatePlant, deletePlant,
    waterPlant, addGrowth, deleteGrowth, getSettings, saveSettings,
  };
}
