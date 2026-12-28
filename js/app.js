// LeafSense app: UI + scan flow. All work happens in this tab.

import {
  analyzeImageData, DIAGNOSES, CARE_PLANTS, findCarePlant, searchCarePlants, buildCarePlan,
} from './core.js';
import {
  createStore, memoryStorage, toDateOnly, formatLongDate, wateringStatus, sortByUrgency,
  chartGeometry, growthStats, formatHeight,
} from './store.js';

/* ------------------------------ helpers ------------------------------ */

const $ = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

function svg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
  return el;
}

let toastTimer = null;
function toast(message) {
  const t = $('toast');
  t.textContent = message;
  t.hidden = false;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; t.classList.remove('show'); }, 2600);
}

/* ------------------------------- store ------------------------------- */

let store;
try {
  store = createStore(window.localStorage);
} catch (_e) {
  store = createStore(memoryStorage());
}
let plants = [];
let swReady = false;

function refreshPlants() {
  plants = store.getPlants();
  const today = toDateOnly();
  const dueCount = sortByUrgency(plants, today).filter((x) => x.status.state === 'overdue' || x.status.state === 'due').length;
  const badge = $('dueBadge');
  badge.hidden = dueCount === 0;
  badge.textContent = dueCount > 9 ? '9+' : String(dueCount);
}

/* ------------------------------- theme ------------------------------- */

const THEME_KEY = 'leafsense.settings.v1';
const root = document.documentElement;
const themeBtn = $('themeToggle');

function applyTheme(theme) {
  root.dataset.theme = theme;
  themeBtn.textContent = theme === 'dark' ? '🌙' : '☀️';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#07130f' : '#eef5e8');
}
function initTheme() {
  let saved = '';
  try { saved = JSON.parse(localStorage.getItem(THEME_KEY) || '{}').theme || ''; } catch (_e) { saved = ''; }
  if (!saved) saved = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  applyTheme(saved);
}
themeBtn.addEventListener('click', () => {
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try {
    const prev = JSON.parse(localStorage.getItem(THEME_KEY) || '{}');
    localStorage.setItem(THEME_KEY, JSON.stringify({ ...prev, theme: next }));
  } catch (_e) { /* private mode: theme is not saved */ }
});

/* --------------------------- network + PWA --------------------------- */

function updateNet() {
  const on = navigator.onLine;
  $('netPill').classList.toggle('offline', !on);
  $('netPill').classList.toggle('ready', swReady);
  $('netText').textContent = swReady ? (on ? 'Offline ready' : 'Offline · works') : (on ? 'Online' : 'Offline');
  $('netPill').title = swReady ? 'The app is cached and works without internet.' : 'Network status';
}
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);

let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  try { await installEvent.userChoice; } catch (_e) { /* ignore */ }
  installEvent = null;
  $('installBtn').hidden = true;
});
window.addEventListener('appinstalled', () => {
  $('installBtn').hidden = true;
  toast('LeafSense installed. It now works offline.');
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      swReady = true;
      updateNet();
      return navigator.serviceWorker.ready.then(() => reg).catch(() => reg);
    }).catch(() => { swReady = false; updateNet(); });
  });
}

/* ----------------------------- image utils ---------------------------- */

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type || '')) { reject(new Error('not-image')); return; }
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('read-failed'));
    fr.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('decode-failed'));
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

function drawImage(img, maxSide) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  if (!w0 || !h0) throw new Error('empty-image');
  const scale = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale)), hh = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = hh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, hh);
  ctx.drawImage(img, 0, 0, w, hh);
  return { canvas, ctx, w, h: hh };
}

function imageDataForAnalysis(img) {
  const { ctx, w, h: hh } = drawImage(img, 560);
  return ctx.getImageData(0, 0, w, hh);
}

function imageToDataUrl(img, maxSide, quality) {
  const { canvas } = drawImage(img, maxSide);
  return canvas.toDataURL('image/jpeg', quality);
}

/* ------------------------------- router ------------------------------- */

const VIEWS = ['view-scan', 'view-plants', 'view-plant', 'view-care'];

