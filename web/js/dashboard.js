/**
 * dashboard.js — Screen 4: Dashboard
 *
 * Renders:
 * - KPI tiles: CNN test acc, top-3 acc, params, model size (KB), live inference ms
 * - CNN-vs-MLP comparison bars
 * - Learning curves (Chart.js): acc & loss, train & val, both models
 * - Per-class accuracy sorted bar chart
 * - 30×30 confusion matrix heatmap with hover tooltips
 * - t-SNE scatter (canvas) with thumbnail hover
 *
 * All values come from metrics.json and tsne.json (already in state).
 */

import { state } from './state.js';

let tsneCanvas, tsneCtx;
let tsneData;
let tsneScale = { minX:0, maxX:1, minY:0, maxY:1, padX:30, padY:30 };

export function initDashboard() {
  // Update live inference ms whenever benchmarking completes
  state.on('inferenceMs', ms => {
    const el = document.getElementById('kpi-infer-ms');
    if (el) el.textContent = `${ms} ms`;
  });

  // Trigger render when tab becomes active
  document.addEventListener('tabChange', e => {
    if (e.detail === 'dashboard') renderDashboard();
  });
}

function renderDashboard() {
  const m = state.metrics;
  if (!m) return;

  renderKPIs(m);
  renderComparisonBars(m);
  renderLearningCurves(m);
  renderPerClassBars(m);
  renderConfusionMatrix(m);
  renderTSNE();
  loadAndRenderExperiments();
}

let experimentsLoaded = false;
async function loadAndRenderExperiments() {
  if (experimentsLoaded) return;
  experimentsLoaded = true;
  const section = document.getElementById('experiments-section');
  if (!section) return;

  try {
    const r = await fetch('./data/extras.json');
    if (!r.ok) return; // hide silently when extras.json is absent
    const extras = await r.json();
    section.style.display = 'block';
    renderParadigms(extras.paradigms || []);
    renderAblations(extras.ablations || []);
    if (extras.robustness) renderRobustnessCharts(extras.robustness);
  } catch (_) {
    // extras.json not present yet; keep panel hidden
  }
}

function renderParadigms(paradigms) {
  const box = document.getElementById('paradigms-table');
  if (!box || paradigms.length === 0) return;
  box.innerHTML = `
    <table style="width:100%;border-collapse:collapse;font-size:.82rem;">
      <thead>
        <tr style="color:#94a3b8;border-bottom:1px solid rgba(255,255,255,0.1);text-align:left;">
          <th style="padding:.45rem .3rem;">Model</th>
          <th style="padding:.45rem .3rem;">Params</th>
          <th style="padding:.45rem .3rem;">Test Acc</th>
          <th style="padding:.45rem .3rem;">Scope</th>
        </tr>
      </thead>
      <tbody>
        ${paradigms.map(p => `
          <tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
            <td style="padding:.45rem .3rem;color:#f1f5f9;font-weight:500;">${p.name}</td>
            <td style="padding:.45rem .3rem;color:#cbd5e1;">${formatNum(p.params)}</td>
            <td style="padding:.45rem .3rem;color:#22d3ee;font-weight:600;">${(p.test_acc * 100).toFixed(2)}%</td>
            <td style="padding:.45rem .3rem;color:#94a3b8;">${p.notes || ''}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderAblations(ablations) {
  const box = document.getElementById('ablations-bars');
  if (!box || ablations.length === 0) return;
  box.innerHTML = ablations.map(a => `
    <div style="margin-bottom:.75rem;">
      <div style="display:flex;justify-content:space-between;font-size:.8rem;margin-bottom:.25rem;">
        <span style="color:#e2e8f0;">${a.name}</span>
        <span style="color:#22d3ee;font-weight:600;">${(a.test_acc * 100).toFixed(2)}%</span>
      </div>
      <div class="bar-track" style="height:8px;">
        <div class="bar-fill" style="width:${(a.test_acc * 100).toFixed(1)}%"></div>
      </div>
    </div>
  `).join('');
}

function renderRobustnessCharts(rob) {
  const opts = xLabel => ({
    responsive: true,
    plugins: { legend: { labels: { color: '#94a3b8', font: { size: 11 } } } },
    scales: {
      x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: xLabel, color: '#64748b' } },
      y: { min: 0, max: 100, ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: 'Accuracy (%)', color: '#64748b' } },
    },
  });

  if (rob.rotation_deg && rob.translation_px) {
    new Chart(document.getElementById('chart-robust-geom'), {
      type: 'line',
      data: {
        labels: rob.rotation_deg.map(d => `${d.x}°`),
        datasets: [
          lineDS('Rotation (°)', rob.rotation_deg.map(d => +(d.acc * 100).toFixed(1)), '#22d3ee', false),
          lineDS('Translation (step)', rob.translation_px.map(d => +(d.acc * 100).toFixed(1)), '#a855f7', true),
        ],
      },
      options: opts('Perturbation Level'),
    });
  }

  if (rob.dilation_steps && rob.salt_noise_pct) {
    new Chart(document.getElementById('chart-robust-noise'), {
      type: 'line',
      data: {
        labels: rob.salt_noise_pct.map(d => `${d.x}%`),
        datasets: [
          lineDS('Salt Noise (%)', rob.salt_noise_pct.map(d => +(d.acc * 100).toFixed(1)), '#f472b6', false),
          lineDS('Dilation (0/1/2)', rob.dilation_steps.map(d => +(d.acc * 100).toFixed(1)), '#34d399', true),
        ],
      },
      options: opts('Noise / Thickening Level'),
    });
  }
}

