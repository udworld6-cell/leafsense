# Devpost submission — LeafSense

**Project name:** LeafSense

**Tagline:** Point your camera at a leaf. Know what is wrong in 5 seconds, offline.

**Live demo:** https://udworld6-cell.github.io/leafsense/

**GitHub repo:** https://github.com/udworld6-cell/leafsense

**Demo video:** `[DEMO VIDEO LINK — TO BE ADDED]`

---

## Inspiration

Every balcony gardener in India has asked the same question: “Why are my tulsi leaves turning yellow?” The usual answer is a web search that needs internet, an app that needs an account, or a plant clinic that needs money. Most plant problems are visible in the leaf itself: yellowing, brown mushy edges, dry papery edges, small dark spots. A phone camera can see that.

We also wanted to prove that a useful plant-health tool does not need a paid API or a cloud AI service. A leaf photo is just pixels. A phone browser can read those pixels itself, offline, in under a second. That is LeafSense: plant health and care that stays on your device.

## What it does

- **Leaf scan:** Take or choose a photo of one leaf. LeafSense reads the pixels on the device and gives one of five diagnoses: healthy, nitrogen / chlorosis (yellowing), overwatering (brown, mushy edges), underwatering (dry, scorched edges), or fungal leaf spots. Each result shows a confidence percentage, the cause in plain words, a leaf color breakdown (green / yellow / dry tan / soft brown / dark), the pixel signals it found, and a 3–4 step care plan.
- **My Plants dashboard:** Each plant has a name, photo, last watering date, and watering interval, saved on the device. The plants that need water today appear first, with a one-tap “Mark watered” button. A badge on the tab shows how many plants are due.
- **Growth log:** For each plant, add height (cm) and notes over time. LeafSense shows a timeline and a line chart drawn as plain SVG, with no chart library.
- **Care cards:** 10 common plants (money plant, snake plant, tulsi, aloe vera, rose, mint, tomato, chilli, lemon, hibiscus) with light, water, soil, and common problems. Search by name, local name, or symptom. The same data feeds the scan care plans.
- **Self-test page:** 34 checks that run in the browser and show pass/fail. They draw sample leaves on a canvas, read the pixels back, and check that the analyzer gives the right diagnosis, plus storage, watering date math, and chart math.
- **Works offline:** A PWA with a manifest and a service worker. After the first load, the whole app runs with no network. Nothing is uploaded. No account, no paid API, no AI service.

## How we built it

LeafSense is pure HTML, CSS, and JavaScript with no framework and no build step.

1. **Photo to pixels.** The photo is drawn onto a canvas and resized to at most 560 px. The analysis downsamples it to a grid of at most 96 columns.
2. **Color classes.** Each grid cell is converted from RGB to hue/saturation/value and sorted into green, yellow, dry tan, soft brown, dark, or background. Background colors (white, grey, blue) are ignored.
3. **Leaf mask.** A flood fill keeps only the largest connected leaf region, so a table or wall around the leaf does not count.
4. **Edge vs. inside.** The code marks the cells on the border of the leaf region. Damage on the edge points to watering problems; damage inside points to spots. An “edge enrichment” value measures how concentrated the damage is at the edge.
5. **Spots.** Separate brown/dark blobs that sit fully inside the leaf and are small count as lesions. Several lesions mean fungal leaf spots.
6. **Diagnosis and confidence.** Five scores are computed from the ratios and the lesion count. The winning score and the runner-up are turned into a confidence percentage, so a clear photo gives high confidence and a mixed photo gives lower confidence.
7. **Care plan.** The diagnosis supplies three steps. If the user picked a plant, the first step is replaced by that plant’s own fix from its care card, and its water, light, and soil notes are shown with the steps.
8. **Storage.** Plants, growth entries, and the theme are stored in `localStorage`. Photos are resized to 320 px JPEG so they fit easily.
9. **Offline.** A service worker pre-caches the app shell and answers requests cache-first, with a background refresh. A manifest and icons make the app installable.
10. **Testing.** The self-test page runs screenshots-free, in-browser checks on canvas-drawn sample leaves and on the pure logic modules. A Playwright script drives the real UI on a mobile and a desktop viewport, including an airplane-mode reload and scan.

## Challenges

- **Telling overwatering from underwatering and from fungus.** All three can look brown or yellow. The answer was space: overwatering is soft, dark brown damage at the edge; underwatering is dry, tan damage at the edge; fungus is separate spots inside the leaf. Splitting brown from tan in color space and comparing the edge with the interior separates the three cases.
- **Ignoring the background.** A leaf rarely fills the whole photo. Keeping only the largest connected leaf region removes most of the table, pot, and wall.
- **No root access on the test machine.** The browser test needed system libraries that were not installed, so we wrote a small helper that downloads and unpacks the needed Ubuntu packages into the project’s temp folder. The app itself never uses it.
- **Testing without real leaves.** There were no physical leaves to photograph while building, so we drew five synthetic leaf images on a canvas and tested the whole pipeline against them. We also tested with photos in the real UI. Real photos with uneven light are harder than clean samples, and the app tells the user how to take a better photo.
- **Storage limits.** Photos can hit the localStorage quota quickly. Resizing them and catching the quota error with a clear message keeps the app from breaking.

## What we learned

- A small, well-chosen set of color and shape features can give a useful diagnosis. You do not need a big model when the question is “where is the damage, and what color is it?”
- Offline-first is a design decision, not a feature added at the end. Because there is no server, there was no API key, no loading state, no failure mode from a dead network, and no privacy question about where the photo goes.
- Confidence is easier to trust when it follows the evidence. A healthy leaf with even green gives about 94%, while a mixed photo gives less.
- Writing tests that draw real sample images and read the pixels back catches mistakes that unit tests on helper functions miss.

## What's next

- A guided crop step, so the user can draw a box around one leaf and get cleaner results on busy backgrounds.
- A comparison history: scan the same plant again next week and show whether the leaf is getting better.
- More plants and regional languages for the care cards.
- Optional on-device machine-learning model (TensorFlow.js) as a second opinion, still with no server.
- Reminders for watering and growth check-ins through the installed PWA.
- Calibration against real leaf photos from gardeners, with a note on each diagnosis that the tool is a guide, not a lab test.

## Technologies

HTML, CSS, JavaScript, Canvas API, SVG, localStorage, Service Workers, Web App Manifest, PWA, GitHub Pages

## Built with

`html` `css` `javascript` `canvas-api` `service-worker` `pwa` `localstorage` `svg` `github-pages` `offline-first` `no-frameworks` `web-app-manifest`
