# LeafSense 🌿

**Point your camera at a leaf. Know what is wrong in 5 seconds, offline.**

LeafSense is an offline plant health scanner that runs fully in your browser. Take a photo of one leaf, and LeafSense reads the pixels on your phone, finds what is wrong (yellowing, overwatering, underwatering, fungal spots, or a healthy leaf), and gives you a 3–4 step care plan. No server, no account, no AI service, no paid API, no upload.

- **Live app (GitHub Pages):** https://udworld6-cell.github.io/leafsense/
- **Self-test page:** https://udworld6-cell.github.io/leafsense/selftest.html
- **Repo:** https://github.com/udworld6-cell/leafsense
- **Licence:** MIT

Built for **CrackleHacks 2026** — theme: **Plants**.

---

## 60-second demo

1. Open https://udworld6-cell.github.io/leafsense/ on a phone (or on a desktop browser).
2. On **Scan**, pick a plant from the dropdown (optional, for example *Tulsi*).
3. Tap **Take photo** (opens the camera on a phone) or **Choose photo**. A plain leaf photo on a light background works best.
4. Tap **Analyze leaf**. In under a second you see:
   - the diagnosis and a **confidence percentage**,
   - **what this means** (the cause in plain words),
   - the **leaf color breakdown** (green / yellow / dry tan / soft brown / dark, in % of leaf area),
   - a **care plan** of 3–4 steps, where the first step comes from that plant's care card,
   - related plants that often show the same problem.
5. Tap **Save to My Plants**. The plant is added with its watering interval and photo.
6. Open **My Plants**. **Needs water today** is always the first card. Tap **💧 Mark watered** to log it.
7. Open a plant → **Growth log**: add a height in cm and a note. A plain-SVG line chart and the timeline update at once.
8. Open **Care**: search 10 plant cards by name (`tulsi`, `money`, `pudina`) or by symptom (`yellow leaves`, `brown`).
9. Tap the ☀️ / 🌙 button to switch light and dark theme.
10. Turn on airplane mode and reload. The app still opens, scans, and saves plants, because everything is cached on the device.

To try a scan without a leaf photo at hand, use a real leaf photo from your phone gallery, or open `selftest.html` to see the five sample cases the tests use.

---

## Features

### 1. Photo → leaf scan (on-device pixel analysis)
- Reads the photo from a camera capture or file picker into a `<canvas>`.
- Downsamples the image to a grid of at most 96 columns and classifies each cell by color (hue, saturation, brightness) into **green, yellow, dry tan, soft brown, dark, or background**.
- Keeps only the largest connected leaf region, so the table, pot, or wall around the leaf is ignored.
- Finds the leaf edge and compares it with the leaf interior. Damage at the edge means watering problems. Damage inside the leaf means spots.
- Counts separate brown/dark spots inside the leaf to detect fungal leaf spots.
- Scores five diagnoses and turns the margin between the best two into a confidence percentage:

  | Diagnosis | Pixel signals it looks for |
  | --- | --- |
  | Healthy | Mostly even green, few defects |
  | Nitrogen / Chlorosis (yellowing) | Large yellow area spread over the leaf |
  | Overwatering (brown, mushy edges) | Soft brown / dark tissue, concentrated on the leaf edge |
  | Underwatering (dry, scorched edges) | Dry tan and yellow tissue on the leaf edge, little brown rot |
  | Fungal leaf spots | Several separate brown/dark spots inside the leaf, away from the edge |

- Each result shows the cause, the color breakdown, the signals, and a **3–4 step care plan**. The first step is taken from the selected plant's care card.

### 2. My Plants dashboard
- Each plant has a name, photo, last watering date, and watering interval (1–60 days). Saved in `localStorage`.
- **Needs water today** is shown first on the dashboard, sorted most-overdue first, with a one-tap **Mark watered** button.
- A badge on the **My Plants** tab shows how many plants need water today.
- Add, edit, and delete plants. Photos are resized to 320 px JPEG before saving so storage stays small.
- If the phone storage is full, the form shows a clear message instead of losing data silently.

### 3. Growth log
- Add entries with date, height in cm, and a note.
- Entries are sorted by date. A timeline list shows them newest first.
- A **line chart is drawn as plain SVG** (no chart library): grid lines, area fill, line, dots, y-axis in cm, x-axis dates, and the total growth since the first entry.
- Works with one entry, equal heights, or bad rows (no `NaN` ever reaches the SVG).

### 4. Care cards
- 10 plants: Money Plant, Snake Plant, Tulsi, Aloe Vera, Rose, Mint, Tomato, Chilli, Lemon, Hibiscus.
- Each card has **light, water, soil, common problem**, and fixes for the common problems.
- Search by plant name, local name (`pudina`, `gulab`), or symptom (`yellow leaves`, `fungus`).
- The same data is used by the scan care plan and by the plant detail page.

