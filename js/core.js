// LeafSense core: pure, DOM-free logic shared by the app and the self-test page.
// Everything here runs on the device. No network, no AI service, no library.

/* ------------------------------------------------------------------ */
/* Color helpers                                                       */
/* ------------------------------------------------------------------ */

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// r, g, b are 0..255. Returns hue 0..360, saturation 0..1, value 0..1.
export function rgbToHsv(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

// One pixel -> one of: green, yellow, tan, brown, dark, background.
//   green  : healthy chlorophyll
//   yellow : chlorosis (lost chlorophyll)
//   tan    : dry, papery tissue (underwatering / scorched edge)
//   brown  : soft, dark-brown tissue (rot / overwatering)
//   dark   : near-black tissue (advanced rot or spot core)
//   background : white, grey, blue, purple ... ignored by the analysis
export function classifyPixel(r, g, b) {
  const { h, s, v } = rgbToHsv(r, g, b);
  if (v < 0.12) return 'dark';
  if (s < 0.15) {
    if (v > 0.6) return 'background';
    return v < 0.3 ? 'dark' : 'background';
  }
  if (h >= 65 && h < 175) return 'green';
  if (h >= 42 && h < 65) return 'yellow';
  if (h >= 18 && h < 42) return v < 0.48 ? 'brown' : 'tan';
  if (h < 18 || h >= 340) return v < 0.45 ? 'brown' : 'tan';
  return 'background'; // blue / purple / magenta: not leaf
}

export const LEAF_CLASSES = ['green', 'yellow', 'tan', 'brown', 'dark'];

/* ------------------------------------------------------------------ */
/* Grid + image analysis                                               */
/* ------------------------------------------------------------------ */

// Downsample an ImageData-like object to a small grid of color classes.
// Max 96 columns keeps the analysis fast on any phone.
export function buildGrid(imageData, maxCols = 96) {
  const width = imageData.width, height = imageData.height, data = imageData.data;
  const cols = Math.max(1, Math.min(width, maxCols));
  const rows = Math.max(1, Math.round((cols * height) / width));
  const cells = new Array(cols * rows);
  for (let ry = 0; ry < rows; ry++) {
    const y0 = Math.floor((ry * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((ry + 1) * height) / rows));
    for (let cx = 0; cx < cols; cx++) {
      const x0 = Math.floor((cx * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * width) / cols));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1 && y < height; y++) {
        for (let x = x0; x < x1 && x < width; x++) {
          const p = (y * width + x) * 4;
          r += data[p]; g += data[p + 1]; b += data[p + 2]; n++;
        }
      }
      cells[ry * cols + cx] = n ? classifyPixel(r / n, g / n, b / n) : 'background';
    }
  }
  return { cols, rows, cells };
}

function findComponents(grid, accept) {
  const { cols, rows, cells } = grid;
  const seen = new Uint8Array(cols * rows);
  const comps = [];
  const stack = [];
  for (let i = 0; i < cells.length; i++) {
    if (seen[i] || !accept(cells[i], i)) continue;
    const comp = [];
    let touchesEdge = false;
    seen[i] = 1;
    stack.push(i);
    while (stack.length) {
      const cur = stack.pop();
      comp.push(cur);
      const cx = cur % cols, cy = (cur - cx) / cols;
      if (cx === 0 || cy === 0 || cx === cols - 1 || cy === rows - 1) touchesEdge = true;
      const nb = [];
      if (cx > 0) nb.push(cur - 1);
      if (cx < cols - 1) nb.push(cur + 1);
      if (cy > 0) nb.push(cur - cols);
      if (cy < rows - 1) nb.push(cur + cols);
      for (const n of nb) {
        if (!seen[n] && accept(cells[n], n)) { seen[n] = 1; stack.push(n); }
      }
    }
    comps.push({ cells: comp, touchesEdge });
  }
  return comps;
}

