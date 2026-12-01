/**
 * i18n.js — Multilingual display (EN / தமிழ் / हिन्दी), Speech Synthesis,
 * QR Code modal, and WebAudio game win chime.
 */

import { state } from './state.js';

const STORAGE_KEY = 'doodlemind_lang';
const LANG_VOICE_MAP = { en: 'en-IN', ta: 'ta-IN', hi: 'hi-IN' };
const LANG_NAMES = { en: 'English', ta: 'Tamil', hi: 'Hindi' };

let labelsData = { ta: {}, hi: {} };
let currentLang = 'en';
let voiceEnabled = false;
let userHasInteracted = false;

// Speech tracking: speak "<label>?" when same top-1 holds for 2 consecutive predictions >= 0.6
let lastSpokenTop = null;
let consecutiveCount = 0;
let spokenThisDrawing = new Set();

export function getLang() {
  return currentLang;
}

/** Return display label object { primary, secondary } for a class name. */
export function formatClassLabel(name) {
  if (currentLang === 'en') {
    return { primary: name, secondary: '' };
  }
  const translated = labelsData[currentLang]?.[name];
  if (!translated) {
    return { primary: name, secondary: '' };
  }
  return { primary: translated, secondary: name };
}

/** Return translated string (or English fallback) for speech/sentences. */
export function getTranslatedWord(name) {
  if (currentLang === 'en') return name;
  return labelsData[currentLang]?.[name] || name;
}

export async function initI18n() {
  // Load labels.json gracefully
  try {
    const r = await fetch('./data/labels.json');
    if (r.ok) labelsData = await r.json();
  } catch (err) {
    console.warn('[DoodleMind] Could not load labels.json:', err);
  }

  // Restore saved language
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && ['en', 'ta', 'hi'].includes(saved)) currentLang = saved;
  } catch (_) { /* ignore storage errors */ }

  // Mark user gesture for speechSynthesis autoplay rules
  const markGesture = () => { userHasInteracted = true; };
  window.addEventListener('pointerdown', markGesture, { once: true });
  window.addEventListener('keydown', markGesture, { once: true });

  // Wire language buttons
  const langBtns = document.querySelectorAll('.lang-btn');
  langBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === currentLang);
    btn.addEventListener('click', () => {
      userHasInteracted = true;
      currentLang = btn.dataset.lang;
      langBtns.forEach(b => b.classList.toggle('active', b.dataset.lang === currentLang));
      try { localStorage.setItem(STORAGE_KEY, currentLang); } catch (_) { /* ignore */ }
      spokenThisDrawing.clear();
      updateVoiceNotice();
      state.emit('langChange', currentLang);
    });
  });

  // Wire voice toggle (feature-detect speechSynthesis)
  const voiceBtn = document.getElementById('btn-voice');
  if (!('speechSynthesis' in window)) {
    if (voiceBtn) voiceBtn.style.display = 'none';
  } else if (voiceBtn) {
    // Voices may load asynchronously
    window.speechSynthesis.addEventListener?.('voiceschanged', updateVoiceNotice);
    voiceBtn.addEventListener('click', () => {
      userHasInteracted = true;
      voiceEnabled = !voiceEnabled;
      voiceBtn.classList.toggle('active', voiceEnabled);
      voiceBtn.setAttribute('aria-pressed', String(voiceEnabled));
      voiceBtn.textContent = voiceEnabled ? '🔊' : '🔇';
      if (!voiceEnabled) {
        cancelSpeech();
      }
      updateVoiceNotice();
    });
  }

  // Subscribe to predictions for speech
  state.on('prediction', result => {
    if (!result) {
      resetSpeechTracking();
      cancelSpeech();
      return;
    }
    handlePredictionSpeech(result);
  });

  // Wire QR modal
  initQRModal();
}

export function resetSpeechTracking() {
  lastSpokenTop = null;
  consecutiveCount = 0;
  spokenThisDrawing.clear();
}