### 5. Self-test page (`selftest.html`)
- **35 checks** that run in the browser in about 0.2 seconds. No test library.
- Groups: Color analysis, Diagnosis (on five canvas-drawn sample leaves), Result card, Care cards, Watering dates, Growth chart, Storage.

### 6. Mobile-first PWA
- Works on a phone screen first; desktop gets a two-column scan layout.
- Dark and light theme, saved between visits, with the system preference as the default.
- `manifest.webmanifest` + icons + service worker → installable and fully offline.
- No frameworks, no build step, no CDN, no external fonts. HTML, CSS, and JavaScript only.

---

## Tech

- **HTML5**, **CSS** (custom properties, grid, `color-mix`, `backdrop-filter`, `prefers-color-scheme`, `prefers-reduced-motion`)
- **JavaScript (ES modules)**, no framework and no bundler
- **Canvas API**: `drawImage` + `getImageData` for the scan; resizing photos before saving
- **SVG** built with `document.createElementNS` for the growth chart
- **localStorage** for plants, growth logs, and theme
- **Service Worker + Web App Manifest** for offline and install
- **GitHub Pages** for hosting
- Dev-only tools: Node static server (`tools/serve.mjs`), icon generator (`tools/make-icons.mjs`), and Playwright browser checks (`tools/browser-check.mjs`). They are not loaded by the app.

### Files

```
index.html              main app (Scan, My Plants, plant detail, Care)
selftest.html           self-test page
css/styles.css          all styles, dark + light themes
js/core.js              color math, grid analysis, diagnoses, care cards, care plans (pure logic)
js/store.js             date math, watering schedule, chart geometry, localStorage store (pure logic)
js/app.js               UI, routing, scan flow, rendering
js/result.js            builds the scan result card (plain nodes, no app state)
js/selftest.js          35 checks + sample leaf image generator
sw.js                   service worker (cache-first app shell)
manifest.webmanifest    PWA manifest
icons/                  app icon source (SVG) + generated PNG icons (192, 512, maskable 512)
tools/                  local server, icon generator, browser check (development only)
.github/workflows/      GitHub Pages deploy workflow (generates icons, deploys)
```

---

## How offline works

1. On the first visit, `js/app.js` registers `sw.js`.
2. The service worker pre-caches the whole app shell: both HTML pages, the CSS, all five JS modules, the manifest, and the icons.
3. After that, every request is answered **from the cache first**. When the network is available, the service worker also refreshes the cached copy in the background.
4. If the app is opened with no network and a page is not in the cache, the service worker returns the cached `index.html`.
5. The scan, the diagnosis, the care cards, the dashboard, and the growth log never call the network. The only network requests the app can make are for its own static files.

The header pill shows **Offline ready** once the service worker is active. In airplane mode it shows **Offline · works**.

To install: open the site in Chrome or Edge and use **Install app** in the header (or the browser's *Add to Home screen*). On iOS use Safari → Share → *Add to Home Screen*.

---

## How the self-test runs

Open `selftest.html` (or the **Self-test** tab in the app). The page:

1. draws five sample leaves on a canvas (healthy, chlorosis, overwatering, underwatering, fungal) plus a blank photo,
2. reads the pixels back with `getImageData`,
3. runs the same `analyzeImageData()` function the scanner uses and checks the diagnosis,
4. checks pixel classification, care data, care plans, watering date math, chart geometry, the result card, and the storage round-trip,
5. shows **passed / failed** per check, with the error text when a check fails.

The current result is **35/35 passed**. Open the browser console while it runs: there are no errors.

---

## Run locally

```bash
# any static server works; a tiny one is included
node tools/make-icons.mjs   # writes icons/*.png from icons/icon.svg (already in the repo; the Pages workflow runs it too)
node tools/serve.mjs 3000
# then open http://localhost:3000/
```

Service workers need `http://localhost` or HTTPS. Opening `index.html` directly from a file (`file://`) works for scanning, plants, and care, but not for offline caching.

Optional browser checks (development only):

```bash
npm install
node tools/browser-check.mjs http://localhost:3000
```

The check script runs the self-test page, the full mobile scan → save → water → growth → care flow, a theme test, a service-worker offline test, and desktop checks, then reports console errors.

---

## Honest limits

- LeafSense is a **color and pattern heuristic**, not a lab test and not a trained AI model. It reads color ratios and spot shapes. It cannot see root rot, pests, or nutrient levels directly; it uses what a leaf looks like.
- A photo with **one leaf on a plain, light background** gives the best result. A busy background in leaf colors (wood, soil) can confuse the ratios.
- Confidence is a measure of how clearly the pixel evidence points to one diagnosis. It is not a medical-grade probability.

## Licence

MIT — see [LICENSE](LICENSE).
