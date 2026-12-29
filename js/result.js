// Builds the scan result card content. It reads no app state: the caller passes
// the analysis, the chosen plant id and the button handlers. It returns only
// real DOM nodes, so a section that does not apply can never add "null" text.

import { DIAGNOSES, buildCarePlan } from './core.js';

const RATIO_ROWS = [
  ['green', 'Healthy green'],
  ['yellow', 'Yellow (chlorosis)'],
  ['tan', 'Dry tan'],
  ['brown', 'Soft brown'],
  ['dark', 'Dark / black'],
];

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

const noop = () => {};

// Returns { tone, nodes }. "tone" is the card's data-tone value; "nodes" are the
// children to append to the result card (never null or undefined).
export function buildResult(a, plantId, handlers = {}) {
  const { onSave = noop, onReset = noop, onRelated = noop } = handlers;
  if (!a) return { tone: '', nodes: [] };

  if (a.empty) {
    return {
      tone: 'neutral',
      nodes: [
        h('div', { class: 'result-empty' },
          h('span', { class: 'result-emoji', 'aria-hidden': 'true' }, '🔎'),
          h('h2', { class: 'result-title' }, 'No clear leaf found'),
          h('p', { class: 'result-cause' }, a.reason),
          h('p', { class: 'muted' }, 'Try again with one leaf on a plain, light surface. Fill the frame with the leaf.'),
          h('div', { class: 'result-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: onReset }, 'Choose another photo'))
        ),
      ],
    };
  }

  const diag = DIAGNOSES[a.diagnosisId] || DIAGNOSES.healthy;
  const plan = buildCarePlan(a.diagnosisId, plantId);
  const plant = plan.plant;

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

  // Plant notes (only when a plant is selected)
  const plantBlock = plant ? h('div', { class: 'result-block' },
    h('h3', {}, `${plant.emoji} ${plant.name} care`),
    h('dl', { class: 'mini-facts' },
      h('dt', {}, 'Water'), h('dd', {}, plant.water),
      h('dt', {}, 'Light'), h('dd', {}, plant.light),
      h('dt', {}, 'Soil'), h('dd', {}, plant.soil)
    )
  ) : null;

  // Related plants
  const related = h('div', { class: 'chips' },
    plan.related.map((p) => h('button', {
      class: 'chip', type: 'button', onclick: () => onRelated(p), title: `Open the care card for ${p.name}`,
    }, `${p.emoji} ${p.name}`))
  );
  const relatedBlock = h('div', { class: 'result-block' },
    h('h3', {}, 'Plants that often show this'),
    related
  );

  const actions = h('div', { class: 'result-actions' },
    h('button', { class: 'btn primary', type: 'button', onclick: onSave }, '🌱 Save to My Plants'),
    h('button', { class: 'btn ghost', type: 'button', onclick: onReset }, 'Scan another leaf')
  );

  const nodes = [
    head, conf, cause, colorBlock,
    h('div', { class: 'result-block' }, h('h3', {}, 'Signals from the pixels'), h('ul', { class: 'signal-list' }, signals.map((s) => h('li', {}, s)))),
    planBlock,
    plantBlock,
    relatedBlock,
    actions,
  ].filter(Boolean);

  return { tone: diag.tone, nodes };
}