/* ================================================================
   KPI Tiles
   ================================================================ */
function renderKPIs(m) {
  const cnn = m.models.cnn;
  const onnxSize = document.getElementById('kpi-model-size');

  setText('kpi-test-acc',   `${(cnn.test_acc * 100).toFixed(2)}%`);
  setText('kpi-top3-acc',   `${(cnn.top3_acc * 100).toFixed(2)}%`);
  setText('kpi-params',     formatNum(cnn.params));
  setText('kpi-train-time', `${(cnn.train_seconds / 60).toFixed(1)} min`);

  if (state.inferenceMs !== null) {
    setText('kpi-infer-ms', `${state.inferenceMs} ms`);
  }

  // Model size: fetch HEAD to get content-length, fallback graceful
  if (onnxSize && onnxSize.textContent === '…') {
    fetch('./model/doodlemind.onnx', { method: 'HEAD' })
      .then(r => {
        const len = r.headers.get('content-length');
        if (len) onnxSize.textContent = `${(+len / 1024).toFixed(0)} KB`;
      })
      .catch(() => { onnxSize.textContent = '~1137 KB'; });
  }
}

/* ================================================================
   Comparison Bars
   ================================================================ */
function renderComparisonBars(m) {
  const cnn = m.models.cnn;
  const mlp = m.models.mlp;
  const container = document.getElementById('comparison-bars');
  if (!container || container.dataset.rendered) return;
  container.dataset.rendered = '1';

  const rows = [
    { label: 'Top-1 Accuracy', cnn: cnn.test_acc * 100, mlp: mlp.test_acc * 100 },
    { label: 'Top-3 Accuracy', cnn: cnn.top3_acc * 100, mlp: mlp.top3_acc * 100 },
    { label: 'Parameters (K)', cnn: cnn.params / 1000,  mlp: mlp.params / 1000, unit:'K' },
  ];

  container.innerHTML = rows.map(r => {
    const maxVal = Math.max(r.cnn, r.mlp) * 1.05;
    const cnnPct = (r.cnn / maxVal * 100).toFixed(1);
    const mlpPct = (r.mlp / maxVal * 100).toFixed(1);
    const fmtCNN = r.unit ? `${r.cnn.toFixed(1)}K` : `${r.cnn.toFixed(2)}%`;
    const fmtMLP = r.unit ? `${r.mlp.toFixed(1)}K` : `${r.mlp.toFixed(2)}%`;
    return `
      <div style="margin-bottom:1rem;">
        <div style="font-size:.8rem;color:#94a3b8;margin-bottom:.35rem;">${r.label}</div>
        <div style="display:flex;align-items:center;gap:.5rem;margin-bottom:.25rem;">
          <span style="font-size:.75rem;width:38px;color:#22d3ee">CNN</span>
          <div class="bar-track" style="flex:1;height:10px;">
            <div class="bar-fill" style="width:${cnnPct}%;background:linear-gradient(90deg,#22d3ee,#a855f7)"></div>
          </div>
          <span style="font-size:.78rem;width:52px;text-align:right;color:#e2e8f0">${fmtCNN}</span>
        </div>
        <div style="display:flex;align-items:center;gap:.5rem;">
          <span style="font-size:.75rem;width:38px;color:#f472b6">MLP</span>
          <div class="bar-track" style="flex:1;height:10px;">
            <div class="bar-fill" style="width:${mlpPct}%;background:linear-gradient(90deg,#f472b6,#ec4899)"></div>
          </div>
          <span style="font-size:.78rem;width:52px;text-align:right;color:#e2e8f0">${fmtMLP}</span>
        </div>
      </div>
    `;
  }).join('');
}

