// LeafSense self-test: runs in the browser, no test library.
// The color-analysis checks draw real sample leaf images on a canvas,
// read the pixels back with getImageData and run the same pipeline the app uses.

import {
  rgbToHsv, classifyPixel, analyzeImageData, buildCarePlan, DIAGNOSES, DIAGNOSIS_ORDER,
  CARE_PLANTS, findCarePlant, searchCarePlants,
} from './core.js';
import {
  toDateOnly, parseDateOnly, daysBetween, addDays, wateringStatus, sortByUrgency,
  chartGeometry, growthStats, memoryStorage, createStore, formatShortDate,
} from './store.js';
import { buildResult } from './result.js';

/* ---------------------------- assertions ---------------------------- */

class AssertError extends Error {}
function ok(cond, msg) { if (!cond) throw new AssertError(msg || 'expected true'); }
function eq(actual, expected, msg) {
  if (actual !== expected) throw new AssertError(`${msg || 'values differ'}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
function near(actual, expected, tol, msg) {
  if (typeof actual !== 'number' || !Number.isFinite(actual) || Math.abs(actual - expected) > tol) {
    throw new AssertError(`${msg || 'not close'}: got ${actual}, expected ${expected} ± ${tol}`);
  }
}

/* ------------------------- sample leaf images ------------------------ */

const SAMPLE_SIZE = { w: 260, h: 190 };
const LEAF = { cx: 130, cy: 95, rx: 92, ry: 68 };

function ell(ctx, rx, ry, cx = LEAF.cx, cy = LEAF.cy) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.closePath();
}

// Draw a synthetic leaf for one condition and return ImageData.
export function sampleLeafImage(kind) {
  const { w, h } = SAMPLE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // Plain, light background (ignored by the classifier).
  ctx.fillStyle = '#f1f0e8';
  ctx.fillRect(0, 0, w, h);

  const clipToLeaf = () => { ctx.save(); ell(ctx, LEAF.rx, LEAF.ry); ctx.clip(); };
  const greenLeaf = (rx = LEAF.rx, ry = LEAF.ry) => { ctx.fillStyle = '#3f9c4a'; ell(ctx, rx, ry); ctx.fill(); };

  if (kind === 'healthy') {
    greenLeaf();
    clipToLeaf();
    ctx.strokeStyle = '#2e7d39'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(LEAF.cx - 75, LEAF.cy + 4); ctx.quadraticCurveTo(LEAF.cx, LEAF.cy - 10, LEAF.cx + 75, LEAF.cy + 4); ctx.stroke();
    ctx.restore();
  } else if (kind === 'chlorosis') {
    greenLeaf();
    clipToLeaf();
    ctx.fillStyle = '#e2c63c';
    [[-38, -22, 24], [30, -26, 22], [-12, 26, 24], [46, 16, 22], [-60, 8, 15]].forEach(([dx, dy, r]) => {
      ctx.beginPath(); ctx.arc(LEAF.cx + dx, LEAF.cy + dy, r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  } else if (kind === 'overwatering') {
    greenLeaf();
    clipToLeaf();
    ctx.fillStyle = '#5a3a1f'; ell(ctx, LEAF.rx, LEAF.ry); ctx.fill();
    greenLeaf(80, 56);
    ctx.fillStyle = '#24140a';
    [[-40, 52, 12], [10, 60, 12], [55, 40, 11], [-70, 30, 10]].forEach(([dx, dy, r]) => {
      ctx.beginPath(); ctx.arc(LEAF.cx + dx, LEAF.cy + dy, r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  } else if (kind === 'underwatering') {
    greenLeaf();
    clipToLeaf();
    ctx.fillStyle = '#c9a35b'; ell(ctx, LEAF.rx, LEAF.ry); ctx.fill();
    greenLeaf(81, 57);
    ctx.fillStyle = '#e0d06a';
    [[-85, -12, 14], [80, 16, 14], [0, -64, 14], [-60, 48, 13]].forEach(([dx, dy, r]) => {
      ctx.beginPath(); ctx.arc(LEAF.cx + dx, LEAF.cy + dy, r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  } else if (kind === 'fungal') {
    greenLeaf();
    clipToLeaf();
    ctx.fillStyle = '#5a3a1d';
    [[-45, -25, 12], [25, -30, 12], [-20, 20, 12], [42, 16, 12], [-2, -2, 11]].forEach(([dx, dy, r]) => {
      ctx.beginPath(); ctx.arc(LEAF.cx + dx, LEAF.cy + dy, r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = '#2a1a0c';
    [[-45, -25, 4], [25, -30, 4], [-20, 20, 4], [42, 16, 4]].forEach(([dx, dy, r]) => {
      ctx.beginPath(); ctx.arc(LEAF.cx + dx, LEAF.cy + dy, r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  } else if (kind === 'blank') {
    // Background only: no leaf in the photo.
  } else {
    throw new Error('Unknown sample: ' + kind);
  }
  return ctx.getImageData(0, 0, w, h);
}

function solidImage(r, g, b, w = 64, h = 64) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

/* ------------------------------ tests -------------------------------- */

const SAMPLES = [
  ['healthy', 'healthy'],
  ['chlorosis', 'chlorosis'],
  ['overwatering', 'overwatering'],
  ['underwatering', 'underwatering'],
  ['fungal', 'fungal'],
];
const sampleCache = {};
function analyzeSample(kind) {
  if (!sampleCache[kind]) sampleCache[kind] = analyzeImageData(sampleLeafImage(kind), 96);
  return sampleCache[kind];
}

export function buildTests() {
  const tests = [];
  const add = (group, name, run) => tests.push({ group, name, run });

  /* --- color analysis --- */
  add('Color analysis', 'rgbToHsv converts pure red to hue 0, sat 1, val 1', () => {
    const { h, s, v } = rgbToHsv(255, 0, 0);
    near(h, 0, 0.001, 'hue'); near(s, 1, 0.001, 'sat'); near(v, 1, 0.001, 'val');
  });
  add('Color analysis', 'rgbToHsv puts leaf green (63,156,74) in the green hue band 65–175°', () => {
    const { h, s, v } = rgbToHsv(63, 156, 74);
    ok(h >= 65 && h < 175, `hue ${h.toFixed(1)} not in green band`);
    ok(s > 0.3 && v > 0.3, 'expected a saturated, bright color');
  });
  add('Color analysis', 'classifyPixel sorts green / yellow / tan / brown / dark / background correctly', () => {
    eq(classifyPixel(63, 156, 74), 'green', 'leaf green');
    eq(classifyPixel(226, 198, 60), 'yellow', 'chlorosis yellow');
    eq(classifyPixel(201, 163, 91), 'tan', 'dry tan');
    eq(classifyPixel(90, 58, 31), 'brown', 'soft brown');
    eq(classifyPixel(8, 8, 8), 'dark', 'near black');
    eq(classifyPixel(241, 240, 232), 'background', 'white wall');
    eq(classifyPixel(90, 120, 220), 'background', 'blue object');
  });
  add('Color analysis', 'pixel ratios of a sample add up to 100% and match the image', () => {
    const a = analyzeSample('healthy');
    ok(!a.empty, 'healthy sample should not be empty');
    near(a.ratios.green + a.ratios.yellow + a.ratios.tan + a.ratios.brown + a.ratios.dark, 1, 0.01, 'ratio sum');
    ok(a.ratios.green > 0.9, `green ratio ${a.ratios.green} should be > 0.9 on a pure green leaf`);
  });
  add('Color analysis', 'blank photo (no leaf) returns "empty" with a hint, not a diagnosis', () => {
    const a = analyzeImageData(sampleLeafImage('blank'), 96);
    eq(a.empty, true);
    ok(/leaf/i.test(a.reason || ''), 'expected a hint about the leaf');
  });
  add('Color analysis', 'small green photo analysed directly gives a healthy diagnosis with high confidence', () => {
    const a = analyzeImageData(solidImage(63, 156, 74), 64);
    eq(a.diagnosisId, 'healthy');
    ok(a.confidence >= 85, `confidence ${a.confidence} should be >= 85`);
  });

  /* --- diagnosis on samples --- */
  SAMPLES.forEach(([kind, expected]) => {
    add('Diagnosis', `sample "${kind}" leaf is diagnosed as ${expected}`, () => {
      const a = analyzeSample(kind);
      ok(!a.empty, 'analysis was empty');
      eq(a.diagnosisId, expected);
      ok(a.confidence >= 55 && a.confidence <= 97, `confidence ${a.confidence} out of range`);
      ok(DIAGNOSES[a.diagnosisId], 'diagnosis must exist in DIAGNOSES');
    });
  });
  add('Diagnosis', 'confidence follows the evidence: healthy sample is the most confident', () => {
    const healthy = analyzeSample('healthy').confidence;
    const chlorosis = analyzeSample('chlorosis').confidence;
    ok(healthy > chlorosis, `healthy ${healthy} should beat chlorosis ${chlorosis}`);
    ok(healthy >= 90, `healthy confidence ${healthy} should be >= 90`);
  });
  add('Diagnosis', 'fungal sample finds at least 3 separate spots inside the leaf', () => {
    const a = analyzeSample('fungal');
    ok(a.metrics.lesionCount >= 3, `lesionCount ${a.metrics.lesionCount}`);
    ok(a.metrics.rotEnrichment < 0.2, 'spots should be inside the leaf, not at the edge');
  });
  add('Diagnosis', 'overwatering sample finds damage concentrated at the leaf edge', () => {
    const a = analyzeSample('overwatering');
    ok(a.metrics.rotEnrichment > 0.5, `rotEnrichment ${a.metrics.rotEnrichment}`);
    eq(a.metrics.lesionCount, 0, 'edge damage must not count as separate spots');
  });
  add('Diagnosis', 'underwatering sample finds dry (tan) tissue at the edge, not brown rot', () => {
    const a = analyzeSample('underwatering');
    ok(a.ratios.tan > a.ratios.brown, 'tan should dominate brown');
    ok(a.metrics.dryEnrichment > 0.5, `dryEnrichment ${a.metrics.dryEnrichment}`);
  });
  add('Diagnosis', 'every diagnosis has a cause and a 3–4 step care plan', () => {
    eq(DIAGNOSIS_ORDER.length, 5);
    for (const id of DIAGNOSIS_ORDER) {
      const d = DIAGNOSES[id];
      ok(d && d.cause && d.cause.length > 20, `${id}: cause missing`);
      ok(Array.isArray(d.steps) && d.steps.length >= 3 && d.steps.length <= 4, `${id}: steps out of range`);
      const plan = buildCarePlan(id, null);
      ok(plan.steps.every((s) => typeof s === 'string' && s.length > 10), `${id}: empty step`);
    }
  });

  /* --- result card --- */
  add('Result card', 'a generic scan (no plant picked) renders no "null" text and no null child', () => {
    const render = (a, plantId) => {
      const { tone, nodes } = buildResult(a, plantId, {});
      ok(nodes.every((n) => n && n.nodeType), 'every node must be a real DOM node');
      const box = document.createElement('div');
      box.append(...nodes);
      return { tone, box };
    };
    // No plant selected: the plant-notes block is skipped, nothing else changes.
    const generic = render(analyzeSample('chlorosis'), '');
    const genericText = generic.box.textContent;
    ok(!/\bnull\b/.test(genericText), 'result card text must not contain "null"');
    eq(generic.tone, DIAGNOSES.chlorosis.tone);
    ok(!generic.box.querySelector('.mini-facts'), 'generic scan must not show a plant care block');
    ok(![...generic.box.querySelectorAll('h3')].some((el) => /care$/i.test(el.textContent.trim()) && el.textContent.trim() !== 'Care plan'), 'generic scan must not show a plant heading');
    eq(generic.box.querySelectorAll('.care-steps li').length, DIAGNOSES.chlorosis.steps.length);
    eq(generic.box.querySelectorAll('.ratio-row').length, 5);
    ok(generic.box.querySelector('.result-title').textContent.length > 0, 'diagnosis title missing');
    // A selected plant adds its care block and the plant-specific first step.
    const withPlant = render(analyzeSample('chlorosis'), 'tulsi');
    ok(!/\bnull\b/.test(withPlant.box.textContent), 'plant result card text must not contain "null"');
    ok(withPlant.box.querySelector('.mini-facts'), 'plant care block should appear when a plant is selected');
    eq(withPlant.box.querySelectorAll('.care-steps li').length, 4);
    // A photo with no leaf shows the empty state, also without "null" text.
    const blank = render({ empty: true, reason: 'No leaf found in this photo.' }, '');
    ok(!/\bnull\b/.test(blank.box.textContent), 'empty-state card text must not contain "null"');
    eq(blank.tone, 'neutral');
    eq(blank.box.querySelector('.result-title').textContent, 'No clear leaf found');
    // No analysis yet: no nodes, so nothing is appended.
    eq(buildResult(null, '', {}).nodes.length, 0);
  });

  /* --- care cards --- */
  add('Care cards', 'at least 8 care cards exist and each has light, water, soil and problem text', () => {
    ok(CARE_PLANTS.length >= 8, `only ${CARE_PLANTS.length} cards`);
    const ids = new Set();
    for (const p of CARE_PLANTS) {
      ok(!ids.has(p.id), `duplicate id ${p.id}`);
      ids.add(p.id);
      ok(p.name && p.name.length >= 3, `${p.id}: name missing`);
      for (const f of ['light', 'water', 'soil', 'problem']) ok(p[f] && p[f].length > 20, `${p.id}: ${f} missing`);
      ok(p.waterDays >= 1 && p.waterDays <= 30, `${p.id}: waterDays out of range`);
    }
  });
  add('Care cards', 'care search finds plants by name and by symptom', () => {
    eq(searchCarePlants('money')[0].id, 'money-plant');
    eq(searchCarePlants('tulsi')[0].id, 'tulsi');
    eq(searchCarePlants('pudina')[0].id, 'mint');
    ok(searchCarePlants('yellow leaves').length >= 3, 'symptom search should match several plants');
    eq(searchCarePlants('zzzz-nothing').length, 0);
    eq(searchCarePlants('').length, CARE_PLANTS.length);
  });
  add('Care cards', 'every plant-specific fix maps to a real diagnosis, and every plant has a fix for its own problems', () => {
    for (const p of CARE_PLANTS) {
      ok(Object.keys(p.fix).length >= 3, `${p.id}: needs at least 3 fixes`);
      for (const key of Object.keys(p.fix)) {
        ok(DIAGNOSES[key], `${p.id}: fix "${key}" is not a diagnosis`);
        ok(p.fix[key].length > 20, `${p.id}: fix "${key}" too short`);
      }
    }
  });
  add('Care cards', 'scan care plan uses the care-card data of the selected plant', () => {
    const plan = buildCarePlan('overwatering', 'snake-plant');
    eq(plan.stepsCount, 4);
    ok(plan.steps[0].startsWith('Snake Plant:'), 'plant tip should come first');
    ok(plan.steps.some((s) => s.includes(DIAGNOSES.overwatering.steps[0])), 'base steps should stay');
    eq(plan.waterNote, findCarePlant('snake-plant').water);
    ok(plan.related.length >= 2 && plan.related.every((p) => p && p.id), 'related plants should resolve');
  });

  /* --- watering dates --- */
  add('Watering dates', 'date parsing rejects impossible dates and accepts real ones', () => {
    ok(parseDateOnly('2026-12-31') instanceof Date);
    eq(parseDateOnly('2026-02-30'), null);
    eq(parseDateOnly('31-12-2026'), null);
    eq(parseDateOnly(''), null);
  });
  add('Watering dates', 'daysBetween counts days across month and year ends', () => {
    eq(daysBetween('2026-12-28', '2026-12-28'), 0);
    eq(daysBetween('2026-12-28', '2026-12-31'), 3);
    eq(daysBetween('2026-12-31', '2027-01-01'), 1);
    eq(daysBetween('2026-02-28', '2026-03-01'), 1);
    eq(daysBetween('2026-12-31', '2026-12-28'), -3);
  });
  add('Watering dates', 'addDays rolls over months, leap years and years correctly', () => {
    eq(addDays('2026-12-30', 3), '2027-01-02');
    eq(addDays('2028-02-28', 1), '2028-02-29');
    eq(addDays('2026-02-28', 1), '2026-03-01');
    eq(addDays('2026-12-28', 0), '2026-12-28');
    eq(addDays('2026-12-28', -7), '2026-12-21');
  });
  add('Watering dates', 'wateringStatus: watered 9 days ago with a 7-day interval is overdue by 2', () => {
    const s = wateringStatus({ lastWatered: '2026-12-19', intervalDays: 7 }, '2026-12-28');
    eq(s.state, 'overdue'); eq(s.dueIn, -2); eq(s.daysSince, 9); eq(s.dueDate, '2026-12-26');
    ok(s.text.includes('2 days late'), s.text);
  });
  add('Watering dates', 'wateringStatus: due today and due later are classified correctly', () => {
    const due = wateringStatus({ lastWatered: '2026-12-21', intervalDays: 7 }, '2026-12-28');
    eq(due.state, 'due'); eq(due.dueIn, 0);
    const later = wateringStatus({ lastWatered: '2026-12-25', intervalDays: 7 }, '2026-12-28');
    eq(later.state, 'ok'); eq(later.dueIn, 4); eq(later.dueDate, '2027-01-01');
    ok(later.text.includes('4 days'), later.text);
  });
  add('Watering dates', 'wateringStatus: a new plant with no watering date is "never"', () => {
    const s = wateringStatus({ lastWatered: null, intervalDays: 7 }, '2026-12-28');
    eq(s.state, 'never'); eq(s.dueIn, null); eq(s.daysSince, null);
  });
  add('Watering dates', 'sortByUrgency puts overdue first (most late first), then due, later, never', () => {
    const plants = [
      { id: 'a', name: 'Ok', lastWatered: '2026-12-27', intervalDays: 7 },
      { id: 'b', name: 'Never', lastWatered: null, intervalDays: 7 },
      { id: 'c', name: 'Due', lastWatered: '2026-12-21', intervalDays: 7 },
      { id: 'd', name: 'Late 2', lastWatered: '2026-12-19', intervalDays: 7 },
      { id: 'e', name: 'Late 5', lastWatered: '2026-12-16', intervalDays: 7 },
    ];
    const order = sortByUrgency(plants, '2026-12-28').map((x) => x.plant.id).join('');
    eq(order, 'edcab');
    eq(plants[0].id, 'a', 'the input array must not be changed');
  });

  /* --- growth chart --- */
  const entries = [
    { id: '1', date: '2026-11-01', heightCm: 10, note: 'bought' },
    { id: '2', date: '2026-11-15', heightCm: 14, note: '' },
    { id: '3', date: '2026-12-01', heightCm: 21.5, note: 'new leaf' },
    { id: '4', date: '2026-12-28', heightCm: 28, note: '' },
  ];
  add('Growth chart', 'growthStats gives count, first, latest and total growth', () => {
    const s = growthStats(entries);
    eq(s.count, 4); eq(s.first, 10); eq(s.latest, 28); eq(s.delta, 18); eq(s.min, 10); eq(s.max, 28);
    eq(growthStats([]).count, 0);
  });
  add('Growth chart', 'chartGeometry maps every entry to a point inside the plot box, in date order', () => {
    const shuffled = [entries[2], entries[0], entries[3], entries[1]];
    const g = chartGeometry(shuffled, { width: 340, height: 190 });
    ok(!g.empty, 'chart should not be empty');
    eq(g.dots.length, 4);
    ok(g.points.split(' ').length === 4, 'polyline should have 4 points');
    g.dots.forEach((d) => {
      ok(Number.isFinite(d.x) && d.x >= g.padL && d.x <= 340 - g.padR, `x ${d.x} outside plot`);
      ok(Number.isFinite(d.y) && d.y >= g.padT && d.y <= 190 - g.padB, `y ${d.y} outside plot`);
    });
    for (let i = 1; i < g.dots.length; i++) ok(g.dots[i].x > g.dots[i - 1].x, 'x must increase with date');
    eq(g.dots[0].date, '2026-11-01'); eq(g.dots[3].date, '2026-12-28');
    ok(g.dots[3].y < g.dots[0].y, 'taller plant must be higher on screen');
    eq(g.yTicks.length, 3);
    ok(g.yTicks.every((t) => Number.isFinite(t.y) && t.label.includes('cm')), 'y ticks need labels');
    eq(g.xLabels[0].label, formatShortDate('2026-11-01'));
    eq(g.xLabels[g.xLabels.length - 1].label, formatShortDate('2026-12-28'));
  });
  add('Growth chart', 'chartGeometry handles one entry, equal heights and bad rows without NaN', () => {
    const one = chartGeometry([{ id: 'x', date: '2026-12-01', heightCm: 12 }]);
    eq(one.dots.length, 1);
    ok(Number.isFinite(one.dots[0].x) && Number.isFinite(one.dots[0].y), 'single point must be finite');
    const flat = chartGeometry([
      { id: 'a', date: '2026-12-01', heightCm: 15 },
      { id: 'b', date: '2026-12-10', heightCm: 15 },
    ]);
    ok(flat.dots.every((d) => Number.isFinite(d.y)), 'flat line must be finite');
    ok(flat.min < 15 && flat.max > 15, 'flat data needs a padded range');
    const dirty = chartGeometry([
      { id: 'a', date: 'bad', heightCm: 10 },
      { id: 'b', date: '2026-12-10', heightCm: 'abc' },
      { id: 'c', date: '2026-12-11', heightCm: -4 },
    ]);
    eq(dirty.empty, true);
    ok(chartGeometry(null).empty === true && chartGeometry([]).empty === true, 'empty input');
  });

  /* --- storage --- */
  add('Storage', 'plant round-trip: add, read back, update, delete', () => {
    const storage = memoryStorage();
    const store = createStore(storage);
    const p = store.addPlant({ name: 'Balcony Tulsi', careId: 'tulsi', intervalDays: '2', lastWatered: '2026-12-27', photo: 'data:image/jpeg;base64,AAAA' });
    ok(p.id, 'id missing');
    // A second store over the same storage must read the saved plant back.
    const again = createStore(storage).getPlants();
    eq(again.length, 1);
    eq(again[0].name, 'Balcony Tulsi');
    eq(again[0].intervalDays, 2);
    eq(again[0].photo, 'data:image/jpeg;base64,AAAA');
    eq(store.getPlant(p.id).lastWatered, '2026-12-27');
    eq(store.updatePlant(p.id, { name: 'Tulsi No. 1', intervalDays: 3 }).name, 'Tulsi No. 1');
    eq(store.getPlant(p.id).intervalDays, 3);
    eq(store.deletePlant(p.id), true);
    eq(store.getPlants().length, 0);
    eq(store.deletePlant('missing-id'), false);
  });
  add('Storage', 'waterPlant sets lastWatered to today and the plant is no longer due', () => {
    const storage = memoryStorage();
    const store = createStore(storage);
    const p = store.addPlant({ name: 'Rose', intervalDays: 3, lastWatered: '2026-12-20' });
    eq(wateringStatus(p, '2026-12-28').state, 'overdue');
    const updated = store.waterPlant(p.id, '2026-12-28');
    eq(updated.lastWatered, '2026-12-28');
    const reloaded = createStore(storage).getPlant(p.id);
    eq(reloaded.lastWatered, '2026-12-28');
    eq(wateringStatus(reloaded, '2026-12-28').state, 'ok');
    eq(wateringStatus(reloaded, '2026-12-31').state, 'due');
  });
  add('Storage', 'growth log: entry is saved, sorted by date, and can be deleted', () => {
    const storage = memoryStorage();
    const store = createStore(storage);
    const p = store.addPlant({ name: 'Money Plant', intervalDays: 7 });
    store.addGrowth(p.id, { date: '2026-12-10', heightCm: 30, note: 'second' });
    store.addGrowth(p.id, { date: '2026-11-20', heightCm: '18.5', note: 'first' });
    let threw = false;
    try { store.addGrowth(p.id, { date: '2026-12-11', heightCm: -2, note: 'bad' }); } catch (_e) { threw = true; }
    ok(threw, 'invalid height must be rejected');
    const growth = createStore(storage).getPlant(p.id).growth;
    eq(growth.length, 2);
    eq(growth[0].date, '2026-11-20'); eq(growth[0].heightCm, 18.5);
    eq(growth[1].date, '2026-12-10');
    eq(growthStats(growth).delta, 11.5);
    eq(store.deleteGrowth(p.id, growth[0].id), true);
    eq(store.getPlant(p.id).growth.length, 1);
  });
  add('Storage', 'broken or missing stored data does not crash the app', () => {
    const storage = memoryStorage();
    storage.setItem('leafsense.plants.v1', '{not json');
    eq(createStore(storage).getPlants().length, 0);
    storage.setItem('leafsense.plants.v1', JSON.stringify([{ id: 'x', name: 'Ok', intervalDays: 999 }, { bad: true }, null]));
    const list = createStore(storage).getPlants();
    eq(list.length, 1);
    eq(list[0].intervalDays, 60, 'interval must be clamped to 60');
    const today = toDateOnly();
    ok(/^\d{4}-\d{2}-\d{2}$/.test(today), 'toDateOnly format');
    const store = createStore(storage);
    store.addPlant({ name: 'No date plant', intervalDays: 5 });
    eq(store.getPlants()[1].lastWatered, null);
    threwOnEmptyName(store);
  });

  return tests;
}

function threwOnEmptyName(store) {
  let threw = false;
  try { store.addPlant({ name: '   ', intervalDays: 5 }); } catch (_e) { threw = true; }
  if (!threw) throw new AssertError('empty plant name must be rejected');
}

export function runSelfTests() {
  const tests = buildTests();
  const results = tests.map((t, i) => {
    const started = performance.now();
    try {
      t.run();
      return { index: i + 1, group: t.group, name: t.name, pass: true, ms: Math.round((performance.now() - started) * 10) / 10, error: '' };
    } catch (e) {
      return { index: i + 1, group: t.group, name: t.name, pass: false, ms: Math.round((performance.now() - started) * 10) / 10, error: e && e.message ? e.message : String(e) };
    }
  });
  const passed = results.filter((r) => r.pass).length;
  return { total: results.length, passed, failed: results.length - passed, results };
}