function currentRoute() {
  const hash = location.hash.replace(/^#/, '');
  if (hash.startsWith('plant/')) return { name: 'plant', id: decodeURIComponent(hash.slice(6)) };
  if (hash === 'plants' || hash === 'care' || hash === 'scan') return { name: hash };
  return { name: 'scan' };
}

function renderRoute() {
  const route = currentRoute();
  let viewId = 'view-' + route.name;
  if (route.name === 'plant') {
    const plant = store.getPlant(route.id);
    if (!plant) { location.replace('#plants'); return; }
    renderPlantDetail(plant);
  } else if (route.name === 'plants') {
    renderPlants();
  } else if (route.name === 'care') {
    renderCare();
  }
  for (const id of VIEWS) $(id).hidden = id !== viewId;
  const activeTab = route.name === 'plant' ? 'plants' : route.name;
  document.querySelectorAll('.tab[data-tab]').forEach((tab) => {
    const on = tab.dataset.tab === activeTab;
    tab.classList.toggle('active', on);
    if (on) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', renderRoute);

/* -------------------------------- scan -------------------------------- */

const scan = { dataUrl: '', thumb: '', imageData: null, analysis: null, plantId: '' };

function showScanError(message) {
  const el = $('scanError');
  el.textContent = message || '';
  el.hidden = !message;
}

async function handleFile(file) {
  if (!file) return;
  showScanError('');
  try {
    const img = await fileToImage(file);
    const imageData = imageDataForAnalysis(img);
    scan.imageData = imageData;
    scan.dataUrl = imageToDataUrl(img, 900, 0.82);
    scan.thumb = imageToDataUrl(img, 320, 0.7);
    scan.analysis = null;
    const preview = $('scanPreview');
    preview.src = scan.dataUrl;
    preview.hidden = false;
    $('dzEmpty').hidden = true;
    $('analyzeBtn').disabled = false;
    $('analyzeBtn').textContent = 'Analyze leaf';
    $('resultCard').hidden = true;
  } catch (_e) {
    showScanError('Could not read this image. Try a JPEG or PNG photo, or take a new photo with the camera button.');
  }
}

function resetScan() {
  scan.dataUrl = ''; scan.thumb = ''; scan.imageData = null; scan.analysis = null;
  $('scanPreview').hidden = true;
  $('scanPreview').removeAttribute('src');
  $('dzEmpty').hidden = false;
  $('analyzeBtn').disabled = true;
  $('analyzeBtn').textContent = 'Analyze leaf';
  $('resultCard').hidden = true;
  $('cameraInput').value = '';
  $('fileInput').value = '';
  showScanError('');
}

function analyzeScan() {
  if (!scan.imageData) return;
  const btn = $('analyzeBtn');
  btn.disabled = true;
  btn.textContent = 'Reading pixels…';
  // Let the button repaint before the pixel loop starts.
  requestAnimationFrame(() => setTimeout(() => {
    try {
      scan.analysis = analyzeImageData(scan.imageData, 96);
    } catch (_e) {
      scan.analysis = { empty: true, reason: 'This photo could not be analysed. Try another photo.' };
    }
    btn.disabled = false;
    btn.textContent = 'Analyze again';
    renderResult();
  }, 20));
}

const RATIO_ROWS = [
  ['green', 'Healthy green'],
  ['yellow', 'Yellow (chlorosis)'],
  ['tan', 'Dry tan'],
  ['brown', 'Soft brown'],
  ['dark', 'Dark / black'],
];

function renderResult() {
  const card = $('resultCard');
  const a = scan.analysis;
  card.textContent = '';
  if (!a) { card.hidden = true; return; }
  card.hidden = false;
  card.dataset.tone = '';

  if (a.empty) {
    card.dataset.tone = 'neutral';
    card.append(
      h('div', { class: 'result-empty' },
        h('span', { class: 'result-emoji', 'aria-hidden': 'true' }, '🔎'),
        h('h2', { class: 'result-title' }, 'No clear leaf found'),
        h('p', { class: 'result-cause' }, a.reason),
        h('p', { class: 'muted' }, 'Try again with one leaf on a plain, light surface. Fill the frame with the leaf.'),
        h('div', { class: 'result-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: resetScan }, 'Choose another photo'))
      )
    );
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }

  const diag = DIAGNOSES[a.diagnosisId] || DIAGNOSES.healthy;
  const plan = buildCarePlan(a.diagnosisId, scan.plantId);
  const plant = plan.plant;
  card.dataset.tone = diag.tone;

  // Head + confidence
  const head = h('div', { class: 'result-head' },
    h('span', { class: 'result-emoji', 'aria-hidden': 'true' }, diag.emoji),
    h('div', { class: 'result-headtext' },
      h('p', { class: 'eyebrow' }, 'Diagnosis'),
      h('h2', { class: 'result-title' }, diag.title)
    )
  );

  const conf = h('div', { class: 'confidence' },
    h('div', { class: 'confidence-top' },
      h('span', {}, 'Confidence'),
      h('strong', {}, `${a.confidence}%`)
    ),
    h('div', { class: 'meter', role: 'img', 'aria-label': `Confidence ${a.confidence} percent` },
      h('span', { style: { width: `${a.confidence}%` } })
    )
  );

  const cause = h('div', { class: 'result-block' },
    h('h3', {}, 'What this means'),
    h('p', { class: 'result-cause' }, diag.cause)
  );

  // Color breakdown
  const bars = h('div', { class: 'ratio-bars' });
  for (const [key, label] of RATIO_ROWS) {
    const pct = a.percentages[key];
    bars.append(h('div', { class: 'ratio-row' },
      h('span', { class: `swatch swatch-${key}`, 'aria-hidden': 'true' }),
      h('span', { class: 'ratio-label' }, label),
      h('span', { class: 'ratio-track' }, h('span', { class: `ratio-fill fill-${key}`, style: { width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` } })),
      h('span', { class: 'ratio-pct' }, `${pct}%`)
    ));
  }
  const colorBlock = h('div', { class: 'result-block' },
    h('h3', {}, 'Leaf color breakdown'),
    bars,
    h('p', { class: 'muted small' }, 'Percent of the leaf area in the photo. Background pixels are ignored.')
  );

  // Signals (plain facts taken from the pixel analysis)
  const signals = [];
  if (a.metrics.lesionCount >= 2) signals.push(`${a.metrics.lesionCount} separate spots found inside the leaf`);
  if (a.metrics.rotEnrichment > 0.4 && (a.ratios.brown + a.ratios.dark) > 0.05) signals.push('Soft brown damage is concentrated on the leaf edge');
  if (a.metrics.dryEnrichment > 0.4 && (a.ratios.tan + a.ratios.yellow) > 0.05) signals.push('Dry yellow-tan damage is concentrated on the leaf edge');
  if (!signals.length) signals.push(`${a.percentages.green}% of the leaf area is even, healthy green`);

  // Care plan
  const steps = h('ol', { class: 'care-steps' });
  plan.steps.forEach((s) => steps.append(h('li', {}, s)));
  const planBlock = h('div', { class: 'result-block' },
    h('h3', {}, 'Care plan'),
    plant ? h('p', { class: 'muted small' }, `Steps for your ${plant.name}, using its care card.`) : h('p', { class: 'muted small' }, 'Pick your plant above and scan again for a plant-specific first step.'),
    steps
  );

  // Plant notes
  let plantBlock = null;
  if (plant) {
    plantBlock = h('div', { class: 'result-block' },
      h('h3', {}, `${plant.emoji} ${plant.name} care`),
      h('dl', { class: 'mini-facts' },
        h('dt', {}, 'Water'), h('dd', {}, plant.water),
        h('dt', {}, 'Light'), h('dd', {}, plant.light),
        h('dt', {}, 'Soil'), h('dd', {}, plant.soil)
      )
    );
  }

  // Related plants
  const related = h('div', { class: 'chips' },
    plan.related.map((p) => h('button', {
      class: 'chip', type: 'button', onclick: () => focusCarePlant(p), title: `Open the care card for ${p.name}`,
    }, `${p.emoji} ${p.name}`))
  );
  const relatedBlock = h('div', { class: 'result-block' },
    h('h3', {}, 'Plants that often show this'),
    related
  );

  const actions = h('div', { class: 'result-actions' },
    h('button', { class: 'btn primary', type: 'button', onclick: saveScanToPlants }, '🌱 Save to My Plants'),
    h('button', { class: 'btn ghost', type: 'button', onclick: resetScan }, 'Scan another leaf')
  );

  card.append(head, conf, cause, colorBlock,
    h('div', { class: 'result-block' }, h('h3', {}, 'Signals from the pixels'), h('ul', { class: 'signal-list' }, signals.map((s) => h('li', {}, s)))),
    planBlock, plantBlock, relatedBlock, actions
  );
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function saveScanToPlants() {
  const prefill = { careId: scan.plantId, photo: scan.thumb || '' };
  location.hash = '#plants';
  openAddForm(prefill);
}

const dropzone = $('dropzone');
$('dzEmpty').addEventListener('click', () => $('fileInput').click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); }
});
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragging'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragging'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragging');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) handleFile(file);
});
$('cameraInput').addEventListener('change', (e) => { handleFile(e.target.files[0]); e.target.value = ''; });
$('fileInput').addEventListener('change', (e) => { handleFile(e.target.files[0]); e.target.value = ''; });
$('analyzeBtn').addEventListener('click', analyzeScan);
$('scanPlant').addEventListener('change', (e) => {
  scan.plantId = e.target.value;
  if (scan.analysis) renderResult();
});

/* ---------------------------- plant photos ---------------------------- */

function plantThumb(plant, sizeClass) {
  const box = h('div', { class: 'thumb ' + (sizeClass || '') });
  if (plant.photo) {
    box.append(h('img', { src: plant.photo, alt: `Photo of ${plant.name}`, loading: 'lazy' }));
  } else {
    const care = findCarePlant(plant.careId);
    box.append(h('span', { class: 'thumb-emoji', 'aria-hidden': 'true' }, care ? care.emoji : '🪴'));
  }
  return box;
}

/* ------------------------------ dashboard ------------------------------ */

function statusChip(status) {
  const label = status.state === 'overdue' ? 'Needs water' : status.state === 'due' ? 'Due today' : status.state === 'ok' ? 'Fine' : 'New';
  return h('span', { class: `chip-status ${status.state}` }, label);
}

function waterButton(plant, big) {
  return h('button', {
    class: 'btn ' + (big ? 'primary' : 'small accent'), type: 'button',
    onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      try {
        store.waterPlant(plant.id, toDateOnly());
        refreshPlants();
        renderPlants();
        toast(`${plant.name} watered today 🌱`);
      } catch (_err) {
        toast('Could not save. Storage may be full.');
      }
    },
  }, '💧 Mark watered');
}

function renderPlants() {
  refreshPlants();
  const today = toDateOnly();
  const sorted = sortByUrgency(plants, today);
  const due = sorted.filter((x) => x.status.state === 'overdue' || x.status.state === 'due');

  // ---- 1. Needs water today (always first) ----
  const dueSection = $('dueSection');
  dueSection.textContent = '';
  const dueHead = h('div', { class: 'section-head small' },
    h('h2', {}, '💧 Needs water today'),
    h('span', { class: 'count-pill' + (due.length ? ' urgent' : '') }, String(due.length))
  );
  let dueBody;
  if (!plants.length) {
    dueBody = h('p', { class: 'empty-state' }, 'Add your first plant and LeafSense will tell you when to water it.');
  } else if (!due.length) {
    const next = sorted.find((x) => x.status.state === 'ok');
    dueBody = h('p', { class: 'empty-state ok' }, next
      ? `All plants are fine today. Next watering: ${next.plant.name} in ${next.status.dueIn} day${next.status.dueIn === 1 ? '' : 's'}.`
      : 'No watering due today. Add a watering date to a plant to see its schedule.');
  } else {
    const list = h('ul', { class: 'due-list' });
    for (const { plant, status } of due) {
      list.append(h('li', { class: 'due-item' },
        plantThumb(plant, 'thumb-sm'),
        h('div', { class: 'due-info' },
          h('a', { class: 'due-name', href: `#plant/${encodeURIComponent(plant.id)}` }, plant.name),
          h('span', { class: `due-status ${status.state}` }, status.text),
          h('span', { class: 'muted small' }, plant.lastWatered ? `Last watered ${formatLongDate(plant.lastWatered)} · every ${status.interval} day${status.interval === 1 ? '' : 's'}` : `No watering logged · every ${status.interval} day${status.interval === 1 ? '' : 's'}`)
        ),
        waterButton(plant, true)
      ));
    }
    dueBody = list;
  }
  dueSection.append(h('div', { class: 'card due-card' }, dueHead, dueBody));

  // ---- 2. All plants ----
  const section = $('plantsSection');
  section.textContent = '';
  if (!plants.length) {
    section.append(h('div', { class: 'card empty-card' },
      h('span', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🪴'),
      h('h3', {}, 'Your plant shelf is empty'),
      h('p', { class: 'muted' }, 'Add a plant with its watering interval. LeafSense then shows what needs water today and tracks its growth.'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openAddForm({}) }, '+ Add your first plant')
    ));
    return;
  }
  section.append(h('div', { class: 'section-head small' },
    h('h2', {}, '🪴 All plants'),
    h('span', { class: 'count-pill' }, String(plants.length))
  ));
  const grid = h('div', { class: 'plant-grid' });
  for (const { plant, status } of sorted) {
    const href = `#plant/${encodeURIComponent(plant.id)}`;
    const card = h('article', { class: 'card plant-card' },
      h('a', { class: 'plant-photo-link', href, 'aria-label': `Open ${plant.name}` }, plantThumb(plant, 'thumb-lg')),
      h('div', { class: 'plant-body' },
        h('div', { class: 'plant-top' },
          h('a', { class: 'plant-name', href }, plant.name),
          statusChip(status)
        ),
        h('p', { class: `plant-status ${status.state}` }, status.text),
        h('p', { class: 'muted small' }, plant.lastWatered ? `Last watered: ${formatLongDate(plant.lastWatered)}` : 'No watering logged yet'),
        h('p', { class: 'muted small' }, `Every ${status.interval} day${status.interval === 1 ? '' : 's'}`),
        h('div', { class: 'plant-actions' },
          waterButton(plant, false),
          h('a', { class: 'btn ghost small', href }, '📈 Growth log')
        )
      )
    );
    grid.append(card);
  }
  section.append(grid);
}

/* ----------------------------- add / edit ----------------------------- */

const form = $('addPlantForm');
let addPhotoData = '';
let intervalTouched = false;
let editingId = null;

function fillPlantTypeOptions() {
  const scanSel = $('scanPlant');
  const typeSel = $('plantType');
  CARE_PLANTS.forEach((p) => {
    scanSel.append(h('option', { value: p.id }, `${p.emoji} ${p.name}`));
    typeSel.append(h('option', { value: p.id }, `${p.emoji} ${p.name}`));
  });
}

function showFormError(message) {
  const el = $('plantFormError');
  el.textContent = message || '';
  el.hidden = !message;
}

function openAddForm(prefill = {}) {
  form.hidden = false;
  $('addPlantToggle').setAttribute('aria-expanded', 'true');
  $('addPlantToggle').hidden = true;
  showFormError('');
  $('plantName').value = prefill.name || '';
  $('plantType').value = prefill.careId || '';
  const care = prefill.careId ? findCarePlant(prefill.careId) : null;
  $('plantInterval').value = prefill.intervalDays || (care ? care.waterDays : 7);
  intervalTouched = Boolean(prefill.intervalDays);
  $('plantLastWatered').value = prefill.lastWatered !== undefined ? prefill.lastWatered : toDateOnly();
  $('plantPhoto').value = '';
  addPhotoData = prefill.photo || '';
  const preview = $('plantPhotoPreview');
  if (addPhotoData) { preview.src = addPhotoData; preview.hidden = false; } else { preview.hidden = true; preview.removeAttribute('src'); }
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('plantName').focus({ preventScroll: true });
}

function closeAddForm() {
  form.hidden = true;
  $('addPlantToggle').setAttribute('aria-expanded', 'false');
  $('addPlantToggle').hidden = false;
  showFormError('');
  addPhotoData = '';
  editingId = null;
  $('addPlantTitle').textContent = 'New plant';
  $('plantSubmitBtn').textContent = 'Save plant';
}

$('addPlantToggle').addEventListener('click', () => openAddForm({}));
$('plantCancelBtn').addEventListener('click', closeAddForm);
$('plantType').addEventListener('change', (e) => {
  const care = findCarePlant(e.target.value);
  if (care && !intervalTouched) $('plantInterval').value = care.waterDays;
});
$('plantInterval').addEventListener('input', () => { intervalTouched = true; });
$('plantPhoto').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const img = await fileToImage(file);
    addPhotoData = imageToDataUrl(img, 320, 0.7);
    const preview = $('plantPhotoPreview');
    preview.src = addPhotoData;
    preview.hidden = false;
  } catch (_err) {
    showFormError('Could not read that photo. Try a JPEG or PNG image.');
  }
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('plantName').value.trim();
  if (!name) { showFormError('Give your plant a name.'); $('plantName').focus(); return; }
  const interval = Number($('plantInterval').value);
  if (!Number.isInteger(interval) || interval < 1 || interval > 60) {
    showFormError('Watering interval must be a whole number from 1 to 60 days.');
    $('plantInterval').focus();
    return;
  }
  const lastWatered = $('plantLastWatered').value || null;
  const careId = $('plantType').value;
  const fields = { name, careId, photo: addPhotoData, intervalDays: interval, lastWatered };
  try {
    if (editingId) {
      store.updatePlant(editingId, fields);
      toast(`${name} updated`);
    } else {
      store.addPlant(fields);
      toast(`${name} added 🌱`);
    }
  } catch (err) {
    showFormError(err && /quota/i.test(err.name || '') ? 'Phone storage is full. Delete a plant or add a smaller photo.' : 'Could not save. Please try again.');
    return;
  }
  const wasEdit = Boolean(editingId);
  closeAddForm();
  refreshPlants();
  renderPlants();
  if (wasEdit) renderRoute();
});

/* ---------------------------- plant detail ---------------------------- */

function buildChartSvg(entries) {
  const g = chartGeometry(entries, { width: 340, height: 190 });
  const node = svg('svg', {
    viewBox: `0 0 ${g.width} ${g.height}`, class: 'chart-svg', role: 'img',
    'aria-label': g.empty ? 'Growth chart with no entries yet' : `Growth chart with ${g.dots.length} entr${g.dots.length === 1 ? 'y' : 'ies'}`,
  });
  if (g.empty) return node;

  // Horizontal grid + y labels
  for (const tick of g.yTicks) {
    node.append(svg('line', { x1: g.padL, x2: g.width - g.padR, y1: tick.y, y2: tick.y, class: 'chart-grid' }));
    const label = svg('text', { x: g.padL - 6, y: tick.y + 4, class: 'chart-label', 'text-anchor': 'end' });
    label.textContent = tick.label;
    node.append(label);
  }

  // Soft area under the line
  if (g.dots.length > 1) {
    const baseY = g.height - g.padB;
    const areaPts = `${g.dots[0].x},${baseY} ${g.points} ${g.dots[g.dots.length - 1].x},${baseY}`;
    node.append(svg('polygon', { points: areaPts, class: 'chart-area' }));
    node.append(svg('polyline', { points: g.points, class: 'chart-line' }));
  }

  // Dots + x labels
  g.dots.forEach((d, i) => {
    const dot = svg('circle', { cx: d.x, cy: d.y, r: i === g.dots.length - 1 ? 4.5 : 3.5, class: i === g.dots.length - 1 ? 'chart-dot latest' : 'chart-dot' });
    const title = svg('title', {});
    title.textContent = `${formatLongDate(d.date)}: ${formatHeight(d.heightCm)}${d.note ? ' · ' + d.note : ''}`;
    dot.append(title);
    node.append(dot);
  });
  g.xLabels.forEach((l, i) => {
    const anchor = g.xLabels.length > 1 && i === 0 ? 'start' : g.xLabels.length > 1 && i === g.xLabels.length - 1 ? 'end' : 'middle';
    const label = svg('text', { x: l.x, y: g.height - 8, class: 'chart-label', 'text-anchor': anchor });
    label.textContent = l.label;
    node.append(label);
  });
  return node;
}

function renderPlantDetail(plant) {
  const view = $('view-plant');
  view.textContent = '';
  const today = toDateOnly();
  const status = wateringStatus(plant, today);
  const care = findCarePlant(plant.careId);
  const growth = plant.growth.slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const stats = growthStats(plant.growth);

  const back = h('a', { class: 'back-link', href: '#plants' }, '← All plants');

  // Header card
  const photoBox = h('div', { class: 'detail-photo' });
  if (plant.photo) photoBox.append(h('img', { src: plant.photo, alt: `Photo of ${plant.name}` }));
  else photoBox.append(h('span', { class: 'thumb-emoji', 'aria-hidden': 'true' }, care ? care.emoji : '🪴'));

  const headerCard = h('section', { class: 'card detail-head' },
    photoBox,
    h('div', { class: 'detail-info' },
      h('h1', { id: 'plantDetailTitle', class: 'detail-name' }, plant.name),
      care ? h('p', { class: 'muted' }, `${care.emoji} ${care.name} · ${care.aka}`) : h('p', { class: 'muted' }, 'Custom plant'),
      h('p', { class: `plant-status ${status.state}` }, status.text),
      h('p', { class: 'muted small' }, plant.lastWatered ? `Last watered ${formatLongDate(plant.lastWatered)} · every ${status.interval} day${status.interval === 1 ? '' : 's'}` : `No watering logged · every ${status.interval} day${status.interval === 1 ? '' : 's'}`),
      h('div', { class: 'plant-actions' },
        h('button', {
          class: 'btn primary', type: 'button',
          onclick: () => {
            try {
              store.waterPlant(plant.id, toDateOnly());
              refreshPlants();
              renderPlantDetail(store.getPlant(plant.id));
              toast(`${plant.name} watered today 🌱`);
            } catch (_e) { toast('Could not save. Storage may be full.'); }
          },
        }, '💧 Mark watered today'),
        h('button', {
          class: 'btn ghost', type: 'button',
          onclick: () => {
            editingId = plant.id;
            $('addPlantTitle').textContent = `Edit ${plant.name}`;
            $('plantSubmitBtn').textContent = 'Save changes';
            location.hash = '#plants';
            openAddForm({ name: plant.name, careId: plant.careId, intervalDays: plant.intervalDays, lastWatered: plant.lastWatered || '', photo: plant.photo || '' });
          },
        }, '✏️ Edit'),
        h('button', {
          class: 'btn danger', type: 'button',
          onclick: () => {
            if (!window.confirm(`Delete ${plant.name} and its growth log?`)) return;
            store.deletePlant(plant.id);
            refreshPlants();
            toast(`${plant.name} deleted`);
            location.hash = '#plants';
          },
        }, 'Delete')
      )
    )
  );

  // Care card block
  let careBlock = null;
  if (care) {
    careBlock = h('section', { class: 'card' },
      h('h2', { class: 'card-title' }, '📖 Care card'),
      h('dl', { class: 'facts' },
        h('dt', {}, '☀️ Light'), h('dd', {}, care.light),
        h('dt', {}, '💧 Water'), h('dd', {}, care.water),
        h('dt', {}, '🪴 Soil'), h('dd', {}, care.soil),
        h('dt', {}, '⚠️ Common problem'), h('dd', {}, care.problem)
      )
    );
  }

  // Growth form
  const entryError = h('p', { class: 'error-text', role: 'alert', hidden: true });
  const dateInput = h('input', { id: 'growthDate', type: 'date', value: today, required: true });
  const heightInput = h('input', { id: 'growthHeight', type: 'number', min: '0.5', max: '2000', step: '0.1', inputmode: 'decimal', placeholder: 'e.g. 24.5', required: true });
  const noteInput = h('input', { id: 'growthNote', type: 'text', maxlength: '200', placeholder: 'e.g. new leaf, moved to balcony', autocomplete: 'off' });
  const growthForm = h('form', { class: 'growth-form', novalidate: true },
    h('div', { class: 'form-grid three' },
      h('div', { class: 'field' }, h('label', { for: 'growthDate' }, 'Date'), dateInput),
      h('div', { class: 'field' }, h('label', { for: 'growthHeight' }, 'Height (cm)'), heightInput),
      h('div', { class: 'field' }, h('label', { for: 'growthNote' }, 'Note'), noteInput)
    ),
    entryError,
    h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'submit' }, '+ Add entry'))
  );
  growthForm.addEventListener('submit', (e) => {
    e.preventDefault();
    entryError.hidden = true;
    const date = dateInput.value;
    const heightCm = Number(heightInput.value);
    if (!date) { entryError.textContent = 'Choose a date.'; entryError.hidden = false; dateInput.focus(); return; }
    if (!Number.isFinite(heightCm) || heightCm <= 0 || heightCm > 2000) {
      entryError.textContent = 'Enter a height in cm between 0.5 and 2000.'; entryError.hidden = false; heightInput.focus(); return;
    }
    try {
      store.addGrowth(plant.id, { date, heightCm, note: noteInput.value });
    } catch (_err) {
      entryError.textContent = 'Could not save this entry. Storage may be full.'; entryError.hidden = false; return;
    }
    refreshPlants();
    renderPlantDetail(store.getPlant(plant.id));
    toast('Growth entry added 📈');
  });

  // Chart + timeline
  const chartCard = h('section', { class: 'card' }, h('h2', { class: 'card-title' }, '📈 Height over time'));
  if (stats.count === 0) {
    chartCard.append(h('p', { class: 'empty-state' }, 'No growth entries yet. Add the first height above and the chart appears here.'));
  } else {
    const deltaText = stats.delta > 0 ? `+${formatHeight(stats.delta)}` : stats.delta < 0 ? formatHeight(stats.delta) : 'no change';
    chartCard.append(
      h('div', { class: 'chart-wrap' }, buildChartSvg(plant.growth)),
      h('div', { class: 'chart-stats' },
        h('span', {}, h('strong', {}, formatHeight(stats.latest)), ' latest'),
        h('span', {}, h('strong', {}, deltaText), ` since ${formatLongDate(stats.firstDate)}`),
        h('span', {}, h('strong', {}, String(stats.count)), ` entr${stats.count === 1 ? 'y' : 'ies'}`)
      )
    );
  }

  const timeline = h('ul', { class: 'timeline' });
  for (const g of growth) {
    timeline.append(h('li', { class: 'timeline-item' },
      h('span', { class: 'timeline-dot', 'aria-hidden': 'true' }),
      h('div', { class: 'timeline-body' },
        h('div', { class: 'timeline-top' },
          h('strong', {}, formatHeight(g.heightCm)),
          h('span', { class: 'muted small' }, formatLongDate(g.date))
        ),
        g.note ? h('p', { class: 'timeline-note' }, g.note) : null
      ),
      h('button', {
        class: 'icon-btn small', type: 'button', 'aria-label': `Delete entry from ${formatLongDate(g.date)}`, title: 'Delete entry',
        onclick: () => {
          store.deleteGrowth(plant.id, g.id);
          refreshPlants();
          renderPlantDetail(store.getPlant(plant.id));
          toast('Entry deleted');
        },
      }, '🗑')
    ));
  }
  const timelineCard = h('section', { class: 'card' },
    h('h2', { class: 'card-title' }, '🗒 Growth log'),
    growth.length ? timeline : null,
    h('h3', { class: 'sub-title' }, stats.count ? 'Add another entry' : 'Add an entry'),
    growthForm
  );

  view.append(back, headerCard, careBlock, chartCard, timelineCard);
}

/* ------------------------------ care view ------------------------------ */

const DIAG_SHORT = { chlorosis: 'Yellowing', overwatering: 'Overwatering', underwatering: 'Underwatering', fungal: 'Fungal spots', healthy: 'Healthy growth' };

function renderCare() {
  const query = $('careSearch').value;
  const list = searchCarePlants(query);
  const grid = $('careGrid');
  grid.textContent = '';
  $('careCount').textContent = `${list.length} of ${CARE_PLANTS.length} plants`;
  $('careEmpty').hidden = list.length !== 0;

  for (const p of list) {
    const fixes = Object.keys(p.fix).map((key) => h('li', {},
      h('strong', {}, (DIAG_SHORT[key] || key) + ': '), p.fix[key]
    ));
    grid.append(h('article', { class: 'card care-card', id: 'care-' + p.id },
      h('header', { class: 'care-head' },
        h('span', { class: 'care-emoji', 'aria-hidden': 'true' }, p.emoji),
        h('div', {},
          h('h2', { class: 'care-name' }, p.name),
          h('p', { class: 'muted small' }, p.aka)
        )
      ),
      h('dl', { class: 'facts' },
        h('dt', {}, '☀️ Light'), h('dd', {}, p.light),
        h('dt', {}, '💧 Water'), h('dd', {}, p.water),
        h('dt', {}, '🪴 Soil'), h('dd', {}, p.soil),
        h('dt', {}, '⚠️ Common problem'), h('dd', {}, p.problem)
      ),
      h('details', { class: 'care-fixes' },
        h('summary', {}, 'If something looks wrong'),
        h('ul', {}, fixes)
      ),
      h('div', { class: 'care-actions' },
        h('button', {
          class: 'btn small accent', type: 'button',
          onclick: () => {
            $('scanPlant').value = p.id;
            scan.plantId = p.id;
            location.hash = '#scan';
            if (scan.analysis) renderResult();
            toast(`${p.name} selected for the next scan`);
          },
        }, '🔍 Use in scan'),
        h('button', {
          class: 'btn small ghost', type: 'button',
          onclick: () => {
            location.hash = '#plants';
            openAddForm({ name: '', careId: p.id });
          },
        }, '+ Add to My Plants')
      )
    ));
  }
}

function focusCarePlant(plant) {
  $('careSearch').value = plant.name;
  if (location.hash === '#care') renderCare(); else location.hash = '#care';
  requestAnimationFrame(() => {
    const el = document.getElementById('care-' + plant.id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  });
}

$('careSearch').addEventListener('input', renderCare);

/* -------------------------------- boot -------------------------------- */

initTheme();
fillPlantTypeOptions();
refreshPlants();
updateNet();
renderRoute();
