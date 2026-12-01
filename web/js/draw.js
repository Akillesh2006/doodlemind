/**
 * draw.js — Screen 1: Drawing canvas with live predictions, Honest AI,
 * and stroke-by-stroke confidence history + Replay.
 */

import { state } from './state.js';
import { runInference } from './model.js';
import { strokesToInput28 } from './preprocess.js';
import { formatClassLabel, getTranslatedWord } from './i18n.js';

const THROTTLE_MS = 150;
const STROKE_COLOR = '#22d3ee';
const BG_COLOR = '#07070f';
const GRID_COLOR = 'rgba(255,255,255,0.03)';
const STROKE_WIDTH = 3;

// Honest AI thresholds (Feature C)
export const UNSURE_PROB = 0.40;
export const UNSURE_MARGIN = 0.10;
const UNKNOWN_PROB = 0.15;

let canvas, ctx;
let drawing = false;
let currentStroke = [];
let lastPredictTime = 0;
let predictTimeout = null;
let historyChart = null;
let isReplaying = false;

/* ---- Inferno colormap lookup (256 entries, used by brain view too) ---- */
export const INFERNO_LUT = buildInfernoLUT();

function buildInfernoLUT() {
  const stops = [
    [0, [0, 0, 4]],
    [0.13, [40, 11, 84]],
    [0.25, [101, 21, 110]],
    [0.38, [159, 42, 99]],
    [0.5, [212, 72, 66]],
    [0.63, [245, 125, 21]],
    [0.75, [250, 193, 39]],
    [0.88, [252, 255, 164]],
    [1.0, [252, 255, 255]],
  ];
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let lo = stops[0], hi = stops[stops.length - 1];
    for (let j = 0; j < stops.length - 1; j++) {
      if (t >= stops[j][0] && t <= stops[j + 1][0]) { lo = stops[j]; hi = stops[j + 1]; break; }
    }
    const f = hi[0] === lo[0] ? 0 : (t - lo[0]) / (hi[0] - lo[0]);
    lut[i * 3] = Math.round(lo[1][0] + f * (hi[1][0] - lo[1][0]));
    lut[i * 3 + 1] = Math.round(lo[1][1] + f * (hi[1][1] - lo[1][1]));
    lut[i * 3 + 2] = Math.round(lo[1][2] + f * (hi[1][2] - lo[1][2]));
  }
  return lut;
}

/* ---- Init ---- */
export function initDraw() {
  canvas = document.getElementById('draw-canvas');
  ctx = canvas.getContext('2d');

  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  window.addEventListener('keydown', e => {
    if (document.activeElement.tagName === 'INPUT') return;
    if (e.key === 'z' || e.key === 'Z') undo();
    if (e.key === 'c' || e.key === 'C') clearCanvas();
  });

  document.getElementById('btn-undo').addEventListener('click', undo);
  document.getElementById('btn-clear').addEventListener('click', clearCanvas);
  document.getElementById('btn-replay')?.addEventListener('click', replayStrokes);

  initClassesPopover();
  renderCanvas();
}

function initClassesPopover() {
  const btn = document.getElementById('btn-known-classes');
  const pop = document.getElementById('known-classes-popover');
  const grid = document.getElementById('known-classes-chips');
  if (!btn || !pop || !grid) return;

  const renderChips = () => {
    grid.innerHTML = state.classes.map(c => {
      const lbl = formatClassLabel(c.name);
      return `<span class="class-chip">${c.emoji} ${lbl.primary}</span>`;
    }).join('');
  };

  btn.addEventListener('click', e => {
    e.stopPropagation();
    renderChips();
    pop.classList.toggle('visible');
  });

  document.addEventListener('click', e => {
    if (!pop.contains(e.target) && e.target !== btn) {
      pop.classList.remove('visible');
    }
  });

  state.on('langChange', () => {
    if (pop.classList.contains('visible')) renderChips();
  });
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  renderCanvas();
}

