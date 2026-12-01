/**
 * state.js — Shared application state
 * Single source of truth for model outputs and drawing strokes.
 */

export const state = {
  /** Array of stroke arrays; each stroke is [{x,y,t}, ...] in canvas pixels */
  strokes: [],

  /** Per-committed-stroke prediction history for confidence timeline */
  history: [],

  /** Last model output (updated after every inference) */
  lastResult: null,
  /*
    lastResult shape:
    {
      topLabel:  string,
      topEmoji:  string,
      topProb:   number,          // 0-1
      top5:      [{label, emoji, prob}, ...],
      feat1:     Float32Array,    // [32 * 28 * 28]
      feat2:     Float32Array,    // [64 * 14 * 14]
      input28:   Float32Array,    // [784] the 28x28 model input
    }
  */

  /** Loaded data */
  classes: [],     // [{name, emoji}, ...]
  metrics: null,   // full metrics.json object
  tsne:    [],     // [{x,y,label,thumb}, ...]
  samples: [],     // [{label, pixels:[784]}, ...]

  /** Live browser inference latency (ms, median of 50 runs) */
  inferenceMs: null,

  /** Whether the canvas is empty */
  isEmpty: true,

  /** Listeners for state changes */
  _listeners: {},

  on(event, fn) {
    if (!this._listeners[event]) this._listeners[event] = [];
    this._listeners[event].push(fn);
  },

  emit(event, data) {
    (this._listeners[event] || []).forEach(fn => fn(data));
  },
};

