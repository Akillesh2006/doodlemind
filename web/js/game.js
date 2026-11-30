/**
 * game.js — Screen 3: 6-round "Draw & Guess" game.
 *
 * Rules:
 * - 6 rounds, no repeated classes
 * - Each round: "Draw a <class> in 20 seconds" with a countdown bar
 * - Win when that class is top-1 with prob >= 0.6
 * - On win: confetti, time taken, "Got it!" message
 * - End screen: score/6, avg time, thumbnail gallery of player drawings, Play Again
 */

import { state }             from './state.js';
import { runInference }      from './model.js';
import { strokesToInput28 }  from './preprocess.js';

const ROUNDS      = 6;
const ROUND_SECS  = 20;
const WIN_THRESH  = 0.6;
const THROTTLE_MS = 150;

let gameActive   = false;
let roundIndex   = 0;
let roundClasses = [];
let scores       = [];        // {won, timeTaken, thumb, target}
let timer        = null;
let secsLeft     = ROUND_SECS;
let roundStart   = 0;
let drawing      = false;
let currentStroke = [];
let strokes      = [];
let lastPredictTime = 0;
let roundWon     = false;

let canvas, ctx;

export function initGame() {
  canvas = document.getElementById('game-canvas');
  ctx    = canvas.getContext('2d');

  resizeGameCanvas();
  window.addEventListener('resize', resizeGameCanvas);

  canvas.addEventListener('pointerdown', gdDown);
  canvas.addEventListener('pointermove', gdMove);
  canvas.addEventListener('pointerup',   gdUp);
  canvas.addEventListener('pointercancel', gdUp);

  document.getElementById('btn-play-again').addEventListener('click', startGame);
  document.getElementById('btn-start-game').addEventListener('click', startGame);

  renderGameCanvas();
  showGameStart();
}

function resizeGameCanvas() {
  const rect = canvas.getBoundingClientRect();
  canvas.width  = rect.width  * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  renderGameCanvas();
}

/* ----  Game flow ---- */
function startGame() {
  // Pick 6 random non-repeating classes
  const shuffled = [...state.classes].sort(() => Math.random() - 0.5);
  roundClasses = shuffled.slice(0, ROUNDS).map(c => c);
  scores       = [];
  roundIndex   = 0;
  startRound();
}

function startRound() {
  roundWon      = false;
  strokes       = [];
  currentStroke = [];
  secsLeft      = ROUND_SECS;
  roundStart    = Date.now();

  hideEndScreen();
  showRoundUI();
  updateScoreBoard();

  const target = roundClasses[roundIndex];
  document.getElementById('game-prompt').innerHTML =
    `Draw a <span class="target-class">${target.emoji} ${target.name}</span>`;
  document.getElementById('game-status').textContent = '';
  renderGameCanvas();
  updateCountdown(1.0);

  clearInterval(timer);
  timer = setInterval(onTick, 1000);
}

function onTick() {
  secsLeft--;
  updateCountdown(secsLeft / ROUND_SECS);
  document.getElementById('game-timer-label').textContent = `${secsLeft}s`;

  if (secsLeft <= 0) endRound(false);
}

function endRound(won) {
  if (!gameActive && roundIndex === 0 && !roundWon) {
    // Not started yet
    return;
  }
  clearInterval(timer);
  roundWon = true;  // prevent double-fire

  const timeTaken = won ? ((Date.now() - roundStart) / 1000).toFixed(1) : ROUND_SECS;
  const thumb     = captureThumb();

  scores.push({ won, timeTaken: parseFloat(timeTaken), thumb, target: roundClasses[roundIndex] });

  if (won) {
    const target = roundClasses[roundIndex];
    document.getElementById('game-status').textContent =
      `Got it! It's a ${target.emoji} ${target.name}! (${timeTaken}s)`;
    launchConfetti();
    updateScoreBoard();
    setTimeout(() => nextRound(), 1800);
  } else {
    const target = roundClasses[roundIndex];
    document.getElementById('game-status').textContent =
      `Time's up! It was: ${target.emoji} ${target.name}`;
    updateScoreBoard();
    setTimeout(() => nextRound(), 1800);
  }
}

function nextRound() {
  roundIndex++;
  if (roundIndex >= ROUNDS) {
    showEndScreen();
  } else {
    startRound();
  }
}

/* ----  Drawing ---- */
function gdDown(e) {
  if (roundWon) return;
  e.preventDefault();
  drawing = true;
  canvas.setPointerCapture(e.pointerId);
  currentStroke = [getPos(e)];
  renderGameCanvas();
}