// Core analysis on a classified grid. Returns ratios + diagnosis.
export function analyzeGrid(grid) {
  const { cols, rows, cells } = grid;
  const isLeaf = (c) => LEAF_CLASSES.includes(c);

  // 1. Keep the largest connected leaf region. Small stray objects (a pot,
  //    a table corner) are ignored.
  const leafComps = findComponents(grid, isLeaf);
  if (!leafComps.length) {
    return { empty: true, reason: 'No leaf-colored pixels found. Fill the frame with one leaf on a plain, light background.' };
  }
  leafComps.sort((a, b) => b.cells.length - a.cells.length);
  const leafArea = leafComps[0].cells.length;
  if (leafArea < 12) {
    return { empty: true, reason: 'The leaf is too small in the photo. Move closer and fill the frame.' };
  }
  const inLeaf = new Uint8Array(cols * rows);
  for (const i of leafComps[0].cells) inLeaf[i] = 1;

  // 2. Boundary vs interior of that leaf region.
  const counts = { green: 0, yellow: 0, tan: 0, brown: 0, dark: 0 };
  const edgeCounts = { green: 0, yellow: 0, tan: 0, brown: 0, dark: 0 };
  const boundary = new Uint8Array(cols * rows);
  let boundaryTotal = 0;
  for (const i of leafComps[0].cells) {
    const cx = i % cols, cy = (i - cx) / cols;
    let isEdge = cx === 0 || cy === 0 || cx === cols - 1 || cy === rows - 1;
    if (!isEdge) {
      const nb = [i - 1, i + 1, i - cols, i + cols];
      for (const n of nb) if (!inLeaf[n]) { isEdge = true; break; }
    }
    const c = cells[i];
    counts[c]++;
    if (isEdge) { boundary[i] = 1; boundaryTotal++; edgeCounts[c]++; }
  }

  const r = {};
  for (const c of LEAF_CLASSES) r[c] = counts[c] / leafArea;
  const edge = {};
  for (const c of LEAF_CLASSES) edge[c] = boundaryTotal ? edgeCounts[c] / boundaryTotal : 0;

  // 3. Lesions: brown/dark blobs fully inside the leaf, small, not on the edge.
  //    Several separate blobs = fungal spots.
  const blobComps = findComponents(grid, (c, i) => inLeaf[i] && (c === 'brown' || c === 'dark'));
  let lesionCount = 0, lesionArea = 0;
  const maxLesion = Math.max(6, Math.floor(leafArea * 0.15));
  for (const comp of blobComps) {
    if (comp.touchesEdge) continue;
    if (comp.cells.some((i) => boundary[i])) continue;
    if (comp.cells.length < 3 || comp.cells.length > maxLesion) continue;
    lesionCount++;
    lesionArea += comp.cells.length;
  }
  const lesionShare = lesionArea / leafArea;

  // 4. Edge enrichment: is the damage concentrated at the edge?
  const ratio = (part, whole) => (whole > 0.02 ? clamp((part / whole - 1) / 1.5, 0, 1) : 0);
  const dryShare = r.tan + r.yellow;
  const rotShare = r.brown + r.dark;
  const dryEnrichment = ratio(edge.tan + edge.yellow, dryShare);
  const rotEnrichment = ratio(edge.brown + edge.dark, rotShare);

  // 5. Scores for the five diagnoses.
  const { green: g, yellow: y, tan: t, brown: b, dark: d } = r;
  const bad = y + t + b + d;
  const scores = {};
  scores.healthy = clamp(g - 2.2 * bad, 0, 1);
  scores.chlorosis = clamp((1.15 * y + 0.3 * t) * (b + d <= 0.3 * y + 0.03 ? 1 : 0.55), 0, 1.3);
  scores.overwatering = clamp(1.15 * b + 1.0 * d + 0.3 * t * rotEnrichment, 0, 1.3);
  scores.underwatering = clamp(1.25 * t + 0.65 * y * dryEnrichment, 0, 1.3);
  scores.fungal = clamp(
    (lesionCount >= 2 ? 0.5 + 0.12 * Math.min(lesionCount - 2, 4) + 1.2 * lesionShare : 0) +
      0.9 * (b + d) * (1 - rotEnrichment) - 0.4 * rotEnrichment,
    0, 1.3
  );

  // 6. Pick the winner and turn the margin into a confidence percentage.
  let diagnosisId = 'healthy', top = -1, second = 0;
  for (const id of Object.keys(scores)) {
    const s = scores[id];
    if (s > top) { second = top < 0 ? 0 : top; top = s; diagnosisId = id; }
    else if (s > second) second = s;
  }
  if (top < 0.05) { diagnosisId = 'healthy'; top = Math.max(top, 0.05); }
  const confidence = Math.round(100 * clamp(0.55 + 0.42 * (top / (top + second + 0.05)), 0.5, 0.97));

  const metrics = {
    leafArea,
    lesionCount,
    lesionShare: round3(lesionShare),
    dryEnrichment: round3(dryEnrichment),
    rotEnrichment: round3(rotEnrichment),
    boundaryShare: round3(boundaryTotal / leafArea),
  };

  return {
    empty: false,
    diagnosisId,
    confidence,
    scores,
    metrics,
    ratios: {
      green: round3(r.green), yellow: round3(r.yellow), tan: round3(r.tan),
      brown: round3(r.brown), dark: round3(r.dark),
    },
    percentages: {
      green: Math.round(r.green * 100), yellow: Math.round(r.yellow * 100),
      tan: Math.round(r.tan * 100), brown: Math.round(r.brown * 100),
      dark: Math.round(r.dark * 100),
    },
  };
}

