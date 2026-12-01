/**
 * model.js — ONNX Runtime Web model loader and inference engine.
 *
 * Uses ONNX Runtime Web (WASM backend).
 * CDN version is pinned to 1.20.1 and wasmPaths is set to the same version's dist folder.
 *
 * Input:  "input"  Float32 [1,1,28,28]   values in [0,1], white strokes on black
 * Output: "logits" Float32 [1,30]
 *         "feat1"  Float32 [1,32,28,28]
 *         "feat2"  Float32 [1,64,14,14]
 */

import { state } from './state.js';

// ORT is loaded as a global by the CDN script tag in index.html
const ORT_VERSION = '1.20.1';

let session = null;

/** Load the ONNX model once. Returns true on success. */
export async function loadModel(onStatus) {
  try {
    // Point ORT to the same CDN version for the WASM binaries
    ort.env.wasm.wasmPaths =
      `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

    onStatus('Loading ONNX model…');
    session = await ort.InferenceSession.create('./model/doodlemind.onnx', {
      executionProviders: ['wasm'],
    });
    onStatus('Model loaded ✓');
    return true;
  } catch (err) {
    console.error('[DoodleMind] Model load error:', err);
    onStatus(`Error loading model: ${err.message}`);
    return false;
  }
}

/** Compute numerically stable softmax probabilities from raw logits. */
function softmax(logits) {
  const maxLogit = Math.max(...logits);
  const exps = logits.map(v => Math.exp(v - maxLogit));
  const sumExp = exps.reduce((a, b) => a + b, 0);
  return exps.map(v => v / sumExp);
}

/** Run inference on a 28×28 Float32Array (784 values, [0,1]).
 *  Returns { topLabel, topEmoji, topProb, top5, feat1, feat2, logits }.
 *  Note: `logits` holds softmax probabilities.
 */
export async function runInference(input28) {
  if (!session) throw new Error('Model not loaded');

  const tensor = new ort.Tensor('float32', input28, [1, 1, 28, 28]);
  const feeds = { input: tensor };
  const results = await session.run(feeds);

  const rawLogits = Array.from(results.logits.data);
  const feat1  = results.feat1.data;   // Float32Array [32*28*28]
  const feat2  = results.feat2.data;   // Float32Array [64*14*14]

  const probs = softmax(rawLogits);

  // Top-5 sorted
  const indexed = probs.map((p, i) => ({ i, p }));
  indexed.sort((a, b) => b.p - a.p);
  const top5 = indexed.slice(0, 5).map(({ i, p }) => ({
    label: state.classes[i].name,
    emoji: state.classes[i].emoji,
    prob:  p,
  }));

  return {
    topLabel: top5[0].label,
    topEmoji: top5[0].emoji,
    topProb:  top5[0].prob,
    top5,
    feat1,
    feat2,
    logits: probs,
    input28,
  };
}

/** Run the session and return ONLY the softmax probabilities array (length 30). */
export async function runProbs(input28) {
  if (!session) throw new Error('Model not loaded');

  const tensor = new ort.Tensor('float32', input28, [1, 1, 28, 28]);
  const results = await session.run({ input: tensor });
  return softmax(Array.from(results.logits.data));
}

/**
 * Measure median inference latency over 50 warm-up + timed runs.
 * Writes result to state.inferenceMs and emits 'inferenceMs'.
 */
export async function benchmarkInference() {
  if (!session) return;

  // Create a dummy 28x28 input
  const dummy = new Float32Array(784).fill(0.5);

  // 5 warm-up runs
  for (let i = 0; i < 5; i++) await runInference(dummy);

  // 50 timed runs
  const times = [];
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    await runInference(dummy);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  state.inferenceMs = +median.toFixed(2);
  state.emit('inferenceMs', state.inferenceMs);
}

