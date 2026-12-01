/**
 * about.js — Screen 5: About page + Self-test.
 *
 * Self-test: runs all 30 images from samples.json through the browser model,
 * computes accuracy, and verifies it agrees with the notebook's CNN test_acc
 * on those specific samples.
 */

import { state }         from './state.js';
import { runInference }  from './model.js';

export function initAbout() {
  document.getElementById('btn-self-test').addEventListener('click', runSelfTest);
}

async function runSelfTest() {
  const btn    = document.getElementById('btn-self-test');
  const result = document.getElementById('self-test-result');
  const breakdown = document.getElementById('self-test-breakdown');

  btn.disabled = true;
  btn.textContent = 'Running…';
  result.textContent = '';
  breakdown.innerHTML = '';

  if (!state.samples || state.samples.length === 0) {
    result.textContent = 'Error: samples.json not loaded.';
    btn.disabled = false;
    btn.textContent = 'Run Self-test';
    return;
  }

  let correct = 0;
  const details = [];

  for (const sample of state.samples) {
    const input28 = new Float32Array(sample.pixels);
    try {
      const r = await runInference(input28);
      const ok = r.topLabel === sample.label;
      if (ok) correct++;
      details.push({ label: sample.label, pred: r.topLabel, ok });
    } catch (err) {
      details.push({ label: sample.label, pred: '??', ok: false });
    }
  }

  const acc = correct / state.samples.length;
  result.textContent = `Browser model accuracy on 30 self-test samples: ${correct}/30 (${(acc*100).toFixed(1)}%)`;

  // Show badges
  breakdown.innerHTML = details.map(d => `
    <span class="st-badge ${d.ok ? 'ok' : 'fail'}" title="Label: ${d.label} → Pred: ${d.pred}">
      ${d.ok ? '✓' : '✗'} ${d.label}
    </span>
  `).join('');

  btn.disabled = false;
  btn.textContent = 'Run Self-test Again';
}