/* ---- Render ---- */
export function renderCanvas(strokesToDraw = state.strokes, activeStroke = currentStroke) {
  if (!canvas || !ctx) return;
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = BG_COLOR;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = GRID_COLOR;
  ctx.lineWidth = 1;
  const GRID = 28 * devicePixelRatio;
  for (let x = 0; x < W; x += GRID) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += GRID) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  ctx.strokeStyle = STROKE_COLOR;
  ctx.lineWidth = STROKE_WIDTH * devicePixelRatio;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawOne = stroke => {
    if (!stroke || stroke.length === 0) return;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (let i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x, stroke[i].y);
    if (stroke.length === 1) {
      ctx.arc(stroke[0].x, stroke[0].y, (STROKE_WIDTH * devicePixelRatio) / 2, 0, Math.PI * 2);
    }
    ctx.stroke();
  };

  for (const s of strokesToDraw) drawOne(s);
  if (activeStroke && activeStroke.length > 0) drawOne(activeStroke);

  const hint = document.querySelector('.canvas-hint');
  if (hint) hint.style.opacity = state.isEmpty ? '1' : '0';
}

/* ---- Pointer helpers ---- */
function getCanvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * devicePixelRatio,
    y: (e.clientY - rect.top) * devicePixelRatio,
    t: performance.now(),
  };
}

function onDown(e) {
  if (isReplaying) return;
  e.preventDefault();
  state.emit('strokeStart');
  drawing = true;
  canvas.setPointerCapture(e.pointerId);
  currentStroke = [getCanvasPos(e)];
  renderCanvas();
}

function onMove(e) {
  if (!drawing) return;
  e.preventDefault();
  currentStroke.push(getCanvasPos(e));
  renderCanvas();

  const now = Date.now();
  if (now - lastPredictTime >= THROTTLE_MS) {
    lastPredictTime = now;
    schedulePredict(false);
  }
}

function onUp() {
  if (!drawing) return;
  drawing = false;
  if (currentStroke.length > 0) {
    state.strokes.push(currentStroke);
    currentStroke = [];
    state.isEmpty = false;
    renderCanvas();
    schedulePredict(true);
  }
}

/* ---- Predict ---- */
async function schedulePredict(committed = false) {
  clearTimeout(predictTimeout);
  if (committed) {
    await doPredict(true);
  } else {
    predictTimeout = setTimeout(() => doPredict(false), 0);
  }
}

/** Run prediction on current strokes; if committed=true, record to state.history. */
export async function doPredict(committed = false) {
  const allStrokes = currentStroke.length
    ? [...state.strokes, currentStroke]
    : state.strokes;

  if (allStrokes.length === 0 || allStrokes.every(s => s.length === 0)) return;

  const rawStrokes = allStrokes.map(s => s.map(p => ({
    x: p.x / devicePixelRatio,
    y: p.y / devicePixelRatio,
  })));

  const input28 = strokesToInput28(rawStrokes);
  if (!input28) return;

  try {
    const result = await runInference(input28);
    state.lastResult = { ...result, input28 };

    if (committed) {
      state.history.push({
        strokes: state.strokes.length,
        probs: result.logits, // softmax probabilities
        label: result.topLabel,
      });
      state.emit('strokeCommitted', state.lastResult);
    }

    state.emit('prediction', state.lastResult);
  } catch (err) {
    console.warn('[DoodleMind] Inference error:', err);
  }
}

/* ---- Undo / Clear ---- */
function undo() {
  if (isReplaying) return;
  state.strokes.pop();
  state.history.length = Math.min(state.history.length, state.strokes.length);
  state.isEmpty = state.strokes.length === 0;
  state.emit('strokeCleared');
  if (state.isEmpty) {
    state.lastResult = null;
    state.emit('prediction', null);
  } else {
    doPredict(false);
  }
  renderCanvas();
}

export function clearCanvas() {
  isReplaying = false;
  state.strokes = [];
  state.history = [];
  currentStroke = [];
  state.isEmpty = true;
  state.lastResult = null;
  state.emit('strokeCleared');
  renderCanvas();
  state.emit('prediction', null);
}

/* ---- Prediction UI ---- */
export function initPredictionUI() {
  const ringCirc = 2 * Math.PI * 42;

  const refresh = result => {
    updateRing(result, ringCirc);
    updateTop5(result);
    updateTimelineChart();
  };

  state.on('prediction', refresh);
  state.on('langChange', () => refresh(state.lastResult));
}

