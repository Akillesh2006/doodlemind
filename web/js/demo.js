/**
 * demo.js — Feature E: "Watch AI demo" using real human doodles from demo_strokes.json.
 *
 * Animates 4 random classes stroke-by-stroke onto the Draw canvas, pushing points
 * into state.strokes so the normal predict -> bars -> ring -> Brain View pipeline runs.
 * Never calls the model directly.
 */

import { state } from './state.js';
import { renderDrawCanvas, clearDrawCanvas, doPredict } from './draw.js';
import { input28ToImageData } from './preprocess.js';
import { formatClassLabel } from './i18n.js';

let demoData = null;
let demoRunning = false;
let demoToken = 0;

export async function initDemo() {
  const btn = document.getElementById('btn-watch-demo');
  if (!btn) return;

  try {
    const r = await fetch('./data/demo_strokes.json');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    demoData = await r.json();
  } catch (_) {
    // Fail gracefully if demo_strokes.json is missing
    btn.style.display = 'none';
    return;
  }

  btn.addEventListener('click', () => {
    if (demoRunning) {
      stopDemo();
    } else {
      startDemo();
    }
  });

  // Stop demo immediately on any pointerdown on the draw canvas
  const drawCanvas = document.getElementById('draw-canvas');
  drawCanvas?.addEventListener('pointerdown', () => {
    if (demoRunning) stopDemo();
  });
}

function stopDemo() {
  demoToken++;
  demoRunning = false;
  const btn = document.getElementById('btn-watch-demo');
  if (btn) btn.textContent = '▶ Watch AI demo';
}

function setNarration(text, showThumb = false) {
  const bar = document.getElementById('demo-narration');
  const txtEl = document.getElementById('demo-narration-text');
  const thumbCanvas = document.getElementById('demo-thumb-28');
  if (!bar || !txtEl) return;

  bar.style.display = 'flex';
  txtEl.textContent = text;

  if (thumbCanvas) {
    if (showThumb && state.lastResult?.input28) {
      thumbCanvas.getContext('2d').putImageData(
        input28ToImageData(state.lastResult.input28), 0, 0
      );
      thumbCanvas.style.display = 'block';
    } else {
      thumbCanvas.style.display = 'none';
    }
  }
}

async function startDemo() {
  if (!demoData) return;
  const available = state.classes.filter(c => demoData[c.name]?.length > 0);
  if (available.length === 0) return;

  const myToken = ++demoToken;
  demoRunning = true;

  const btn = document.getElementById('btn-watch-demo');
  if (btn) btn.textContent = '⏹ Stop demo';

  const picked = [...available].sort(() => Math.random() - 0.5).slice(0, 4);
  const canvas = document.getElementById('draw-canvas');
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let correctCount = 0;

  for (let dIdx = 0; dIdx < picked.length; dIdx++) {
    if (myToken !== demoToken) return;
    const cls = picked[dIdx];
    const variants = demoData[cls.name];
    const drawing = variants[Math.floor(Math.random() * variants.length)];

    clearDrawCanvas();
    setNarration(`(${dIdx + 1}/4) A person drew this…`, false);

    // Scale 256x256 Quick, Draw! coordinates into the visible canvas with a 12% margin
    const W = canvas.width;
    const H = canvas.height;
    const margin = Math.min(W, H) * 0.12;
    const scale = (Math.min(W, H) - 2 * margin) / 256;
    const offX = (W - 256 * scale) / 2;
    const offY = (H - 256 * scale) / 2;

    // Total point count to pace animation to ~2.2 seconds per drawing
    const totalPoints = drawing.reduce((acc, s) => acc + s[0].length, 0);
    const targetMs = 2200;
    const stepMs = Math.max(12, Math.min(40, targetMs / Math.max(1, totalPoints)));

    const tBase = performance.now();
    let elapsedOffset = 0;

    for (const [xs, ys] of drawing) {
      if (myToken !== demoToken) return;
      const stroke = [];
      state.strokes.push(stroke);
      state.isEmpty = false;

      // Batch points slightly so dense strokes stay within ~2.2s
      const batchSize = totalPoints > 140 ? 2 : 1;
      for (let i = 0; i < xs.length; i += batchSize) {
        if (myToken !== demoToken) return;
        for (let b = 0; b < batchSize && i + b < xs.length; b++) {
          elapsedOffset += stepMs;
          stroke.push({
            x: xs[i + b] * scale + offX,
            y: ys[i + b] * scale + offY,
            t: tBase + elapsedOffset,
          });
        }
        renderDrawCanvas();
        await sleep(stepMs * batchSize);
      }

      // Commit prediction after each stroke
      await doPredict(true);
      if (myToken !== demoToken) return;
    }

    // Step 2: show 28x28 input thumbnail
    setNarration('I squash it into 28×28 pixels. This is all I really see.', true);
    await sleep(1100);
    if (myToken !== demoToken) return;

    // Step 3: layers caption
    setNarration('My layers look for edges, then shapes.', true);
    await sleep(900);
    if (myToken !== demoToken) return;

    // Step 4: real model decision
    const res = state.lastResult;
    if (res) {
      const pct = Math.round(res.topProb * 100);
      const lbl = formatClassLabel(res.topLabel);
      if (res.topLabel === cls.name) {
        correctCount++;
        setNarration(`I pick the most likely of 30 things: ${res.topEmoji} ${lbl.primary} (${pct}%)`, true);
      } else {
        const trueLbl = formatClassLabel(cls.name);
        setNarration(`I guessed ${res.topEmoji} ${lbl.primary} (${pct}%), but it was ${cls.emoji} ${trueLbl.primary}. I got this one wrong.`, true);
      }
    }

    await sleep(1600);
  }

  if (myToken !== demoToken) return;
  setNarration(`Demo finished — I got ${correctCount} of ${picked.length} right.`, false);
  stopDemo();
}