function round3(n) { return Math.round(n * 1000) / 1000; }

// Full pipeline for an ImageData-like object.
export function analyzeImageData(imageData, maxCols = 96) {
  return analyzeGrid(buildGrid(imageData, maxCols));
}

/* ------------------------------------------------------------------ */
/* Care cards: 10 common plants                                        */
/* ------------------------------------------------------------------ */

export const CARE_PLANTS = [
  {
    id: 'money-plant', name: 'Money Plant', aka: 'Pothos, Golden Pothos', emoji: '🪴',
    light: 'Bright indirect light. It also grows in medium light, but the leaves get less variegated. Keep it away from direct afternoon sun.',
    water: 'Water when the top 2–3 cm of soil is dry, about every 7 days in summer and 10–12 days in winter. It hates standing water.',
    soil: 'Loose, well-draining potting mix with coco peat or compost. A pot with a drainage hole is a must.',
    problem: 'Yellow leaves usually mean too much water or too little fertilizer. Brown crispy tips mean dry air or low humidity.',
    fix: { chlorosis: 'Feed with a balanced, diluted fertilizer once a month. Pothos is a hungry grower.', overwatering: 'Let the top soil dry fully before the next watering. Check that the drainage hole is open.', underwatering: 'Give a deep watering until water drains out, then mist the leaves.', fungal: 'Remove spotted leaves and water at the soil level only.' },
    waterDays: 7,
  },
  {
    id: 'snake-plant', name: 'Snake Plant', aka: 'Sansevieria, Mother-in-law’s tongue', emoji: '🌱',
    light: 'Tolerates low light and loves bright indirect light. Direct sun can scorch the leaves.',
    water: 'Water only when the soil is fully dry, about every 14–21 days. In winter, once a month is enough.',
    soil: 'Gritty, fast-draining mix: regular potting soil with sand or perlite. Never let it sit in water.',
    problem: 'Mushy brown base = overwatering and root rot. Wrinkled, folded leaves = underwatering. Brown dry tips = low humidity or fluoride in tap water.',
    fix: { overwatering: 'Stop watering for 2–3 weeks and move the pot to a brighter, airy spot. Cut mushy leaves at the base.', underwatering: 'Soak the pot and let it drain. Leaves plump up within a few days.', fungal: 'Wipe leaves dry and keep the soil surface dry; snake plants rot fast in wet soil.' },
    waterDays: 14,
  },
  {
    id: 'tulsi', name: 'Tulsi', aka: 'Holy Basil', emoji: '🌿',
    light: 'Full sun to bright light for 5–6 hours a day. More sun means more aroma and bigger leaves.',
    water: 'Water daily in summer and every 2–3 days in cooler months. Keep the soil lightly moist, not soggy.',
    soil: 'Well-drained loamy soil rich in compost. A 25–30 cm pot with drainage works well.',
    problem: 'Yellowing lower leaves = too much water or poor drainage. Wilting in the afternoon = needs water. Black spots = fungal leaf spot after rain.',
    fix: { chlorosis: 'Add a handful of compost or vermicompost and pinch the top shoots to encourage fresh growth.', overwatering: 'Reduce watering and loosen the top soil so it dries between waterings.', underwatering: 'Water in the morning and keep the pot in partial shade for a day.', fungal: 'Remove spotted leaves and avoid wetting the foliage. Water only at the base.' },
    waterDays: 2,
  },
  {
    id: 'aloe-vera', name: 'Aloe Vera', aka: 'Ghritkumari', emoji: '🪴',
    light: 'Bright indirect light or gentle morning sun. Too much harsh sun turns leaves red-brown.',
    water: 'Drought tolerant. Water every 14–21 days and let the soil dry completely between waterings.',
    soil: 'Sandy cactus mix with perlite. A terracotta pot helps the soil dry fast.',
    problem: 'Flat, thin, curling leaves = underwatering. Soft, brown, collapsing leaves = overwatering. Brown spots = sunburn or a fungal infection.',
    fix: { overwatering: 'Take the plant out, cut any rotten roots and repot in dry cactus mix. Wait a week before watering.', underwatering: 'Water deeply, then wait until the leaves feel firm again.', fungal: 'Move it to more air flow, remove the spotted leaf and keep leaves dry.' },
    waterDays: 14,
  },
  {
    id: 'rose', name: 'Rose', aka: 'Gulab', emoji: '🌹',
    light: 'At least 5–6 hours of direct sun every day. Roses flower poorly in shade.',
    water: 'Water deeply 2–3 times a week in summer, at the base of the plant. Keep leaves dry to avoid fungus.',
    soil: 'Rich, slightly acidic loamy soil with compost and good drainage.',
    problem: 'Yellow leaves with green veins = iron or magnesium deficiency. Black spots with yellow halos = black spot fungus. Drooping = underwatering.',
    fix: { chlorosis: 'Apply a rose fertilizer with micronutrients (iron, magnesium) every 2 weeks.', fungal: 'Remove affected leaves, clean the ground below, and spray neem oil every 7–10 days.', underwatering: 'Water deeply in the morning and add mulch to hold moisture.', overwatering: 'Let the top 3 cm dry out, then water at the base only.' },
    waterDays: 3,
  },
  {
    id: 'mint', name: 'Mint', aka: 'Pudina', emoji: '🌿',
    light: 'Bright light with 3–4 hours of morning sun. Afternoon shade is fine in hot cities.',
    water: 'Loves moisture. Water every 1–2 days in summer and keep the soil evenly damp.',
    soil: 'Moist, fertile soil with compost. Mint spreads fast, so grow it in its own pot.',
    problem: 'Wilting and dry brown edges = underwatering. Yellow lower leaves = soggy soil or too little light. Rust-colored spots = mint rust fungus.',
    fix: { underwatering: 'Water daily and keep the pot in a saucer with a little water in summer.', chlorosis: 'Move to brighter light and feed with a nitrogen-rich fertilizer every 3 weeks.', fungal: 'Cut back affected stems, thin the plant for air flow and remove fallen leaves.' },
    waterDays: 1,
  },
  {
    id: 'tomato', name: 'Tomato', aka: 'Tamatar', emoji: '🍅',
    light: '6–8 hours of direct sun. A sunny balcony facing south or east is ideal.',
    water: 'Water deeply every 2 days in summer. Keep the soil evenly moist so fruits do not crack.',
    soil: 'Nutrient-rich soil with compost and a little sand. Needs a pot of at least 12 inches.',
    problem: 'Yellow leaves from the bottom up = nitrogen deficiency. Brown leathery patch on the fruit bottom = blossom end rot (calcium + uneven water). Curled leaves = heat or underwatering.',
    fix: { chlorosis: 'Feed with nitrogen-rich compost or vermicompost tea every 10 days.', underwatering: 'Mulch the pot and water on a regular schedule; do not let it dry out completely.', fungal: 'Remove spotted leaves, stake the plant for air flow and water at the base.' },
    waterDays: 2,
  },
  {
    id: 'chilli', name: 'Chilli', aka: 'Mirchi', emoji: '🌶️',
    light: 'Warm spot with 5–6 hours of sun. Protect it from cold wind.',
    water: 'Water every 2–3 days in summer; let the top 2 cm dry before watering again.',
    soil: 'Well-drained loamy soil with compost. Chilli hates waterlogged roots.',
    problem: 'Leaves curling upward = heat stress or pests. Yellowing = overwatering or nitrogen deficiency. Wilting even in wet soil = root rot.',
    fix: { overwatering: 'Hold water for a few days, loosen the soil and check drainage.', chlorosis: 'Feed with compost tea and add a pinch of Epsom salt (magnesium) once a month.', underwatering: 'Water slowly until it drains, and move the pot out of the hottest afternoon sun.', fungal: 'Remove spotted leaves and avoid overhead watering.' },
    waterDays: 2,
  },
  {
    id: 'lemon', name: 'Lemon', aka: 'Nimbu', emoji: '🍋',
    light: 'Full sun for 6+ hours. A sunny terrace is the best spot.',
    water: 'Water every 3–4 days in summer; less in winter. Never let water sit in the saucer.',
    soil: 'Slightly acidic, well-drained soil with compost. Add a pot of at least 15 inches.',
    problem: 'Yellow leaves with green veins = iron deficiency (common in tap water). Falling leaves = sudden change in light or water. Brown tips = dry air.',
    fix: { chlorosis: 'Apply chelated iron or a citrus fertilizer every 3–4 weeks.', overwatering: 'Reduce watering and make sure the pot drains freely.', underwatering: 'Water deeply and mulch the surface with dry leaves or coco husk.', fungal: 'Remove infected leaves and spray neem oil on a dry evening.' },
    waterDays: 4,
  },
  {
    id: 'hibiscus', name: 'Hibiscus', aka: 'Gudhal, China Rose', emoji: '🌺',
    light: 'At least 5–6 hours of direct sun for flowers.',
    water: 'Water every 1–2 days in summer; keep the soil moist but not wet.',
    soil: 'Loamy, well-draining soil with compost. Slightly acidic soil helps.',
    problem: 'Flower buds drop before opening = uneven watering or low light. Yellow leaves = overwatering or iron deficiency. White powder on leaves = powdery mildew.',
    fix: { chlorosis: 'Feed with a fertilizer that has iron and magnesium. Keep the soil slightly acidic with compost.', overwatering: 'Let the top soil dry and improve drainage.', underwatering: 'Water regularly and never let the pot bone dry while buds are forming.', fungal: 'Improve air flow, remove affected leaves and spray a baking-soda solution (1 tsp per litre) weekly.' },
    waterDays: 2,
  },
];

