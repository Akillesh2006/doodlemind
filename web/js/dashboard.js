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
    renderFindings(extras.findings, extras.integrity, extras.meta);
    renderParadigms(extras.paradigms || []);
    renderAblations(extras.ablations || []);
    if (extras.robustness) renderRobustnessCharts(extras.robustness);
    if (extras.data_efficiency) renderDataEfficiency(extras.data_efficiency);
  } catch (_) {
    // extras.json not present yet; keep panel hidden
  }
}

function renderFindings(findings, integrity, meta) {
  const card = document.getElementById('findings-card');
  const list = document.getElementById('findings-list');
  const metaEl = document.getElementById('findings-meta');
  if (!card || !list || !metaEl) return;

  const hasFindings = Array.isArray(findings) && findings.length > 0;
  if (!hasFindings && !integrity && !meta) return;

  card.style.display = 'block';
  list.replaceChildren();
  if (hasFindings) {
    for (const sentence of findings) {
      const li = document.createElement('li');
      li.textContent = String(sentence);
      list.appendChild(li);
    }
  }

  metaEl.replaceChildren();
  if (integrity && integrity.abs_diff != null) {
    const line1 = document.createElement('div');
    line1.textContent = `Test split verified against the deployed model (difference ${integrity.abs_diff})`;
    metaEl.appendChild(line1);
  }
  if (meta) {
    const gpu = meta.gpu ?? meta.gpu_name ?? 'GPU';
    const dt = meta.date ? String(meta.date).slice(0, 10) : '';
    const line2 = document.createElement('div');
    line2.textContent = dt ? `Run on ${gpu}, ${dt}` : `Run on ${gpu}`;
    metaEl.appendChild(line2);
  }
}

