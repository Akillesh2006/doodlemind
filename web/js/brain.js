/**
 * brain.js — Screen 2: Brain View
 *
 * Shows:
 * - 28×28 model input (pixelated, upscaled)
 * - A real dataset sample from samples.json for the predicted class
 * - 4×4 grid of feat1 channels (first 16, inferno colormap)
 * - 4×4 grid of 16 most-active feat2 channels (inferno colormap)
 *
 * Updated live whenever a prediction fires.
 */

import { state }           from './state.js';
import { INFERNO_LUT }     from './draw.js';
import { input28ToImageData } from './preprocess.js';

/** Init the Brain View screen and subscribe to predictions. */
export function initBrain() {
  state.on('prediction', result => {
    if (document.getElementById('screen-brain').classList.contains('active')) {
      renderBrainView(result);
    }
  });

  // Also trigger when user switches to this tab (use last result)
  document.addEventListener('tabChange', e => {
    if (e.detail === 'brain') renderBrainView(state.lastResult);
  });
}

function renderBrainView(result) {
  const inputCanvas   = document.getElementById('brain-input-canvas');
  const sampleCanvas  = document.getElementById('brain-sample-canvas');
  const feat1Container = document.getElementById('brain-feat1-grid');
  const feat2Container = document.getElementById('brain-feat2-grid');
  const brainPredLabel = document.getElementById('brain-pred-label');

  if (!result) {
    clearBrainCanvas(inputCanvas,  'Draw something…', '#1e293b');
    clearBrainCanvas(sampleCanvas, 'Dataset sample', '#1e293b');
    feat1Container.innerHTML = '';
    feat2Container.innerHTML = '';
    if (brainPredLabel) brainPredLabel.textContent = '';
    return;
  }

  // ---- 28×28 model input ----
  const imgData = input28ToImageData(result.input28);
  renderToCanvas(inputCanvas, imgData, 28, 28);

  // ---- Real dataset sample for predicted class ----
  const sampleRecord = state.samples.find(s => s.label === result.topLabel);
  if (sampleRecord) {
    const sampleImg = pixelsToImageData(sampleRecord.pixels);
    renderToCanvas(sampleCanvas, sampleImg, 28, 28);
  } else {
    clearBrainCanvas(sampleCanvas, 'No sample', '#1e293b');
  }

  if (brainPredLabel) {
    brainPredLabel.textContent =
      `${result.topEmoji} ${result.topLabel} — ${Math.round(result.topProb * 100)}%`;
  }

  // ---- feat1: first 16 channels, 28×28 each ----
  feat1Container.innerHTML = '';
  const f1Size = 28 * 28;
  for (let ch = 0; ch < 16; ch++) {
    const slice = result.feat1.slice(ch * f1Size, (ch + 1) * f1Size);
    const c = makeFeatureCanvas(slice, 28, 28);
    feat1Container.appendChild(c);
  }

  // ---- feat2: 16 most-active channels, 14×14 each ----
  feat2Container.innerHTML = '';
  const f2Size = 14 * 14;
  const numCh2 = 64;
  // Rank channels by mean activation
  const ranked = [];
  for (let ch = 0; ch < numCh2; ch++) {
    const slice = result.feat2.slice(ch * f2Size, (ch + 1) * f2Size);
    const mean = slice.reduce((a, b) => a + b, 0) / f2Size;
    ranked.push({ ch, mean, slice });
  }
  ranked.sort((a, b) => b.mean - a.mean);
  for (let i = 0; i < 16; i++) {
    const c = makeFeatureCanvas(ranked[i].slice, 14, 14);
    feat2Container.appendChild(c);
  }
}

/** Render a Float32Array feature map with inferno colormap (min-max normalised). */
function makeFeatureCanvas(slice, w, h) {
  const c   = document.createElement('canvas');
  c.width   = w;
  c.height  = h;

  let mn = Infinity, mx = -Infinity;
  for (const v of slice) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const range = mx - mn || 1;

  const ctx   = c.getContext('2d');
  const id    = ctx.createImageData(w, h);

  for (let i = 0; i < w * h; i++) {
    const t   = Math.round(((slice[i] - mn) / range) * 255);
    id.data[i*4]   = INFERNO_LUT[t*3];
    id.data[i*4+1] = INFERNO_LUT[t*3+1];
    id.data[i*4+2] = INFERNO_LUT[t*3+2];
    id.data[i*4+3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

/** Render ImageData onto a sized canvas. */
function renderToCanvas(canvas, imgData, w, h) {
  canvas.width  = w;
  canvas.height = h;
  canvas.getContext('2d').putImageData(imgData, 0, 0);
}

/** Convert 784-float pixels array to ImageData (greyscale). */
function pixelsToImageData(pixels) {
  const rgba = new Uint8ClampedArray(28 * 28 * 4);
  for (let i = 0; i < 784; i++) {
    const v = Math.round(pixels[i] * 255);
    rgba[i*4]     = v;
    rgba[i*4+1]   = v;
    rgba[i*4+2]   = v;
    rgba[i*4+3]   = 255;
  }
  return new ImageData(rgba, 28, 28);
}

function clearBrainCanvas(canvas, msg, fillColor) {
  canvas.width  = 28;
  canvas.height = 28;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = fillColor;
  ctx.fillRect(0, 0, 28, 28);
}