export function findCarePlant(id) {
  return CARE_PLANTS.find((p) => p.id === id) || null;
}

export function searchCarePlants(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return CARE_PLANTS.slice();
  const words = q.split(/\s+/);
  return CARE_PLANTS.filter((p) => {
    const hay = [p.name, p.aka, p.light, p.water, p.soil, p.problem, p.emoji].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/* ------------------------------------------------------------------ */
/* Diagnoses + care plans                                              */
/* ------------------------------------------------------------------ */

export const DIAGNOSIS_ORDER = ['healthy', 'chlorosis', 'overwatering', 'underwatering', 'fungal'];

export const DIAGNOSES = {
  healthy: {
    id: 'healthy', title: 'Healthy leaf', short: 'Healthy', emoji: '🌿', tone: 'good',
    cause: 'The leaf is mostly green with even color and no clear spots. Chlorophyll looks strong.',
    steps: [
      'Keep your current watering routine and check the soil before each watering.',
      'Wipe dust off the leaves every week and feed a light dose of compost once a month.',
      'Take a new scan every 2 weeks to catch early changes.',
    ],
    related: ['money-plant', 'snake-plant', 'aloe-vera'],
  },
  chlorosis: {
    id: 'chlorosis', title: 'Nitrogen / Chlorosis (yellowing)', short: 'Chlorosis', emoji: '🌾', tone: 'warn',
    cause: 'Yellow color covers a large part of the leaf. This usually means a nitrogen or nutrient deficiency, or roots that cannot take up nutrients.',
    steps: [
      'Check that you are not overwatering: soggy roots cannot absorb nutrients. Let the top soil dry before watering.',
      'Feed with nitrogen-rich compost, vermicompost tea or a balanced fertilizer every 10–14 days.',
      'Move the plant to brighter, indirect light and remove fully yellow leaves.',
    ],
    related: ['money-plant', 'tulsi', 'tomato', 'rose'],
  },
  overwatering: {
    id: 'overwatering', title: 'Overwatering (brown, mushy edges)', short: 'Overwatering', emoji: '💧', tone: 'bad',
    cause: 'Soft, dark-brown tissue on the edges and inside the leaf. Too much water starves the roots of air and rot starts at the leaf tips.',
    steps: [
      'Stop watering for 5–7 days. Let the top 3–4 cm of soil dry out.',
      'Check the drainage hole. Empty the saucer and never let the pot stand in water.',
      'Cut away soft, brown leaves with clean scissors. Move the pot to a brighter, airy spot.',
    ],
    related: ['snake-plant', 'aloe-vera', 'chilli', 'money-plant'],
  },
  underwatering: {
    id: 'underwatering', title: 'Underwatering (dry, scorched edges)', short: 'Underwatering', emoji: '🏜️', tone: 'warn',
    cause: 'Dry, papery tan or yellow tissue along the edge. The plant is using water from the leaf edges because the soil is too dry.',
    steps: [
      'Water slowly until water runs out of the drainage hole, then wait 10 minutes and empty the saucer.',
      'Add mulch (dry leaves, coco husk) on the soil and move the pot out of the hot afternoon sun.',
      'Cut only the fully dry, crispy edge; the green part can still heal.',
    ],
    related: ['mint', 'hibiscus', 'tomato', 'rose'],
  },
  fungal: {
    id: 'fungal', title: 'Fungal leaf spots', short: 'Fungal spots', emoji: '🔬', tone: 'bad',
    cause: 'Several separate brown or dark spots sit inside the leaf, away from the edge. This is typical of fungal leaf-spot disease that starts on wet leaves.',
    steps: [
      'Remove the spotted leaves and throw them away. Do not add them to compost.',
      'Water only at the soil level, in the morning, so leaves stay dry at night. Thin crowded stems for air flow.',
      'Spray neem oil (2 ml per litre of water with a few drops of soap) on both sides of the leaves every 7 days, in the evening.',
    ],
    related: ['rose', 'tulsi', 'tomato', 'chilli', 'hibiscus'],
  },
};

// Care plan = base steps for the diagnosis + plant-specific tip from the care
// cards when the user tells us which plant was scanned.
export function buildCarePlan(diagnosisId, plantId) {
  const diag = DIAGNOSES[diagnosisId] || DIAGNOSES.healthy;
  const plant = plantId ? findCarePlant(plantId) : null;
  const steps = diag.steps.slice();
  const result = { diagnosis: diag, plant, steps, stepsCount: steps.length, related: [] };

  if (plant) {
    const fix = plant.fix && plant.fix[diagnosisId];
    if (fix) steps.unshift(`${plant.name}: ${fix}`);
    result.waterNote = plant.water;
    result.lightNote = plant.light;
    result.soilNote = plant.soil;
    result.interval = plant.waterDays;
  }
  result.stepsCount = steps.length; // 3, or 4 with a plant-specific tip
  result.related = (diag.related || []).map(findCarePlant).filter(Boolean);
  return result;
}
