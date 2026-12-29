// End-to-end browser check with Playwright (Chromium).
// Covers: self-test page, mobile + desktop layout, scan flow with real sample
// photos, plants dashboard, growth log, care search, theme toggle, offline start.
// Usage: node tools/browser-check.mjs [baseUrl]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const tmp = path.join(root, '.tmp');
const shots = path.join(tmp, 'screens');
const samplesDir = path.join(tmp, 'samples');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(samplesDir, { recursive: true });

const report = { ok: true, steps: [], consoleErrors: [], offlineConsoleErrors: [], selftest: null };
let phase = 'setup';

function step(name, pass, detail) {
  report.steps.push({ name, pass, detail: detail || '' });
  if (!pass) report.ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

function watch(page, label) {
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const entry = `[${label}] ${msg.text()}`;
    if (phase === 'offline') report.offlineConsoleErrors.push(entry);
    else report.consoleErrors.push(entry);
  });
  page.on('pageerror', (err) => {
    const entry = `[${label}] pageerror: ${err.message}`;
    if (phase === 'offline') report.offlineConsoleErrors.push(entry);
    else report.consoleErrors.push(entry);
  });
}

const browser = await chromium.launch();

try {
  /* ------------------------- 1. self-test page ------------------------- */
  phase = 'selftest';
  const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p0 = await ctx0.newPage();
  watch(p0, 'selftest');
  await p0.goto(`${base}/selftest.html`, { waitUntil: 'load' });
  await p0.waitForSelector('.summary-badge.pass, .summary-badge.fail', { timeout: 20000 });
  const st = await p0.evaluate(() => ({
    badge: document.querySelector('.summary-badge').textContent.trim(),
    cls: document.querySelector('.summary-badge').className,
    failed: Array.from(document.querySelectorAll('.test-item.fail')).map((li) => li.querySelector('.test-name').textContent + ' :: ' + (li.querySelector('.test-error') || {}).textContent),
    total: document.querySelectorAll('.test-item').length,
  }));
  report.selftest = st;
  step('selftest page: all checks pass', st.cls.includes('pass') && st.total >= 20, `${st.badge}, ${st.total} checks${st.failed.length ? ' | failed: ' + st.failed.join(' ; ') : ''}`);
  await p0.screenshot({ path: path.join(shots, 'desktop-selftest.png'), fullPage: true });

  // Generate sample leaf photos from the self-test sample renderer.
  const sampleData = await p0.evaluate(async () => {
    const mod = await import('./js/selftest.js');
    const out = {};
    for (const kind of ['healthy', 'chlorosis', 'overwatering', 'underwatering', 'fungal']) {
      out[kind] = mod.sampleLeafImage(kind).data ? null : null;
      const c = document.createElement('canvas');
      c.width = 260; c.height = 190;
      c.getContext('2d').putImageData(mod.sampleLeafImage(kind), 0, 0);
      out[kind] = c.toDataURL('image/png');
    }
    return out;
  });
  for (const [kind, dataUrl] of Object.entries(sampleData)) {
    fs.writeFileSync(path.join(samplesDir, `${kind}.png`), Buffer.from(dataUrl.split(',')[1], 'base64'));
  }
  step('sample leaf photos generated', Object.keys(sampleData).length === 5, Object.keys(sampleData).join(', '));
  await ctx0.close();

  /* ------------------------- 2. mobile flow ------------------------- */
  phase = 'mobile';
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'en-IN' });
  const m = await mobile.newPage();
  watch(m, 'mobile');
  await m.goto(`${base}/index.html`, { waitUntil: 'load' });
  await m.waitForSelector('#view-scan:not([hidden])');
  await m.waitForTimeout(400);

  const overflowMobile = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  step('mobile: no horizontal overflow on scan view', overflowMobile <= 1, `overflow ${overflowMobile}px`);
  await m.screenshot({ path: path.join(shots, 'mobile-scan.png'), fullPage: true });

  // Generic scan with no plant selected: the result card must not show "null" text.
  await m.setInputFiles('#fileInput', path.join(samplesDir, 'chlorosis.png'));
  await m.waitForFunction(() => !document.getElementById('analyzeBtn').disabled);
  await m.click('#analyzeBtn');
  await m.waitForSelector('#resultCard:not([hidden]) .result-title');
  await m.waitForTimeout(300);
  const generic = await m.evaluate(() => {
    const card = document.getElementById('resultCard');
    return {
      text: card.textContent,
      steps: card.querySelectorAll('.care-steps li').length,
      plantBlock: Boolean(card.querySelector('.mini-facts')),
      plantHeading: [...card.querySelectorAll('h3')].some((el) => /care$/i.test(el.textContent.trim()) && el.textContent.trim() !== 'Care plan'),
      title: card.querySelector('.result-title').textContent,
    };
  });
  step('mobile generic scan (no plant): result card has no "null" text and no plant care block', !/\bnull\b/.test(generic.text) && generic.steps === 3 && !generic.plantBlock && !generic.plantHeading, `${generic.title} · steps=${generic.steps}`);
  await m.screenshot({ path: path.join(shots, 'mobile-scan-generic.png'), fullPage: true });
  await m.click('#resultCard .result-actions .btn.ghost'); // "Scan another leaf"
  await m.waitForTimeout(200);

  // Scan with the chlorosis sample and Tulsi selected.
  await m.selectOption('#scanPlant', 'tulsi');
  await m.setInputFiles('#fileInput', path.join(samplesDir, 'chlorosis.png'));
  await m.waitForFunction(() => !document.getElementById('analyzeBtn').disabled);
  await m.click('#analyzeBtn');
  await m.waitForSelector('#resultCard:not([hidden]) .result-title');
  await m.waitForTimeout(300);
  const scanResult = await m.evaluate(() => ({
    title: document.querySelector('#resultCard .result-title').textContent,
    confidence: document.querySelector('#resultCard .confidence-top strong').textContent,
    steps: Array.from(document.querySelectorAll('#resultCard .care-steps li')).map((li) => li.textContent),
    pct: Array.from(document.querySelectorAll('#resultCard .ratio-pct')).map((n) => n.textContent),
    related: Array.from(document.querySelectorAll('#resultCard .chip')).map((n) => n.textContent.trim()),
    cause: document.querySelector('#resultCard .result-cause').textContent,
  }));
  step('mobile scan: chlorosis photo gives the chlorosis diagnosis', /Chlorosis/.test(scanResult.title), `${scanResult.title} · ${scanResult.confidence}`);
  step('mobile scan: confidence is a percentage between 50 and 97', (() => { const n = parseInt(scanResult.confidence, 10); return n >= 50 && n <= 97; })(), scanResult.confidence);
  step('mobile scan: care plan has 4 steps and starts with the Tulsi tip', scanResult.steps.length === 4 && scanResult.steps[0].startsWith('Tulsi:'), `${scanResult.steps.length} steps · "${scanResult.steps[0].slice(0, 60)}…"`);
  step('mobile scan: color ratios add up to about 100%', (() => { const s = scanResult.pct.map((x) => parseInt(x, 10)).reduce((a, b) => a + b, 0); return s >= 98 && s <= 102; })(), scanResult.pct.join('/'));
  step('mobile scan: related plant chips are shown', scanResult.related.length >= 2, scanResult.related.join(', '));
  await m.screenshot({ path: path.join(shots, 'mobile-scan-result.png'), fullPage: true });

  // Other samples: check each diagnosis through the real UI.
  const samplesExpect = { healthy: 'Healthy leaf', overwatering: 'Overwatering', underwatering: 'Underwatering', fungal: 'Fungal' };
  for (const [kind, expect] of Object.entries(samplesExpect)) {
    await m.click('#resultCard .result-actions .btn.ghost'); // "Scan another leaf"
    await m.setInputFiles('#fileInput', path.join(samplesDir, `${kind}.png`));
    await m.waitForFunction(() => !document.getElementById('analyzeBtn').disabled);
    await m.click('#analyzeBtn');
    await m.waitForSelector('#resultCard:not([hidden]) .result-title');
    await m.waitForTimeout(120);
    const title = await m.textContent('#resultCard .result-title');
    step(`mobile scan: "${kind}" photo → ${expect}`, title.includes(expect), title);
  }

  // Save the last scan (fungal on tulsi) to My Plants.
  await m.click('#resultCard .result-actions .btn.primary');
  await m.waitForSelector('#view-plants:not([hidden]) #addPlantForm:not([hidden])');
  await m.waitForTimeout(300);
  const prefill = await m.evaluate(() => ({
    type: document.getElementById('plantType').value,
    interval: document.getElementById('plantInterval').value,
    photo: !document.getElementById('plantPhotoPreview').hidden,
  }));
  step('save scan → add form is prefilled with plant type, interval and photo', prefill.type === 'tulsi' && prefill.interval === '2' && prefill.photo, JSON.stringify(prefill));
  await m.fill('#plantName', 'Balcony Tulsi');
  // Last watered yesterday with a 1-day interval → due today.
  await m.fill('#plantLastWatered', await m.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }));
  await m.fill('#plantInterval', '1');
  await m.click('#plantSubmitBtn');
  await m.waitForSelector('#addPlantForm[hidden]', { state: 'attached' });
  await m.waitForTimeout(300);

  const dueText = await m.textContent('#dueSection');
  step('dashboard: plant due today appears first in "Needs water today"', dueText.includes('Balcony Tulsi') && /Give water today/.test(dueText), dueText.replace(/\s+/g, ' ').trim().slice(0, 110));
  const overflowPlants = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  step('mobile: no horizontal overflow on plants view', overflowPlants <= 1, `overflow ${overflowPlants}px`);
  await m.screenshot({ path: path.join(shots, 'mobile-plants-due.png'), fullPage: true });

  // Mark watered → due list becomes clear.
  await m.click('#dueSection .due-item .btn.primary');
  await m.waitForTimeout(400);
  const dueAfter = await m.textContent('#dueSection');
  const dueItemsAfter = await m.locator('#dueSection .due-item').count();
  step('dashboard: "Mark watered" clears the plant from today\'s list', dueItemsAfter === 0 && /All plants are fine today/.test(dueAfter) && /Next watering: Balcony Tulsi/.test(dueAfter), dueAfter.replace(/\s+/g, ' ').trim().slice(0, 120));

  // Open the plant and add growth entries.
  await m.click('#plantsSection .plant-name');
  await m.waitForSelector('#view-plant:not([hidden])');
  await m.waitForTimeout(250);
  await m.fill('#growthHeight', '20');
  await m.fill('#growthNote', 'first measure');
  await m.click('.growth-form button[type="submit"]');
  await m.waitForSelector('.chart-svg');
  await m.waitForTimeout(200);
  const g1 = await m.evaluate(() => ({ dots: document.querySelectorAll('.chart-dot').length, items: document.querySelectorAll('.timeline-item').length, label: document.querySelector('.chart-svg').getAttribute('aria-label') }));
  step('growth log: first entry draws one chart point and one timeline item', g1.dots === 1 && g1.items === 1, JSON.stringify(g1));

  await m.fill('#growthDate', await m.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 6); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }));
  await m.fill('#growthHeight', '14.5');
  await m.fill('#growthNote', 'earlier measure');
  await m.click('.growth-form button[type="submit"]');
  await m.waitForTimeout(350);
  const g2 = await m.evaluate(() => ({
    dots: document.querySelectorAll('.chart-dot').length,
    items: document.querySelectorAll('.timeline-item').length,
    stats: document.querySelector('.chart-stats').textContent.replace(/\s+/g, ' ').trim(),
    line: (document.querySelector('.chart-line') || { getAttribute: () => '' }).getAttribute('points'),
    firstTimeline: document.querySelector('.timeline-item .timeline-top strong').textContent,
  }));
  step('growth log: two entries → two chart points, sorted timeline, +5.5 cm total', g2.dots === 2 && g2.items === 2 && /\+5\.5 cm/.test(g2.stats) && g2.firstTimeline === '20 cm', `${JSON.stringify({ dots: g2.dots, items: g2.items, stats: g2.stats, first: g2.firstTimeline })} line="${g2.line}"`);
  await m.screenshot({ path: path.join(shots, 'mobile-plant-detail.png'), fullPage: true });

  // Persistence after reload.
  await m.reload({ waitUntil: 'load' });
  await m.waitForSelector('#view-plant:not([hidden]) .chart-svg');
  const persisted = await m.evaluate(() => document.querySelectorAll('.chart-dot').length);
  step('reload: plant detail and growth chart survive a reload (localStorage)', persisted === 2, `${persisted} dots`);

  // Care view + search.
  await m.goto(`${base}/index.html#care`, { waitUntil: 'load' });
  await m.waitForSelector('#view-care:not([hidden]) .care-card');
  const careAll = await m.locator('#view-care .care-card').count();
  await m.fill('#careSearch', 'tulsi');
  await m.waitForTimeout(150);
  const careTulsi = await m.locator('#view-care .care-card').count();
  await m.fill('#careSearch', 'yellow');
  await m.waitForTimeout(150);
  const careYellow = await m.locator('#view-care .care-card').count();
  await m.fill('#careSearch', '');
  await m.waitForTimeout(150);
  step('care cards: 10 cards, search narrows by name and by symptom', careAll === 10 && careTulsi === 1 && careYellow >= 3, `all=${careAll} tulsi=${careTulsi} yellow=${careYellow}`);
  const overflowCare = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  step('mobile: no horizontal overflow on care view', overflowCare <= 1, `overflow ${overflowCare}px`);
  await m.screenshot({ path: path.join(shots, 'mobile-care.png'), fullPage: true });

  // Theme toggle + light mode screenshot.
  await m.goto(`${base}/index.html#scan`, { waitUntil: 'load' });
  await m.waitForSelector('#view-scan:not([hidden])');
  const themeBefore = await m.getAttribute('html', 'data-theme');
  await m.click('#themeToggle');
  const themeAfter = await m.getAttribute('html', 'data-theme');
  step('theme toggle switches dark ↔ light', themeBefore !== themeAfter && ['dark', 'light'].includes(themeAfter), `${themeBefore} → ${themeAfter}`);
  await m.waitForTimeout(200);
  await m.screenshot({ path: path.join(shots, 'mobile-scan-light.png'), fullPage: true });
  await m.reload({ waitUntil: 'load' });
  const themeKept = await m.getAttribute('html', 'data-theme');
  step('theme choice is saved across reloads', themeKept === themeAfter, `${themeKept}`);
  await m.click('#themeToggle');

  // PWA: manifest + service worker + offline reload + offline scan.
  const swInfo = await m.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return { scope: reg.scope, active: Boolean(reg.active) };
  });
  step('PWA: service worker is active', swInfo.active, swInfo.scope);
  const manifestOk = await m.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    const res = await fetch(link.href);
    const json = await res.json();
    return { name: json.name, icons: (json.icons || []).length, display: json.display, start: json.start_url };
  });
  step('PWA: manifest is valid and linked', /LeafSense/.test(manifestOk.name || '') && manifestOk.icons >= 3 && manifestOk.display === 'standalone', JSON.stringify(manifestOk));

  phase = 'offline';
  await mobile.setOffline(true);
  await m.goto(`${base}/index.html#scan`, { waitUntil: 'load' });
  await m.waitForSelector('#view-scan:not([hidden])', { timeout: 8000 });
  await m.waitForTimeout(500);
  const offlineInfo = await m.evaluate(() => ({ net: document.getElementById('netText').textContent, online: navigator.onLine }));
  await m.setInputFiles('#fileInput', path.join(samplesDir, 'fungal.png'));
  await m.waitForFunction(() => !document.getElementById('analyzeBtn').disabled, null, { timeout: 8000 });
  await m.click('#analyzeBtn');
  await m.waitForSelector('#resultCard:not([hidden]) .result-title', { timeout: 8000 });
  await m.waitForTimeout(200);
  const offlineTitle = await m.textContent('#resultCard .result-title');
  step('offline: app reloads from cache and scans a leaf with no network', /Fungal/.test(offlineTitle), `pill="${offlineInfo.net}" · ${offlineTitle}`);
  await m.screenshot({ path: path.join(shots, 'mobile-offline-result.png'), fullPage: true });
  await mobile.setOffline(false);
  await mobile.close();

  /* ------------------------- 3. desktop ------------------------- */
  phase = 'desktop';
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const d = await desk.newPage();
  watch(d, 'desktop');
  await d.goto(`${base}/index.html`, { waitUntil: 'load' });
  await d.waitForSelector('#view-scan:not([hidden])');
  const overflowDesk = await d.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  step('desktop: no horizontal overflow on scan view', overflowDesk <= 1, `overflow ${overflowDesk}px`);

  // Generic scan on desktop (no plant selected).
  await d.setInputFiles('#fileInput', path.join(samplesDir, 'healthy.png'));
  await d.waitForFunction(() => !document.getElementById('analyzeBtn').disabled);
  await d.click('#analyzeBtn');
  await d.waitForSelector('#resultCard:not([hidden]) .result-title');
  await d.waitForTimeout(300);
  const deskGeneric = await d.evaluate(() => {
    const card = document.getElementById('resultCard');
    return { text: card.textContent, plantBlock: Boolean(card.querySelector('.mini-facts')), title: card.querySelector('.result-title').textContent };
  });
  step('desktop generic scan (no plant): result card has no "null" text and no plant care block', !/\bnull\b/.test(deskGeneric.text) && !deskGeneric.plantBlock, deskGeneric.title);
  await d.screenshot({ path: path.join(shots, 'desktop-scan-generic.png'), fullPage: true });
  await d.click('#resultCard .result-actions .btn.ghost');
  await d.waitForTimeout(200);

  await d.selectOption('#scanPlant', 'rose');
  await d.setInputFiles('#fileInput', path.join(samplesDir, 'fungal.png'));
  await d.waitForFunction(() => !document.getElementById('analyzeBtn').disabled);
  await d.click('#analyzeBtn');
  await d.waitForSelector('#resultCard:not([hidden]) .result-title');
  await d.waitForTimeout(300);
  const deskTitle = await d.textContent('#resultCard .result-title');
  step('desktop scan: fungal photo → Fungal leaf spots', /Fungal/.test(deskTitle), deskTitle);
  const scanGridCols = await d.evaluate(() => getComputedStyle(document.querySelector('.scan-grid')).gridTemplateColumns.split(' ').length);
  step('desktop: scan card and result show side by side', scanGridCols === 2, `${scanGridCols} columns`);
  await d.screenshot({ path: path.join(shots, 'desktop-scan-result.png'), fullPage: true });
  await d.goto(`${base}/index.html#plants`, { waitUntil: 'load' });
  await d.waitForSelector('#view-plants:not([hidden])');
  await d.waitForTimeout(250);
  await d.screenshot({ path: path.join(shots, 'desktop-plants-empty.png'), fullPage: true });
  await d.goto(`${base}/index.html#care`, { waitUntil: 'load' });
  await d.waitForSelector('#view-care:not([hidden]) .care-card');
  await d.waitForTimeout(250);
  const overflowDeskCare = await d.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  step('desktop: no horizontal overflow on care view', overflowDeskCare <= 1, `overflow ${overflowDeskCare}px`);
  await d.screenshot({ path: path.join(shots, 'desktop-care.png'), fullPage: true });
  await desk.close();
} catch (err) {
  report.ok = false;
  console.error('CHECK CRASHED:', err && err.stack ? err.stack : err);
} finally {
  await browser.close();
}

step('console errors: zero in online phases', report.consoleErrors.length === 0, report.consoleErrors.join(' | ') || 'none');
if (report.offlineConsoleErrors.length) console.log('note: console messages during offline phase:', report.offlineConsoleErrors.join(' | '));

fs.writeFileSync(path.join(tmp, 'browser-check.json'), JSON.stringify(report, null, 2));
console.log(report.ok ? '\nALL BROWSER CHECKS PASSED' : '\nSOME BROWSER CHECKS FAILED');
process.exit(report.ok ? 0 : 1);
