/**
 * preprocess.js — Convert canvas strokes to a 28×28 model input.
 *
 * CRITICAL PREPROCESSING SPEC (must match training dataset):
 * - Render on offscreen 256×256 canvas: BLACK background, WHITE strokes
 * - Round line caps and joins, lineWidth 16
 * - Compute bounding box of ALL stroke points
 * - Scale uniformly so longest side fits 256 − (2×16) = 224px
 * - Centre the scaled drawing
 * - Downscale to 28×28 with high-quality smoothing (imageSmoothingQuality: high)
 * - Read ONE channel (R == G == B for greyscale), divide by 255
 * - Return Float32Array of length 784, shape [1,1,28,28]
 */

/** Build a 28×28 Float32Array plus its 256×256 normalization transform metadata.
 *  Returns { input, scale, offsetX, offsetY } or null if strokes is empty. */
export function strokesToInput28WithMeta(strokes) {
  if (!strokes || strokes.length === 0) return null;
  if (strokes.every(s => s.length === 0)) return null;

  /* ---- 1. Render strokes onto a 256×256 offscreen canvas ---- */
  const OFF = 256;
  const MARGIN = 16;
  const STROKE_W = 16;

  const offscreen = document.createElement('canvas');
  offscreen.width = OFF;
  offscreen.height = OFF;
  const ctx = offscreen.getContext('2d');

  // Black background (matches dataset: white strokes on black)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, OFF, OFF);

  // Gather all points to compute bounding box
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of strokes) {
    for (const pt of stroke) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  // Handle degenerate case (single point / tiny line)
  if (maxX - minX < 1) { minX -= 1; maxX += 1; }
  if (maxY - minY < 1) { minY -= 1; maxY += 1; }

  const drawW = maxX - minX;
  const drawH = maxY - minY;

  // Scale so the longest side fits into (256 - 2*MARGIN) pixels
  const fitSize = OFF - 2 * MARGIN;
  const scale = fitSize / Math.max(drawW, drawH);

  // Centre offset so the scaled drawing sits in the middle of 256×256
  const scaledW = drawW * scale;
  const scaledH = drawH * scale;
  const offsetX = MARGIN + (fitSize - scaledW) / 2 - minX * scale;
  const offsetY = MARGIN + (fitSize - scaledH) / 2 - minY * scale;

  // Draw white strokes
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth   = STROKE_W;
  ctx.lineCap     = 'round';
  ctx.lineJoin    = 'round';

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x * scale + offsetX, stroke[0].y * scale + offsetY);
    for (let i = 1; i < stroke.length; i++) {
      ctx.lineTo(stroke[i].x * scale + offsetX, stroke[i].y * scale + offsetY);
    }
    if (stroke.length === 1) {
      // Single point: draw a small circle
      ctx.arc(
        stroke[0].x * scale + offsetX,
        stroke[0].y * scale + offsetY,
        STROKE_W / 2, 0, Math.PI * 2
      );
    }
    ctx.stroke();
  }

  /* ---- 2. Downscale to 28×28 with high-quality smoothing ---- */
  const small = document.createElement('canvas');
  small.width = 28;
  small.height = 28;
  const sCtx  = small.getContext('2d');
  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  sCtx.drawImage(offscreen, 0, 0, 28, 28);

  /* ---- 3. Extract one channel and normalise to [0,1] ---- */
  const imgData = sCtx.getImageData(0, 0, 28, 28);
  const input   = new Float32Array(784);
  for (let i = 0; i < 784; i++) {
    input[i] = imgData.data[i * 4] / 255.0;  // R channel (== G == B for greyscale)
  }

  return { input, scale, offsetX, offsetY };
}

/** Build a 28×28 Float32Array from the current strokes array.
 *  Returns null if strokes is empty. */
export function strokesToInput28(strokes) {
  const meta = strokesToInput28WithMeta(strokes);
  return meta ? meta.input : null;
}

/** Convert a [0,1] Float32Array of 784 values to a Uint8ClampedArray ImageData
 *  suitable for rendering on a canvas (RGBA, greyscale). */
export function input28ToImageData(input28) {
  const rgba = new Uint8ClampedArray(28 * 28 * 4);
  for (let i = 0; i < 784; i++) {
    const v = Math.round(input28[i] * 255);
    rgba[i * 4]     = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  return new ImageData(rgba, 28, 28);
}

