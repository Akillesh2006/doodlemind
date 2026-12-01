/**
 * game.js — Screen 3: Quick Draw Game (Classic & Trick the AI modes).
 *
 * Classic:
 * - 6 rounds, 20s each, no repeated classes, win when top-1 == target with prob >= 0.6.
 *
 * Trick the AI:
 * - Uses top 8 most-confused pairs computed from state.metrics.confusion_matrix.
 * - 6 rounds, 30s each, no repeated pairs: "Draw a <A> that fools me into saying <B>".
 * - Win when top-1 == B with prob >= 0.5.
 * - On win, shows player's 28x28 input next to a real dataset sample of B + "You found a blind spot."
 */

import { state } from './state.js';
import { runInference } from './model.js';
import { strokesToInput28, input28ToImageData } from './preprocess.js';
import { playWinChime, formatClassLabel } from './i18n.js';

const ROUNDS = 6;
const CLASSIC_SECS = 20;
const TRICK_SECS = 30;
const CLASSIC_THRESH = 0.6;
const TRICK_THRESH = 0.5;
const THROTTLE_MS = 150;

let gameMode = 'classic'; // 'classic' | 'trick'
let topConfusedPairs = []; // [{ aIdx, bIdx, count }]

let gameActive = false;
let roundIndex = 0;
let roundTargets = []; // Classic: [{name, emoji}] | Trick: [{drawCls, foolCls}]
let scores = []; // {won, timeTaken, thumb, labelText}
let timer = null;
let roundTotalSecs = CLASSIC_SECS;
let secsLeft = CLASSIC_SECS;
let roundStart = 0;
let drawing = false;
let currentStroke = [];
let strokes = [];
let lastPredictTime = 0;
let roundEnded = false;
let lastGameInput28 = null;

let canvas, ctx;

export function initGame() {
  canvas = document.getElementById('game-canvas');
  ctx = canvas.getContext('2d');

  computeTopConfusedPairs();
  resizeGameCanvas();
  window.addEventListener('resize', resizeGameCanvas);

  canvas.addEventListener('pointerdown', gdDown);
  canvas.addEventListener('pointermove', gdMove);
  canvas.addEventListener('pointerup', gdUp);
  canvas.addEventListener('pointercancel', gdUp);

  document.getElementById('btn-play-again').addEventListener('click', startGame);
  document.getElementById('btn-start-game').addEventListener('click', startGame);

  // Mode toggle buttons (Classic / Trick the AI)
  const modeBtns = document.querySelectorAll('.game-mode-btn');
  modeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      gameMode = btn.dataset.mode;
      modeBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === gameMode));
      clearInterval(timer);
      gameActive = false;
      updateModeDescription();
      showGameStart();
    });
  });

  updateModeDescription();
  renderGameCanvas();
  showGameStart();
}

/** Compute the 8 most-confused class pairs from confusion_matrix by summing cm[i][j] + cm[j][i]. */
function computeTopConfusedPairs() {
  const cm = state.metrics?.confusion_matrix;
  if (!cm || cm.length === 0) return;

  const pairs = [];
  const n = cm.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      pairs.push({ i, j, total: cm[i][j] + cm[j][i] });
    }
  }
  pairs.sort((a, b) => b.total - a.total);
  topConfusedPairs = pairs.slice(0, 8);
}

function updateModeDescription() {
  const desc = document.getElementById('game-mode-desc');
  if (!desc) return;
  if (gameMode === 'trick') {
    desc.innerHTML =
      '6 rounds · 30 seconds each<br>Draw one object so convincingly wrong that the AI mistakes it for its lookalike (≥50% confidence).';
  } else {
    desc.innerHTML =
      '6 rounds · 20 seconds each<br>Draw the class shown — win when the model recognises it at ≥60% confidence.';
  }
}

function resizeGameCanvas() {
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  renderGameCanvas();
}

/* ---- Game flow ---- */
function startGame() {
  scores = [];
  roundIndex = 0;

  if (gameMode === 'trick' && topConfusedPairs.length >= ROUNDS) {
    const shuffledPairs = [...topConfusedPairs].sort(() => Math.random() - 0.5).slice(0, ROUNDS);
    roundTargets = shuffledPairs.map(p => {
      const flip = Math.random() < 0.5;
      const drawIdx = flip ? p.i : p.j;
      const foolIdx = flip ? p.j : p.i;
      return {
        drawCls: state.classes[drawIdx],
        foolCls: state.classes[foolIdx],
      };
    });
    roundTotalSecs = TRICK_SECS;
  } else {
    const shuffled = [...state.classes].sort(() => Math.random() - 0.5);
    roundTargets = shuffled.slice(0, ROUNDS);
    roundTotalSecs = CLASSIC_SECS;
  }

  startRound();
}