export function cancelSpeech() {
  if ('speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch (_) { /* ignore */ }
  }
}

function findBestVoice(langCode) {
  if (!('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;
  const prefix = langCode.split('-')[0].toLowerCase();
  return (
    voices.find(v => v.lang.toLowerCase() === langCode.toLowerCase()) ||
    voices.find(v => v.lang.toLowerCase().startsWith(prefix)) ||
    null
  );
}

function updateVoiceNotice() {
  const notice = document.getElementById('voice-notice');
  if (!notice) return;
  if (!voiceEnabled || currentLang === 'en' || !('speechSynthesis' in window)) {
    notice.style.display = 'none';
    notice.textContent = '';
    return;
  }
  const voices = window.speechSynthesis.getVoices();
  // Only warn if voices list is populated and none match the chosen language
  if (voices.length > 0 && !findBestVoice(LANG_VOICE_MAP[currentLang])) {
    notice.textContent = `No ${LANG_NAMES[currentLang]} voice installed on this device — speaking English instead.`;
    notice.style.display = 'block';
  } else {
    notice.style.display = 'none';
    notice.textContent = '';
  }
}

function handlePredictionSpeech(result) {
  if (!voiceEnabled || !userHasInteracted || !('speechSynthesis' in window)) return;

  if (result.topProb < 0.6) {
    lastSpokenTop = null;
    consecutiveCount = 0;
    return;
  }

  if (result.topLabel === lastSpokenTop) {
    consecutiveCount++;
  } else {
    lastSpokenTop = result.topLabel;
    consecutiveCount = 1;
  }

  if (consecutiveCount >= 2 && !spokenThisDrawing.has(result.topLabel)) {
    spokenThisDrawing.add(result.topLabel);
    speakLabel(result.topLabel);
  }
}

function speakLabel(englishLabel) {
  const targetLang = LANG_VOICE_MAP[currentLang] || 'en-IN';
  const voice = findBestVoice(targetLang);

  let textToSpeak = `${englishLabel}?`;
  let langAttr = 'en-IN';

  if (currentLang !== 'en' && voice) {
    textToSpeak = `${getTranslatedWord(englishLabel)}?`;
    langAttr = voice.lang;
  } else if (currentLang === 'en' && voice) {
    langAttr = voice.lang;
  }

  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(textToSpeak);
    utter.lang = langAttr;
    if (voice) utter.voice = voice;
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
  } catch (err) {
    console.warn('[DoodleMind] Speech error:', err);
  }
}

/** Play a pleasant two-note chime on game win using WebAudio (no audio files). */
export function playWinChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [523.25, 659.25, 783.99]; // C5 -> E5 -> G5
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.08);
      gain.gain.setValueAtTime(0.001, now + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.26);
    });
  } catch (_) { /* ignore audio errors */ }
}

/** QR Code modal for "Open on phone" */
function initQRModal() {
  const btnOpen = document.getElementById('btn-qr');
  const modal = document.getElementById('qr-modal');
  const btnClose = document.getElementById('btn-qr-close');
  const qrBox = document.getElementById('qr-code-box');
  const qrUrl = document.getElementById('qr-url');

  if (!btnOpen || !modal) return;

  btnOpen.addEventListener('click', () => {
    const url = window.location.href;
    if (qrUrl) qrUrl.textContent = url;
    if (qrBox) {
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        qrBox.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2 });
        const svg = qrBox.querySelector('svg');
        if (svg) {
          svg.style.borderRadius = '10px';
          svg.style.background = '#ffffff';
          svg.style.padding = '8px';
        }
      } else {
        qrBox.textContent = 'QR library unavailable offline.';
      }
    }
    modal.classList.add('visible');
  });

  btnClose?.addEventListener('click', () => modal.classList.remove('visible'));
  modal.addEventListener('click', e => {
    if (e.target === modal) modal.classList.remove('visible');
  });
}