function updateRing(result, ringCirc) {
  const ringFg = document.getElementById('ring-fg');
  const ringLabelEl = document.getElementById('ring-label');
  const ringClassEl = document.getElementById('ring-class');
  const ringSentence = document.getElementById('ring-sentence');

  if (!result) {
    ringFg.style.strokeDashoffset = ringCirc;
    ringFg.style.stroke = 'url(#ringGrad)';
    ringLabelEl.textContent = '--';
    ringClassEl.textContent = '';
    ringSentence.textContent = 'Draw something to get a prediction…';
    return;
  }

  const pct = result.topProb;
  const top1 = result.top5[0];
  const top2 = result.top5[1];
  const isUnsure = pct < UNSURE_PROB || (top2 && (top1.prob - top2.prob) < UNSURE_MARGIN);

  ringFg.style.strokeDasharray = ringCirc;
  ringFg.style.strokeDashoffset = ringCirc - ringCirc * pct;
  ringFg.style.stroke = isUnsure ? '#64748b' : 'url(#ringGrad)';

  const lbl = formatClassLabel(result.topLabel);
  ringLabelEl.textContent = `${Math.round(pct * 100)}%`;
  ringClassEl.textContent = `${result.topEmoji} ${lbl.primary}`;
  ringSentence.textContent = sentence(result);
}

function sentence(result) {
  const top1 = result.top5[0];
  const top2 = result.top5[1];
  const prob = top1.prob;
  const pct = Math.round(prob * 100);
  const w1 = getTranslatedWord(top1.label);

  if (prob < UNKNOWN_PROB) {
    return "I only know 30 things, and this doesn't look like any of them.";
  }
  if (prob < UNSURE_PROB || (top2 && (top1.prob - top2.prob) < UNSURE_MARGIN)) {
    const w2 = top2 ? getTranslatedWord(top2.label) : '';
    return w2 ? `I'm not sure. Maybe a ${w1} or a ${w2}?` : `I'm not sure. Maybe a ${w1}?`;
  }
  if (pct >= 90) return `I'm ${pct}% sure that's a ${w1} 🎯`;
  if (pct >= 70) return `Looks like a ${w1} to me (${pct}%)`;
  if (pct >= 50) return `Maybe a ${w1}? (${pct}%)`;
  return `Hmm… possibly a ${w1}? (${pct}%)`;
}

function updateTop5(result) {
  const list = document.getElementById('top5-list');
  if (!result) {
    list.innerHTML = '<div style="color:#475569;font-size:.82rem;text-align:center;padding:.5rem 0;">Start drawing to see predictions</div>';
    return;
  }
  renderTop5Items(result.top5);
}

function renderTop5Items(top5) {
  const list = document.getElementById('top5-list');
  list.innerHTML = top5.map(item => {
    const lbl = formatClassLabel(item.label);
    const sub = lbl.secondary ? `<span class="top5-sub">${lbl.secondary}</span>` : '';
    return `
      <div class="top5-item">
        <div class="top5-label">
          <span class="top5-name">
            <span>${item.emoji}</span>
            <span>${lbl.primary}${sub}</span>
          </span>
          <span class="top5-pct">${(item.prob * 100).toFixed(1)}%</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${(item.prob * 100).toFixed(1)}%"></div>
        </div>
      </div>
    `;
  }).join('');
}