function renderParadigms(paradigms) {
  const card = document.getElementById('paradigms-card');
  const box = document.getElementById('paradigms-table');
  if (!card || !box || paradigms.length === 0) return;

  card.style.display = 'block';
  const hasSize = paradigms.some(p => p.size_mb !== undefined);
  const hasCpu = paradigms.some(p => p.cpu_ms !== undefined);

  const table = document.createElement('table');
  table.style.cssText = 'width:100%;border-collapse:collapse;font-size:.82rem;';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  headRow.style.cssText = 'color:#94a3b8;border-bottom:1px solid rgba(255,255,255,0.1);text-align:left;';
  const headers = ['Model', 'Params', 'Test Acc'];
  if (hasSize) headers.push('Size (MB)');
  if (hasCpu) headers.push('CPU ms');
  headers.push('Scope');

  for (const h of headers) {
    const th = document.createElement('th');
    th.style.padding = '.45rem .3rem';
    th.textContent = h;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const p of paradigms) {
    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';

    const addCell = (txt, css) => {
      const td = document.createElement('td');
      td.style.cssText = `padding:.45rem .3rem;${css}`;
      td.textContent = txt;
      tr.appendChild(td);
    };

    addCell(String(p.name ?? ''), 'color:#f1f5f9;font-weight:500;');
    addCell(p.params != null ? formatNum(p.params) : 'n/a', 'color:#cbd5e1;');
    addCell(`${(p.test_acc * 100).toFixed(2)}%`, 'color:#22d3ee;font-weight:600;');
    if (hasSize) {
      addCell(p.size_mb != null ? Number(p.size_mb).toFixed(2) : 'n/a', 'color:#cbd5e1;');
    }
    if (hasCpu) {
      addCell(p.cpu_ms != null ? Number(p.cpu_ms).toFixed(2) : 'n/a', 'color:#cbd5e1;');
    }
    addCell(String(p.notes ?? ''), 'color:#94a3b8;');
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  box.replaceChildren(table);
}

function renderAblations(ablations) {
  const card = document.getElementById('ablations-card');
  const box = document.getElementById('ablations-bars');
  if (!card || !box || ablations.length === 0) return;

  card.style.display = 'block';
  box.replaceChildren();

  for (const a of ablations) {
    const wrap = document.createElement('div');
    wrap.style.marginBottom = '.75rem';

    const top = document.createElement('div');
    top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-size:.8rem;margin-bottom:.25rem;gap:.5rem;';

    const left = document.createElement('span');
    left.style.color = '#e2e8f0';
    left.textContent = String(a.name ?? '');

    if (a.verdict) {
      const chip = document.createElement('span');
      chip.className = 'verdict-chip';
      if (a.verdict === 'within run-to-run noise') {
        chip.classList.add('verdict-noise');
        chip.textContent = 'within noise';
      } else if (a.verdict === 'clearly worse') {
        chip.classList.add('verdict-worse');
        chip.textContent = 'clearly worse';
      } else if (a.verdict === 'clearly better') {
        chip.classList.add('verdict-better');
        chip.textContent = 'clearly better';
      } else {
        chip.classList.add('verdict-muted');
        chip.textContent = String(a.verdict);
      }
      left.appendChild(chip);
    }

    const right = document.createElement('span');
    right.style.cssText = 'color:#22d3ee;font-weight:600;white-space:nowrap;';
    const pctStr = `${(a.test_acc * 100).toFixed(2)}%`;
    right.textContent = a.std != null ? `${pctStr} ± ${(a.std * 100).toFixed(2)}%` : pctStr;

    top.appendChild(left);
    top.appendChild(right);

    const track = document.createElement('div');
    track.className = 'bar-track';
    track.style.height = '8px';
    const fill = document.createElement('div');
    fill.className = 'bar-fill';
    fill.style.width = `${(a.test_acc * 100).toFixed(1)}%`;
    track.appendChild(fill);

    wrap.appendChild(top);
    wrap.appendChild(track);
    box.appendChild(wrap);
  }
}

function addRobustSeries(datasets, label, points, rgb, dashed) {
  const hasCI = points.every(p => p.ci_low != null && p.ci_high != null);
  if (hasCI) {
    datasets.push({
      label: '',
      data: points.map(p => +(p.ci_low * 100).toFixed(2)),
      borderColor: 'transparent',
      backgroundColor: 'transparent',
      pointRadius: 0,
      fill: false,
      tension: 0.3,
    });
    datasets.push({
      label: '',
      data: points.map(p => +(p.ci_high * 100).toFixed(2)),
      borderColor: 'transparent',
      backgroundColor: `rgba(${rgb},0.16)`,
      pointRadius: 0,
      fill: '-1',
      tension: 0.3,
    });
  }
  datasets.push(lineDS(label, points.map(d => +(d.acc * 100).toFixed(1)), `rgb(${rgb})`, dashed));
}

function renderRobustnessCharts(rob) {
  const row = document.getElementById('robustness-row');
  if (row) row.style.display = 'grid';

  const opts = xLabel => ({
    responsive: true,
    plugins: {
      legend: {
        labels: {
          color: '#94a3b8',
          font: { size: 11 },
          filter: item => Boolean(item.text),
        },
      },
    },
    scales: {
      x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: xLabel, color: '#64748b' } },
      y: { min: 0, max: 100, ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: 'Accuracy (%)', color: '#64748b' } },
    },
  });

  if (rob.rotation_deg && rob.translation_px) {
    const ds = [];
    addRobustSeries(ds, 'Rotation (°)', rob.rotation_deg, '34,211,238', false);
    addRobustSeries(ds, 'Translation (step)', rob.translation_px, '168,85,247', true);
    if (rob.baseline_acc != null) {
      const bVal = +(rob.baseline_acc * 100).toFixed(1);
      ds.push(lineDS('Baseline', rob.rotation_deg.map(() => bVal), '#64748b', true));
    }
    new Chart(document.getElementById('chart-robust-geom'), {
      type: 'line',
      data: { labels: rob.rotation_deg.map(d => `${d.x}°`), datasets: ds },
      options: opts('Perturbation Level'),
    });
  }

  if (rob.dilation_steps && rob.salt_noise_pct) {
    const ds = [];
    addRobustSeries(ds, 'Salt Noise (%)', rob.salt_noise_pct, '244,114,182', false);
    addRobustSeries(ds, 'Dilation (0/1/2)', rob.dilation_steps, '52,211,153', true);
    if (rob.baseline_acc != null) {
      const bVal = +(rob.baseline_acc * 100).toFixed(1);
      ds.push(lineDS('Baseline', rob.salt_noise_pct.map(() => bVal), '#64748b', true));
    }
    new Chart(document.getElementById('chart-robust-noise'), {
      type: 'line',
      data: { labels: rob.salt_noise_pct.map(d => `${d.x}%`), datasets: ds },
      options: opts('Noise / Thickening Level'),
    });
  }

  if (rob.phone_like && rob.phone_like.acc != null) {
    const tile = document.getElementById('phone-like-tile');
    const accEl = document.getElementById('phone-like-acc');
    const ciEl = document.getElementById('phone-like-ci');
    if (tile && accEl && ciEl) {
      tile.style.display = 'block';
      accEl.textContent = `${(rob.phone_like.acc * 100).toFixed(2)}%`;
      if (rob.phone_like.ci_low != null && rob.phone_like.ci_high != null) {
        ciEl.textContent = `95% CI: [${(rob.phone_like.ci_low * 100).toFixed(1)}%, ${(rob.phone_like.ci_high * 100).toFixed(1)}%]`;
      }
    }
  }
}