function gdMove(e) {
  if (!drawing || roundWon) return;
  e.preventDefault();
  currentStroke.push(getPos(e));
  renderGameCanvas();

  const now = Date.now();
  if (now - lastPredictTime >= THROTTLE_MS) {
    lastPredictTime = now;
    doGamePredict();
  }
}

function gdUp(e) {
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
    y: (e.clientY - rect.top)  * devicePixelRatio,
  };
}

function renderGameCanvas() {
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#07070f';
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth   = 3 * devicePixelRatio;
  ctx.lineCap     = 'round';
  ctx.lineJoin    = 'round';

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (let i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x, stroke[i].y);
    if (stroke.length === 1) ctx.arc(stroke[0].x, stroke[0].y, 3*devicePixelRatio, 0, Math.PI*2);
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
  if (roundWon) return;
  const all = currentStroke.length ? [...strokes, currentStroke] : strokes;
  if (all.length === 0) return;

  const raw = all.map(s => s.map(p => ({ x: p.x / devicePixelRatio, y: p.y / devicePixelRatio })));
  const inp = strokesToInput28(raw);
  if (!inp) return;

  try {
    const result = await runInference(inp);
    const target = roundClasses[roundIndex];
    if (result.topLabel === target.name && result.topProb >= WIN_THRESH && !roundWon) {
      roundWon = true;
      endRound(true);
    } else {
      document.getElementById('game-status').textContent =
        `Model thinks: ${result.topEmoji || ''} ${result.topLabel} (${Math.round(result.topProb*100)}%)`;
    }
  } catch (err) { /* silent */ }
}

function captureThumb() {
  // Return current game canvas as a small data URL
  const small = document.createElement('canvas');
  small.width  = 70;
  small.height = 70;
  const sCtx = small.getContext('2d');
  sCtx.imageSmoothingEnabled = true;
  sCtx.drawImage(canvas, 0, 0, 70, 70);
  return small.toDataURL();
}

/* ----  Countdown ---- */
function updateCountdown(fraction) {
  const fill = document.getElementById('game-countdown-fill');
  fill.style.width = `${(fraction * 100).toFixed(1)}%`;
  if (fraction <= 0.3) {
    fill.classList.add('urgent');
  } else {
    fill.classList.remove('urgent');
  }
}

/* ----  Score board ---- */
function updateScoreBoard() {
  const board = document.getElementById('score-board');
  board.innerHTML = Array.from({ length: ROUNDS }, (_, i) => {
    const cls = i < scores.length ? (scores[i].won ? 'won' : 'lost') : '';
    return `<div class="score-dot ${cls}"></div>`;
  }).join('');
}

/* ----  End screen ---- */
function showEndScreen() {
  document.getElementById('game-round-ui').style.display = 'none';
  document.getElementById('game-end-screen').style.display = 'flex';

  const totalWon = scores.filter(s => s.won).length;
  const wonTimes = scores.filter(s => s.won).map(s => s.timeTaken);
  const avgTime  = wonTimes.length ? (wonTimes.reduce((a,b)=>a+b,0)/wonTimes.length).toFixed(1) : '--';

  document.getElementById('end-score').textContent = `${totalWon} / ${ROUNDS}`;
  document.getElementById('end-avg-time').textContent =
    wonTimes.length ? `Average time: ${avgTime}s` : 'No rounds won';

  const gallery = document.getElementById('end-gallery');
  gallery.innerHTML = scores.map(s => `
    <div class="drawing-thumb-wrap">
      <canvas width="70" height="70" style="background:#07070f;"></canvas>
      <span class="${s.won ? 'won-badge' : 'lost-badge'}">${s.won ? '✓' : '✗'} ${s.target.emoji} ${s.target.name}</span>
    </div>
  `).join('');

  // Draw thumbnails onto canvases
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
  document.getElementById('game-round-ui').style.display   = 'flex';
}

function showGameStart() {
  document.getElementById('game-round-ui').style.display   = 'none';
  document.getElementById('game-end-screen').style.display = 'none';
  document.getElementById('game-start-screen').style.display = 'flex';
}

function showRoundUI() {
  gameActive = true;
  document.getElementById('game-start-screen').style.display = 'none';
  document.getElementById('game-end-screen').style.display   = 'none';
  document.getElementById('game-round-ui').style.display     = 'flex';
  document.getElementById('game-timer-label').textContent    = `${ROUND_SECS}s`;
}

/* ----  Confetti ---- */
function launchConfetti() {
  if (typeof confetti === 'function') {
    confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
  }
}
