/**
 * draw.js — Screen 1: Drawing canvas with live predictions.
 *
 * - Records strokes as pointer events (touch-action:none set in CSS)
 * - Predicts on every pointerup and throttled every 150ms while drawing
 * - Shows top-5 animated bars + confidence ring + natural-language sentence
 * - Undo (Z) and Clear (C) keyboard shortcuts
 */

import { state }           from './state.js';
import { runInference }    from './model.js';
import { strokesToInput28 } from './preprocess.js';

const THROTTLE_MS = 150;
const STROKE_COLOR = '#22d3ee';  // neon cyan
const BG_COLOR     = '#07070f';
const GRID_COLOR   = 'rgba(255,255,255,0.03)';
const STROKE_WIDTH = 3;          // display canvas stroke width (px), scaled to canvas coords

let canvas, ctx;
let drawing = false;
let currentStroke = [];
let lastPredictTime = 0;
let predictTimeout = null;

/* ---- Inferno colormap lookup (256 entries, used by brain view too) ---- */
export const INFERNO_LUT = buildInfernoLUT();

function buildInfernoLUT() {
  // 10-stop inferno approximation
  const stops = [
    [0,   [0,   0,   4  ]],
    [0.13,[40,  11,  84 ]],
    [0.25,[101, 21,  110]],
    [0.38,[159, 42,  99 ]],
    [0.5, [212, 72,  66 ]],
    [0.63,[245, 125, 21 ]],
    [0.75,[250, 193, 39 ]],
    [0.88,[252, 255, 164]],
    [1.0, [252, 255, 255]],
  ];
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let lo = stops[0], hi = stops[stops.length - 1];
    for (let j = 0; j < stops.length - 1; j++) {
      if (t >= stops[j][0] && t <= stops[j+1][0]) { lo = stops[j]; hi = stops[j+1]; break; }
    }
    const f = (hi[0] === lo[0]) ? 0 : (t - lo[0]) / (hi[0] - lo[0]);
    lut[i*3]   = Math.round(lo[1][0] + f * (hi[1][0] - lo[1][0]));
    lut[i*3+1] = Math.round(lo[1][1] + f * (hi[1][1] - lo[1][1]));
    lut[i*3+2] = Math.round(lo[1][2] + f * (hi[1][2] - lo[1][2]));
  }
  return lut;
}

/* ---- Init ---- */
export function initDraw() {
  canvas = document.getElementById('draw-canvas');
  ctx    = canvas.getContext('2d');

  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup',   onUp);
  canvas.addEventListener('pointercancel', onUp);

  window.addEventListener('keydown', e => {
    if (document.activeElement.tagName === 'INPUT') return;
    if (e.key === 'z' || e.key === 'Z') undo();
    if (e.key === 'c' || e.key === 'C') clearCanvas();
  });

  document.getElementById('btn-undo').addEventListener('click', undo);
  document.getElementById('btn-clear').addEventListener('click', clearCanvas);

  renderCanvas();
}

/* ---- Canvas sizing ---- */
function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  canvas.width  = rect.width  * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  renderCanvas();
}

/* ---- Render ---- */
function renderCanvas() {
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = BG_COLOR;
  ctx.fillRect(0, 0, W, H);

  // Draw grid
  ctx.strokeStyle = GRID_COLOR;
  ctx.lineWidth   = 1;
  const GRID = 28 * devicePixelRatio;
  for (let x = 0; x < W; x += GRID) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += GRID) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // Draw all strokes
  ctx.strokeStyle = STROKE_COLOR;
  ctx.lineWidth   = STROKE_WIDTH * devicePixelRatio;
  ctx.lineCap     = 'round';
  ctx.lineJoin    = 'round';

  for (const stroke of state.strokes) {
    if (stroke.length === 0) continue;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (let i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x, stroke[i].y);
    if (stroke.length === 1) ctx.arc(stroke[0].x, stroke[0].y, STROKE_WIDTH * devicePixelRatio / 2, 0, Math.PI*2);
    ctx.stroke();
  }

  // Draw in-progress stroke
  if (currentStroke.length > 0) {
    ctx.beginPath();
    ctx.moveTo(currentStroke[0].x, currentStroke[0].y);
    for (let i = 1; i < currentStroke.length; i++) ctx.lineTo(currentStroke[i].x, currentStroke[i].y);
    if (currentStroke.length === 1) ctx.arc(currentStroke[0].x, currentStroke[0].y, STROKE_WIDTH * devicePixelRatio / 2, 0, Math.PI*2);
    ctx.stroke();
  }

  // Show hint if empty
  const hint = document.querySelector('.canvas-hint');
  if (hint) hint.style.opacity = state.isEmpty ? '1' : '0';
}