function renderDataEfficiency(eff) {
  const card = document.getElementById('data-efficiency-card');
  const canvasEl = document.getElementById('chart-data-efficiency');
  if (!card || !canvasEl || !Array.isArray(eff.points) || eff.points.length === 0) return;

  card.style.display = 'block';
  const datasets = [
    {
      label: 'CNN from scratch',
      data: eff.points.map(pt => ({ x: pt.n_per_class, y: +(pt.cnn_acc * 100).toFixed(2) })),
      borderColor: '#22d3ee',
      borderWidth: 2.2,
      pointRadius: 3.5,
      tension: 0.2,
      fill: false,
    },
    {
      label: 'CLIP linear probe',
      data: eff.points.map(pt => ({ x: pt.n_per_class, y: +(pt.clip_probe_acc * 100).toFixed(2) })),
      borderColor: '#a855f7',
      borderWidth: 2.2,
      pointRadius: 3.5,
      tension: 0.2,
      fill: false,
    },
  ];

  if (eff.clip_zero_shot_acc != null) {
    const zs = +(eff.clip_zero_shot_acc * 100).toFixed(2);
    datasets.push({
      label: 'CLIP zero-shot',
      data: eff.points.map(pt => ({ x: pt.n_per_class, y: zs })),
      borderColor: '#f472b6',
      borderWidth: 1.8,
      borderDash: [6, 4],
      pointRadius: 0,
      fill: false,
    });
  }

  new Chart(canvasEl, {
    type: 'line',
    data: { datasets },
    options: {
      responsive: true,
      plugins: { legend: { labels: { color: '#94a3b8', font: { size: 11 } } } },
      scales: {
        x: {
          type: 'logarithmic',
          ticks: {
            color: '#94a3b8',
            callback: val => Number.isInteger(Math.log10(val)) || [10, 50, 250, 1000].includes(val) ? val : '',
          },
          grid: { color: 'rgba(255,255,255,0.05)' },
          title: { display: true, text: 'Images per class (log scale)', color: '#64748b' },
        },
        y: {
          min: 0,
          max: 100,
          ticks: { color: '#94a3b8' },
          grid: { color: 'rgba(255,255,255,0.05)' },
          title: { display: true, text: 'Test Accuracy (%)', color: '#64748b' },
        },
      },
    },
  });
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