/* ================================================================
   Learning Curves (Chart.js)
   ================================================================ */
let accChart = null, lossChart = null;

function renderLearningCurves(m) {
  if (accChart) return;  // already drawn

  const cnn = m.models.cnn.history;
  const mlp = m.models.mlp.history;
  const cnnEpochs = Array.from({ length: cnn.train_loss.length }, (_, i) => i + 1);
  const mlpEpochs = Array.from({ length: mlp.train_loss.length }, (_, i) => i + 1);

  const chartDefaults = {
    responsive: true,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { labels: { color: '#94a3b8', boxWidth: 14, font: { size: 11 } } },
    },
    scales: {
      x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: 'Epoch', color: '#64748b' } },
      y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' } },
    },
  };

  accChart = new Chart(document.getElementById('chart-acc'), {
    type: 'line',
    data: {
      labels: cnnEpochs,
      datasets: [
        lineDS('CNN Train Acc',  cnn.train_acc.map(v=>v*100), '#22d3ee', false),
        lineDS('CNN Val Acc',    cnn.val_acc.map(v=>v*100),   '#0284c7', false),
        lineDS('MLP Train Acc',  mlp.train_acc.map(v=>v*100), '#f472b6', true),
        lineDS('MLP Val Acc',    mlp.val_acc.map(v=>v*100),   '#db2777', true),
      ],
    },
    options: {
      ...chartDefaults,
      scales: { ...chartDefaults.scales, y: { ...chartDefaults.scales.y, title: { display: true, text: 'Accuracy (%)', color: '#64748b' } } },
    },
  });

  lossChart = new Chart(document.getElementById('chart-loss'), {
    type: 'line',
    data: {
      labels: cnnEpochs,
      datasets: [
        lineDS('CNN Train Loss', cnn.train_loss, '#22d3ee', false),
        lineDS('CNN Val Loss',   cnn.val_loss,   '#0284c7', false),
        lineDS('MLP Train Loss', mlp.train_loss, '#f472b6', true),
        lineDS('MLP Val Loss',   mlp.val_loss,   '#db2777', true),
      ],
    },
    options: {
      ...chartDefaults,
      scales: { ...chartDefaults.scales, y: { ...chartDefaults.scales.y, title: { display: true, text: 'Cross-Entropy Loss', color: '#64748b' } } },
    },
  });
}

