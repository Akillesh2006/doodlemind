/**
 * explain.js — Feature A: "Why did the AI say that?" (Occlusion Sensitivity)
 *
 * Hides 4x4 patches (stride 4 -> 49 patches) on the 28x28 input, measures how
 * much the top class probability drops, and renders a smooth red-to-yellow
 * highlight over the user's strokes on the Draw canvas.
 */

import { state } from './state.js';
import { runProbs } from './model.js';
import { strokesToInput28WithMeta } from './preprocess.js';
import { getTranslatedWord } from './i18n.js';

const PATCH_SIZE = 4;
const STRIDE = 4;
const GRID_N = 28 / STRIDE; // 7x7 = 49 patches
const MAX_ALPHA = 0.55;

let overlayCanvas = null;
let overlayCtx = null;
let drawCanvas = null;
let captionEl = null;
let autoCheckbox = null;

let explainToken = 0;
let autoTimer = null;
let lastHeatmap = null; // { grid7x7: Float32Array, meta: { scale, offsetX, offsetY } }

export function initExplain() {
  drawCanvas = document.getElementById('draw-canvas');
  overlayCanvas = document.getElementById('explain-overlay');
  captionEl = document.getElementById('explain-caption');
  autoCheckbox = document.getElementById('chk-auto-explain');
  const btnWhy = document.getElementById('btn-why');

  if (!drawCanvas || !overlayCanvas) return;
  overlayCtx = overlayCanvas.getContext('2d');

  syncOverlaySize();
  window.addEventListener('resize', () => {
    syncOverlaySize();
    if (lastHeatmap) drawHeatmapOverlay(lastHeatmap.grid7x7, lastHeatmap.meta);
  });

  btnWhy?.addEventListener('click', () => runExplanation());

  // Clear / cancel when user starts a new stroke, undoes, or clears
  state.on('strokeStart', () => {
    clearTimeout(autoTimer);
    explainToken++;
    clearOverlay();
  });

  state.on('strokeCleared', () => {
    clearTimeout(autoTimer);
    explainToken++;
    clearOverlay();
  });

  // Auto-explain 400ms after pointerup when checkbox is enabled
  state.on('strokeCommitted', () => {
    clearTimeout(autoTimer);
    if (autoCheckbox?.checked && !state.isEmpty) {
      const myToken = explainToken;
      autoTimer = setTimeout(() => {
        if (myToken === explainToken && !state.isEmpty) {
          runExplanation();
        }
      }, 400);
    }
  });
}

function syncOverlaySize() {
  if (!drawCanvas || !overlayCanvas) return;
  const rect = drawCanvas.getBoundingClientRect();
  overlayCanvas.width = rect.width * devicePixelRatio;
  overlayCanvas.height = rect.height * devicePixelRatio;
}

export function clearOverlay() {
  lastHeatmap = null;
  if (overlayCtx && overlayCanvas) {
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  }
  if (captionEl) captionEl.textContent = '';
}

async function runExplanation() {
  if (state.isEmpty || !state.lastResult || state.strokes.length === 0) {
    if (captionEl) captionEl.textContent = 'Draw something first, then press Why?';
    return;
  }

  const myToken = ++explainToken;
  const baseInput = state.lastResult.input28;
  const baseProbs = state.lastResult.logits; // softmax probabilities
  const topLabel = state.lastResult.topLabel;
  const topIndex = state.classes.findIndex(c => c.name === topLabel);
  if (topIndex < 0) return;

  // Compute exact transform metadata from the current strokes
  const rawStrokes = state.strokes.map(s =>
    s.map(p => ({ x: p.x / devicePixelRatio, y: p.y / devicePixelRatio }))
  );
  const meta = strokesToInput28WithMeta(rawStrokes);
  if (!meta) return;

  if (captionEl) captionEl.textContent = 'Checking which parts mattered most…';

  const t0 = performance.now();
  const baseScore = baseProbs[topIndex];
  const drops = new Float32Array(GRID_N * GRID_N);
  const occluded = new Float32Array(784);
  let maxDrop = 0;

  for (let py = 0; py < GRID_N; py++) {
    for (let px = 0; px < GRID_N; px++) {
      if (myToken !== explainToken) return; // cancelled by new stroke

      occluded.set(baseInput);
      const y0 = py * STRIDE;
      const x0 = px * STRIDE;
      for (let dy = 0; dy < PATCH_SIZE; dy++) {
        const rowOffset = (y0 + dy) * 28 + x0;
        for (let dx = 0; dx < PATCH_SIZE; dx++) {
          occluded[rowOffset + dx] = 0;
        }
      }

      const probs = await runProbs(occluded);
      if (myToken !== explainToken) return;

      const drop = Math.max(0, baseScore - probs[topIndex]);
      drops[py * GRID_N + px] = drop;
      if (drop > maxDrop) maxDrop = drop;
    }
  }

  const elapsed = Math.round(performance.now() - t0);
  console.log(`[DoodleMind] explain took ${elapsed} ms`);

  if (myToken !== explainToken) return;

  const displayName = getTranslatedWord(topLabel);
  if (maxDrop < 0.05) {
    clearOverlay();
    if (captionEl) {
      captionEl.textContent = 'No single part decided it, the whole shape did.';
    }
    return;
  }

  // Normalize drops to 0..1
  const norm = new Float32Array(GRID_N * GRID_N);
  for (let i = 0; i < drops.length; i++) {
    norm[i] = drops[i] / maxDrop;
  }

  lastHeatmap = { grid7x7: norm, meta };
  drawHeatmapOverlay(norm, meta);

  if (captionEl) {
    captionEl.textContent = `Red = the parts of your drawing that convinced me it's a ${displayName}.`;
  }
}

/** Map the 7x7 normalized importance grid back onto the draw canvas. */
function drawHeatmapOverlay(norm7x7, meta) {
  if (!overlayCtx || !overlayCanvas) return;
  syncOverlaySize();
  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  // Build 7x7 RGBA heatmap (yellow -> orange -> red)
  const small = document.createElement('canvas');
  small.width = GRID_N;
  small.height = GRID_N;
  const sCtx = small.getContext('2d');
  const img = sCtx.createImageData(GRID_N, GRID_N);

  for (let i = 0; i < norm7x7.length; i++) {
    const v = norm7x7[i];
    if (v <= 0.08) {
      img.data[i * 4 + 3] = 0;
      continue;
    }
    // Low importance = yellow (250, 204, 21), high importance = red (239, 44, 44)
    const r = 248;
    const g = Math.round(210 * (1 - v * 0.85));
    const b = Math.round(28 * (1 - v));
    const a = Math.round(v * MAX_ALPHA * 255);

    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = a;
  }
  sCtx.putImageData(img, 0, 0);

  // Map 28x28 offscreen box (0..256) back to canvas backing store coordinates:
  // x_css = (x_off - offsetX) / scale, then * devicePixelRatio
  const { scale, offsetX, offsetY } = meta;
  const x0 = ((0 - offsetX) / scale) * devicePixelRatio;
  const y0 = ((0 - offsetY) / scale) * devicePixelRatio;
  const size = (256 / scale) * devicePixelRatio;

  overlayCtx.save();
  overlayCtx.imageSmoothingEnabled = true;
  overlayCtx.imageSmoothingQuality = 'high';
  overlayCtx.drawImage(small, x0, y0, size, size);
  overlayCtx.restore();
}
