/**
 * main.js — App entry point.
 * Loads data, bootstraps the model, wires up tabs, and launches each screen.
 */

import { state } from './state.js';
import { loadModel, benchmarkInference } from './model.js';
import { initI18n } from './i18n.js';
import { initDraw, initPredictionUI } from './draw.js';
import { initExplain } from './explain.js';
import { initDemo } from './demo.js';
import { initBrain } from './brain.js';
import { initGame } from './game.js';
import { initDashboard } from './dashboard.js';
import { initAbout } from './about.js';

const DATA_FILES = {
  classes: './data/classes.json',
  metrics: './data/metrics.json',
  tsne:    './data/tsne.json',
  samples: './data/samples.json',
};

async function bootstrap() {
  const overlay   = document.getElementById('loading-overlay');
  const statusEl  = document.getElementById('load-status');
  const errorBanner = document.getElementById('error-banner');

  function setStatus(msg) {
    console.log('[DoodleMind]', msg);
    if (statusEl) statusEl.textContent = msg;
  }

  /* ---- 1. Load JSON data ---- */
  setStatus('Loading dataset classes…');
  try {
    const [classes, metrics, tsne, samples] = await Promise.all([
      fetchJSON(DATA_FILES.classes),
      fetchJSON(DATA_FILES.metrics),
      fetchJSON(DATA_FILES.tsne),
      fetchJSON(DATA_FILES.samples),
    ]);
    state.classes = classes;
    state.metrics = metrics;
    state.tsne    = tsne;
    state.samples = samples;
    setStatus(`Loaded ${classes.length} classes, ${tsne.length} t-SNE points ✓`);
  } catch (err) {
    console.error('[DoodleMind] Data load error:', err);
    setStatus('');
    if (errorBanner) {
      errorBanner.textContent =
        `Could not load data files. Make sure you have unzipped doodlemind_artifacts.zip into web/. Error: ${err.message}`;
      errorBanner.classList.add('visible');
    }
    hideOverlay(overlay);
    return;
  }

  /* ---- 2. Load ONNX model ---- */
  const ok = await loadModel(setStatus);
  if (!ok) {
    if (errorBanner) {
      errorBanner.textContent =
        'Could not load doodlemind.onnx. Make sure web/model/doodlemind.onnx exists and you are serving from the web/ directory.';
      errorBanner.classList.add('visible');
    }
    hideOverlay(overlay);
    return;
  }

  /* ---- 3. Init screens ---- */
  setStatus('Initialising…');
  await initI18n();
  initDraw();
  initExplain();
  initDemo();
  initPredictionUI();
  initBrain();
  initGame();
  initDashboard();
  initAbout();
  initTabs();

  /* ---- 4. Hide loading overlay ---- */
  hideOverlay(overlay);

  /* ---- 5. Benchmark in background ---- */
  setTimeout(() => benchmarkInference(), 1000);
}

function hideOverlay(overlay) {
  if (!overlay) return;
  overlay.classList.add('hidden');
  setTimeout(() => { overlay.style.display = 'none'; }, 600);
}

/* ---- Tab navigation ---- */
function initTabs() {
  const tabs    = document.querySelectorAll('.nav-tab');
  const screens = document.querySelectorAll('.screen');

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;

      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');

      screens.forEach(s => {
        s.classList.toggle('active', s.id === `screen-${target}`);
      });

      // Notify screens so they can lazily render
      document.dispatchEvent(new CustomEvent('tabChange', { detail: target }));
    });
  });
}

async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} fetching ${url}`);
  return r.json();
}

// Kick off
bootstrap();