/* ---- Feature B: Confidence Timeline & Replay ---- */
function updateTimelineChart() {
  const card = document.getElementById('timeline-card');
  const titleEl = document.getElementById('timeline-title');
  const canvasEl = document.getElementById('timeline-chart');
  const btnReplay = document.getElementById('btn-replay');
  if (!card || !canvasEl) return;

  if (state.history.length === 0 || !state.lastResult) {
    card.style.display = 'none';
    if (btnReplay) btnReplay.disabled = true;
    return;
  }

  card.style.display = 'block';
  if (btnReplay) btnReplay.disabled = state.strokes.length === 0;

  const finalTop1 = state.lastResult.top5[0]?.label;
  const finalTop2 = state.lastResult.top5[1]?.label;
  const idx1 = state.classes.findIndex(c => c.name === finalTop1);
  const idx2 = state.classes.findIndex(c => c.name === finalTop2);

  const labels = state.history.map(h => `#${h.strokes}`);
  const series1 = state.history.map(h => +(h.probs[idx1] * 100).toFixed(1));
  const series2 = idx2 >= 0 ? state.history.map(h => +(h.probs[idx2] * 100).toFixed(1)) : [];

  // Find first stroke after which finalTop1 stayed top-1 with prob >= 0.6
  let sureStroke = null;
  for (let i = state.history.length - 1; i >= 0; i--) {
    const h = state.history[i];
    if (h.label === finalTop1 && h.probs[idx1] >= 0.6) {
      sureStroke = h.strokes;
    } else {
      break;
    }
  }
  const totalStrokes = state.history[state.history.length - 1].strokes;
  if (titleEl) {
    titleEl.textContent = sureStroke !== null
      ? `I was sure by stroke ${sureStroke} of ${totalStrokes}`
      : 'I never got fully sure.';
  }

  if (historyChart) {
    historyChart.data.labels = labels;
    historyChart.data.datasets[0].label = getTranslatedWord(finalTop1);
    historyChart.data.datasets[0].data = series1;
    if (historyChart.data.datasets[1]) {
      historyChart.data.datasets[1].label = finalTop2 ? getTranslatedWord(finalTop2) : 'Runner-up';
      historyChart.data.datasets[1].data = series2;
    }
    historyChart.update('none');
    return;
  }

  historyChart = new Chart(canvasEl, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: getTranslatedWord(finalTop1),
          data: series1,
          borderColor: '#22d3ee',
          borderWidth: 2.2,
          pointRadius: 3,
          tension: 0.25,
          fill: false,
        },
        {
          label: finalTop2 ? getTranslatedWord(finalTop2) : 'Runner-up',
          data: series2,
          borderColor: '#a855f7',
          borderWidth: 1.6,
          borderDash: [4, 3],
          pointRadius: 2.5,
          tension: 0.25,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      animation: false,
      plugins: {
        legend: { labels: { color: '#94a3b8', boxWidth: 12, font: { size: 11 } } },
      },
      scales: {
        x: { ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { min: 0, max: 100, ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.05)' } },
      },
    },
  });
}

/** Replay recorded strokes in order using recorded timestamps (capped at 6s),
 *  updating top-5 bars from state.history without calling the model. */
async function replayStrokes() {
  if (isReplaying || state.strokes.length === 0) return;
  isReplaying = true;
  state.emit('strokeStart');

  const btn = document.getElementById('btn-replay');
  if (btn) btn.disabled = true;

  const savedStrokes = state.strokes;
  const savedHistory = state.history;

  // Flatten timing deltas to cap total replay duration at 6000ms
  const firstT = savedStrokes[0][0]?.t || 0;
  const lastStroke = savedStrokes[savedStrokes.length - 1];
  const lastT = lastStroke[lastStroke.length - 1]?.t || firstT;
  const rawSpan = Math.max(1, lastT - firstT);
  const timeScale = Math.min(1, 6000 / rawSpan);

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const drawn = [];

  renderCanvas([], []);
  let prevT = firstT;

  for (let sIdx = 0; sIdx < savedStrokes.length; sIdx++) {
    if (!isReplaying) break;
    const stroke = savedStrokes[sIdx];
    const partial = [];
    for (let pIdx = 0; pIdx < stroke.length; pIdx++) {
      if (!isReplaying) break;
      const pt = stroke[pIdx];
      const dt = Math.max(0, ((pt.t ?? prevT) - prevT) * timeScale);
      prevT = pt.t ?? prevT;
      if (dt > 4) await sleep(Math.min(dt, 120));
      partial.push(pt);
      renderCanvas(drawn, partial);
    }
    drawn.push(stroke);
    renderCanvas(drawn, []);

    // Update top-5 bars from recorded history at each stroke boundary
    const histEntry = savedHistory[sIdx];
    if (histEntry) {
      const indexed = histEntry.probs.map((p, i) => ({ i, p }));
      indexed.sort((a, b) => b.p - a.p);
      const top5 = indexed.slice(0, 5).map(({ i, p }) => ({
        label: state.classes[i].name,
        emoji: state.classes[i].emoji,
        prob: p,
      }));
      renderTop5Items(top5);
    }
  }

  renderCanvas(savedStrokes, []);
  if (state.lastResult) renderTop5Items(state.lastResult.top5);
  isReplaying = false;
  if (btn) btn.disabled = false;
}

export { renderCanvas as renderDrawCanvas, clearCanvas as clearDrawCanvas };