function lineDS(label, data, color, dashed) {
  return {
    label,
    data,
    borderColor: color,
    borderWidth: dashed ? 1.8 : 2.2,
    borderDash: dashed ? [5, 3] : [],
    pointRadius: 2.5,
    tension: 0.3,
    fill: false,
  };
}

/* ================================================================
   Per-Class Accuracy bars
   ================================================================ */
function renderPerClassBars(m) {
  const container = document.getElementById('per-class-bars');
  if (!container || container.dataset.rendered) return;
  container.dataset.rendered = '1';

  const cnnAcc = m.models.cnn.per_class_acc;
  const indexed = cnnAcc.map((v, i) => ({ name: m.classes[i], acc: v }));
  indexed.sort((a, b) => a.acc - b.acc);  // ascending

  container.innerHTML = indexed.map(item => `
    <div class="pc-row">
      <div class="pc-name">${item.name}</div>
      <div class="pc-track"><div class="pc-fill" style="width:${(item.acc*100).toFixed(1)}%"></div></div>
      <div class="pc-pct">${(item.acc*100).toFixed(1)}%</div>
    </div>
  `).join('');
}

/* ================================================================
   Confusion Matrix
   ================================================================ */
function renderConfusionMatrix(m) {
  const container = document.getElementById('cm-container');
  if (!container || container.dataset.rendered) return;
  container.dataset.rendered = '1';

  const cm = m.confusion_matrix;
  const classes = m.classes;
  const N = classes.length;

  // Row-normalise
  const norm = cm.map(row => {
    const s = row.reduce((a, b) => a + b, 0) || 1;
    return row.map(v => v / s);
  });

  // Build table
  const tooltip = document.getElementById('cm-tooltip');

  // Header row
  let html = '<table class="cm-table"><tr><td style="width:60px;"></td>';
  for (const cls of classes) {
    html += `<td class="cm-header">${cls}</td>`;
  }
  html += '</tr>';

  for (let r = 0; r < N; r++) {
    html += `<tr><td class="cm-row-label">${classes[r]}</td>`;
    for (let c = 0; c < N; c++) {
      const v = norm[r][c];
      const raw = cm[r][c];
      const bg  = infernoColorHex(v);
      html += `<td class="cm-cell"
        style="background:${bg}"
        data-true="${classes[r]}"
        data-pred="${classes[c]}"
        data-val="${(v*100).toFixed(1)}"
        data-raw="${raw}"
      ></td>`;
    }
    html += '</tr>';
  }
  html += '</table>';
  container.innerHTML = html;

  // Tooltip on hover
  container.addEventListener('mousemove', e => {
    const cell = e.target.closest('.cm-cell');
    if (!cell) { tooltip.style.display = 'none'; return; }
    tooltip.style.display = 'block';
    tooltip.style.left = `${e.clientX + 12}px`;
    tooltip.style.top  = `${e.clientY + 12}px`;
    tooltip.innerHTML =
      `<strong>True:</strong> ${cell.dataset.true}<br>
       <strong>Pred:</strong> ${cell.dataset.pred}<br>
       <strong>Recall:</strong> ${cell.dataset.val}% (${cell.dataset.raw} samples)`;
  });
  container.addEventListener('mouseleave', () => { tooltip.style.display = 'none'; });
}

function infernoColorHex(t) {
  // Inline a simplified 5-stop inferno for the CM cells
  const stops = [
    [0,   [0,   0,   4  ]],
    [0.25,[101, 21,  110]],
    [0.5, [212, 72,  66 ]],
    [0.75,[250, 193, 39 ]],
    [1.0, [252, 255, 255]],
  ];
  let lo = stops[0], hi = stops[stops.length-1];
  for (let j = 0; j < stops.length-1; j++) {
    if (t >= stops[j][0] && t <= stops[j+1][0]) { lo=stops[j]; hi=stops[j+1]; break; }
  }
  const f = hi[0]===lo[0] ? 0 : (t-lo[0])/(hi[0]-lo[0]);
  const r = Math.round(lo[1][0]+f*(hi[1][0]-lo[1][0]));
  const g = Math.round(lo[1][1]+f*(hi[1][1]-lo[1][1]));
  const b = Math.round(lo[1][2]+f*(hi[1][2]-lo[1][2]));
  return `rgb(${r},${g},${b})`;
}