function startRound() {
  roundEnded = false;
  strokes = [];
  currentStroke = [];
  lastGameInput28 = null;
  secsLeft = roundTotalSecs;
  roundStart = Date.now();

  hideEndScreen();
  showRoundUI();
  updateScoreBoard();

  const blindSpotBox = document.getElementById('trick-blindspot');
  if (blindSpotBox) blindSpotBox.style.display = 'none';

  const promptEl = document.getElementById('game-prompt');
  if (gameMode === 'trick') {
    const { drawCls, foolCls } = roundTargets[roundIndex];
    const dLbl = formatClassLabel(drawCls.name);
    const fLbl = formatClassLabel(foolCls.name);
    promptEl.innerHTML =
      `Draw a <span class="target-class">${drawCls.emoji} ${dLbl.primary}</span> that fools me into saying <span class="target-class">${foolCls.emoji} ${fLbl.primary}</span>`;
  } else {
    const target = roundTargets[roundIndex];
    const tLbl = formatClassLabel(target.name);
    const sub = tLbl.secondary ? ` <small style="font-size:.65em;opacity:.7">(${tLbl.secondary})</small>` : '';
    promptEl.innerHTML = `Draw a <span class="target-class">${target.emoji} ${tLbl.primary}</span>${sub}`;
  }

  document.getElementById('game-status').textContent = '';
  renderGameCanvas();
  updateCountdown(1.0);

  clearInterval(timer);
  timer = setInterval(onTick, 1000);
}

function onTick() {
  secsLeft--;
  updateCountdown(secsLeft / roundTotalSecs);
  document.getElementById('game-timer-label').textContent = `${secsLeft}s`;
  if (secsLeft <= 0) endRound(false);
}

function endRound(won) {
  if (!gameActive || roundEnded) return;
  clearInterval(timer);
  roundEnded = true;

  const timeTaken = won ? parseFloat(((Date.now() - roundStart) / 1000).toFixed(1)) : roundTotalSecs;
  const thumb = captureThumb();

  const targetItem = roundTargets[roundIndex];
  const labelText = gameMode === 'trick'
    ? `${targetItem.drawCls.emoji}→${targetItem.foolCls.emoji} ${targetItem.foolCls.name}`
    : `${targetItem.emoji} ${targetItem.name}`;

  scores.push({ won, timeTaken, thumb, labelText });

  const statusEl = document.getElementById('game-status');
  if (won) {
    playWinChime();
    launchConfetti();
    if (gameMode === 'trick') {
      statusEl.textContent = `You found a blind spot! Fooled into ${targetItem.foolCls.emoji} ${targetItem.foolCls.name} in ${timeTaken}s`;
      showBlindSpotComparison(targetItem.foolCls.name, lastGameInput28);
    } else {
      statusEl.textContent = `Got it! It's a ${targetItem.emoji} ${targetItem.name}! (${timeTaken}s)`;
    }
  } else {
    if (gameMode === 'trick') {
      statusEl.textContent = `Time's up! Couldn't fool me into ${targetItem.foolCls.emoji} ${targetItem.foolCls.name}.`;
    } else {
      statusEl.textContent = `Time's up! It was: ${targetItem.emoji} ${targetItem.name}`;
    }
  }

  updateScoreBoard();
  const delay = won && gameMode === 'trick' ? 2800 : 1800;
  setTimeout(() => nextRound(), delay);
}

function showBlindSpotComparison(foolName, input28) {
  const box = document.getElementById('trick-blindspot');
  const pCanvas = document.getElementById('trick-player-28');
  const sCanvas = document.getElementById('trick-sample-28');
  if (!box || !pCanvas || !sCanvas || !input28) return;

  pCanvas.getContext('2d').putImageData(input28ToImageData(input28), 0, 0);

  const sample = state.samples.find(s => s.label === foolName);
  if (sample) {
    sCanvas.getContext('2d').putImageData(input28ToImageData(sample.pixels), 0, 0);
  }
  box.style.display = 'flex';
}

function nextRound() {
  roundIndex++;
  if (roundIndex >= ROUNDS) {
    showEndScreen();
  } else {
    startRound();
  }
}

/* ---- Drawing ---- */
function gdDown(e) {
  if (roundEnded) return;
  e.preventDefault();
  drawing = true;
  canvas.setPointerCapture(e.pointerId);
  currentStroke = [getPos(e)];
  renderGameCanvas();
}

function gdMove(e) {
  if (!drawing || roundEnded) return;
  e.preventDefault();
  currentStroke.push(getPos(e));
  renderGameCanvas();

  const now = Date.now();
  if (now - lastPredictTime >= THROTTLE_MS) {
    lastPredictTime = now;
    doGamePredict();
  }
}

function gdUp() {
  if (!drawing) return;
  drawing = false;
  if (currentStroke.length > 0) {
    strokes.push(currentStroke);
    currentStroke = [];
    renderGameCanvas();
    doGamePredict();
  }
}

function getPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * devicePixelRatio,
    y: (e.clientY - rect.top) * devicePixelRatio,
  };
}

function renderGameCanvas() {
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#07070f';
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 3 * devicePixelRatio;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (let i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x, stroke[i].y);
    if (stroke.length === 1) ctx.arc(stroke[0].x, stroke[0].y, 3 * devicePixelRatio, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (currentStroke.length > 0) {
    ctx.beginPath();
    ctx.moveTo(currentStroke[0].x, currentStroke[0].y);
    for (let i = 1; i < currentStroke.length; i++) ctx.lineTo(currentStroke[i].x, currentStroke[i].y);
    ctx.stroke();
  }
}

async function doGamePredict() {
  if (roundEnded) return;
  const all = currentStroke.length ? [...strokes, currentStroke] : strokes;
  if (all.length === 0) return;

  const raw = all.map(s => s.map(p => ({ x: p.x / devicePixelRatio, y: p.y / devicePixelRatio })));
  const inp = strokesToInput28(raw);
  if (!inp) return;

  try {
    const result = await runInference(inp);
    lastGameInput28 = inp;

    const targetName = gameMode === 'trick'
      ? roundTargets[roundIndex].foolCls.name
      : roundTargets[roundIndex].name;
    const thresh = gameMode === 'trick' ? TRICK_THRESH : CLASSIC_THRESH;

    if (result.topLabel === targetName && result.topProb >= thresh && !roundEnded) {
      endRound(true);
    } else {
      const lbl = formatClassLabel(result.topLabel);
      document.getElementById('game-status').textContent =
        `Model thinks: ${result.topEmoji || ''} ${lbl.primary} (${Math.round(result.topProb * 100)}%)`;
    }
  } catch (_) { /* silent */ }
}

function captureThumb() {
  const small = document.createElement('canvas');
  small.width = 70;
  small.height = 70;
  const sCtx = small.getContext('2d');
  sCtx.imageSmoothingEnabled = true;
  sCtx.drawImage(canvas, 0, 0, 70, 70);
  return small.toDataURL();
}

/* ---- Countdown ---- */
function updateCountdown(fraction) {
  const fill = document.getElementById('game-countdown-fill');
  fill.style.width = `${(fraction * 100).toFixed(1)}%`;
  fill.classList.toggle('urgent', fraction <= 0.3);
}

/* ---- Score board ---- */
function updateScoreBoard() {
  const board = document.getElementById('score-board');
  board.innerHTML = Array.from({ length: ROUNDS }, (_, i) => {
    const cls = i < scores.length ? (scores[i].won ? 'won' : 'lost') : '';
    return `<div class="score-dot ${cls}"></div>`;
  }).join('');
}

/* ---- End screen ---- */
function showEndScreen() {
  gameActive = false;
  document.getElementById('game-round-ui').style.display = 'none';
  document.getElementById('game-end-screen').style.display = 'flex';

  const totalWon = scores.filter(s => s.won).length;
  const wonTimes = scores.filter(s => s.won).map(s => s.timeTaken);
  const avgTime = wonTimes.length ? (wonTimes.reduce((a, b) => a + b, 0) / wonTimes.length).toFixed(1) : '--';

  document.getElementById('end-score').textContent = `${totalWon} / ${ROUNDS}`;
  document.getElementById('end-avg-time').textContent =
    wonTimes.length ? `Average time: ${avgTime}s` : 'No rounds won';

  const gallery = document.getElementById('end-gallery');
  gallery.innerHTML = scores.map(s => `
    <div class="drawing-thumb-wrap">
      <canvas width="70" height="70" style="background:#07070f;"></canvas>
      <span class="${s.won ? 'won-badge' : 'lost-badge'}">${s.won ? '✓' : '✗'} ${s.labelText}</span>
    </div>
  `).join('');

  const thumbCanvases = gallery.querySelectorAll('canvas');
  scores.forEach((s, i) => {
    const c = thumbCanvases[i];
    const img = new Image();
    img.onload = () => c.getContext('2d').drawImage(img, 0, 0, 70, 70);
    img.src = s.thumb;
  });

  updateScoreBoard();
}

function hideEndScreen() {
  document.getElementById('game-end-screen').style.display = 'none';
  document.getElementById('game-round-ui').style.display = 'flex';
}

function showGameStart() {
  document.getElementById('game-round-ui').style.display = 'none';
  document.getElementById('game-end-screen').style.display = 'none';
  document.getElementById('game-start-screen').style.display = 'flex';
}

function showRoundUI() {
  gameActive = true;
  document.getElementById('game-start-screen').style.display = 'none';
  document.getElementById('game-end-screen').style.display = 'none';
  document.getElementById('game-round-ui').style.display = 'flex';
  document.getElementById('game-timer-label').textContent = `${roundTotalSecs}s`;
}

function launchConfetti() {
  if (typeof confetti === 'function') {
    confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
  }
}