/* ---- Pointer helpers ---- */
function getCanvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * devicePixelRatio,
    y: (e.clientY - rect.top)  * devicePixelRatio,
  };
}

function onDown(e) {
  e.preventDefault();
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

  // Throttled predict
  const now = Date.now();
  if (now - lastPredictTime >= THROTTLE_MS) {
    lastPredictTime = now;
    schedulePredict();
  }
}

function onUp(e) {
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
async function schedulePredict(immediate = false) {
  clearTimeout(predictTimeout);
  if (immediate) {
    await doPredict();
  } else {
    predictTimeout = setTimeout(doPredict, 0);
  }
}

async function doPredict() {
  const allStrokes = currentStroke.length
    ? [...state.strokes, currentStroke]
    : state.strokes;

  if (allStrokes.length === 0 || allStrokes.every(s => s.length === 0)) return;

  // Convert display strokes to raw (un-dpr) pixel coords for the preprocessor
  // The preprocessor works in raw canvas coords, then scales internally
  const rawStrokes = allStrokes.map(s => s.map(p => ({
    x: p.x / devicePixelRatio,
    y: p.y / devicePixelRatio,
  })));

  const input28 = strokesToInput28(rawStrokes);
  if (!input28) return;

  try {
    const result = await runInference(input28);
    state.lastResult = { ...result, input28 };
    state.emit('prediction', state.lastResult);
  } catch (err) {
    console.warn('[DoodleMind] Inference error:', err);
  }
}

/* ---- Undo / Clear ---- */
function undo() {
  state.strokes.pop();
  state.isEmpty = state.strokes.length === 0;
  if (state.isEmpty) {
    state.lastResult = null;
    state.emit('prediction', null);
  } else {
    schedulePredict(true);
  }
  renderCanvas();
}

export function clearCanvas() {
  state.strokes  = [];
  currentStroke  = [];
  state.isEmpty  = true;
  state.lastResult = null;
  renderCanvas();
  state.emit('prediction', null);
}

/* ---- Prediction UI ---- */
export function initPredictionUI() {
  const ringCirc = 2 * Math.PI * 42; // radius 42

  state.on('prediction', result => {
    updateRing(result, ringCirc);
    updateTop5(result);
  });
}

function updateRing(result, ringCirc) {
  const ringFg       = document.getElementById('ring-fg');
  const ringLabelEl  = document.getElementById('ring-label');
  const ringClassEl  = document.getElementById('ring-class');
  const ringSentence = document.getElementById('ring-sentence');

  if (!result) {
    ringFg.style.strokeDashoffset = ringCirc;
    ringLabelEl.textContent  = '--';
    ringClassEl.textContent  = '';
    ringSentence.textContent = '';
    return;
  }

  const pct = result.topProb;
  ringFg.style.strokeDasharray  = ringCirc;
  ringFg.style.strokeDashoffset = ringCirc - ringCirc * pct;
  ringLabelEl.textContent  = `${Math.round(pct * 100)}%`;
  ringClassEl.textContent  = `${result.topEmoji} ${result.topLabel}`;
  ringSentence.textContent = sentence(result.topLabel, result.topProb);
}

function sentence(label, prob) {
  const pct = Math.round(prob * 100);
  if (pct >= 90) return `I'm ${pct}% sure that's a ${label} 🎯`;
  if (pct >= 70) return `Looks like a ${label} to me (${pct}%)`;
  if (pct >= 50) return `Maybe a ${label}? (${pct}%)`;
  return `Hmm… possibly a ${label}? (${pct}%)`;
}

function updateTop5(result) {
  const list = document.getElementById('top5-list');
  if (!result) {
    list.innerHTML = '';
    return;
  }
  list.innerHTML = result.top5.map((item, i) => `
    <div class="top5-item">
      <div class="top5-label">
        <span class="top5-name">
          <span>${item.emoji}</span>
          <span>${item.label}</span>
        </span>
        <span class="top5-pct">${(item.prob * 100).toFixed(1)}%</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill" style="width:${(item.prob * 100).toFixed(1)}%"></div>
      </div>
    </div>
  `).join('');
}

/* ---- Re-export clearCanvas so game can call it ---- */
export { clearCanvas as clearDrawCanvas };