/* ================================================================
   t-SNE Scatter
   ================================================================ */
function renderTSNE() {
  if (!state.tsne || state.tsne.length === 0) return;

  tsneCanvas = document.getElementById('tsne-canvas');
  tsneCtx    = tsneCanvas.getContext('2d');
  tsneData   = state.tsne;

  const palette = genPalette(30);
  const classNames = state.metrics.classes;

  // Compute data bounds
  let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity;
  for (const p of tsneData) {
    if (p.x < minX) minX=p.x; if (p.x > maxX) maxX=p.x;
    if (p.y < minY) minY=p.y; if (p.y > maxY) maxY=p.y;
  }

  const W = tsneCanvas.offsetWidth || 700;
  const H = Math.round(W * 0.68);
  tsneCanvas.width  = W;
  tsneCanvas.height = H;
  const PAD = 24;

  function toScreen(x, y) {
    return {
      sx: PAD + (x - minX) / (maxX - minX) * (W - 2*PAD),
      sy: PAD + (y - minY) / (maxY - minY) * (H - 2*PAD),
    };
  }

  tsneCtx.fillStyle = '#0f172a';
  tsneCtx.fillRect(0, 0, W, H);

  // Draw points
  for (const pt of tsneData) {
    const ci = classNames.indexOf(pt.label);
    const { sx, sy } = toScreen(pt.x, pt.y);
    tsneCtx.beginPath();
    tsneCtx.arc(sx, sy, 4, 0, Math.PI*2);
    tsneCtx.fillStyle = palette[ci] || '#888';
    tsneCtx.globalAlpha = 0.82;
    tsneCtx.fill();
    tsneCtx.globalAlpha = 1.0;
  }

  // Store for hit-testing
  tsneCanvas._toScreen = toScreen;
  tsneCanvas._palette  = palette;
  tsneCanvas._classNames = classNames;

  setupTSNETooltip();
}

function setupTSNETooltip() {
  const wrap    = document.getElementById('tsne-canvas-wrap');
  const tooltip = document.getElementById('tsne-tooltip');
  const tImg    = document.getElementById('tsne-tt-img');
  const tLabel  = document.getElementById('tsne-tt-label');

  tsneCanvas.addEventListener('mousemove', e => {
    const rect = tsneCanvas.getBoundingClientRect();
    const mx = (e.clientX - rect.left) * (tsneCanvas.width / rect.width);
    const my = (e.clientY - rect.top)  * (tsneCanvas.height / rect.height);

    // Find nearest point within 10px
    let best = null, bestD = 100;
    for (const pt of tsneData) {
      const { sx, sy } = tsneCanvas._toScreen(pt.x, pt.y);
      const d = Math.hypot(mx - sx, my - sy);
      if (d < bestD) { bestD = d; best = pt; }
    }

    if (best) {
      tImg.src = best.thumb;
      tLabel.textContent = best.label;
      tooltip.style.display = 'flex';
      tooltip.style.left = `${e.offsetX + 16}px`;
      tooltip.style.top  = `${e.offsetY - 16}px`;
    } else {
      tooltip.style.display = 'none';
    }
  });

  tsneCanvas.addEventListener('mouseleave', () => { tooltip.style.display='none'; });
}

/* ================================================================
   Helpers
   ================================================================ */
function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function formatNum(n) {
  return n >= 1e6 ? `${(n/1e6).toFixed(2)}M` : n >= 1e3 ? `${(n/1e3).toFixed(1)}K` : String(n);
}

function genPalette(n) {
  return Array.from({ length: n }, (_, i) => `hsl(${Math.round(i*360/n)},80%,60%)`);
}

