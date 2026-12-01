---
license: mit
datasets:
  - google/quickdraw
language:
  - en
  - ta
  - hi
tags:
  - image-classification
  - sketch-recognition
  - onnx
  - pytorch
  - cnn
  - computer-vision
metrics:
  - accuracy
model-index:
  - name: DoodleMind CNN
    results:
      - task:
          type: image-classification
        dataset:
          name: Quick, Draw! (30 classes, 300k samples)
          type: quickdraw
        metrics:
          - name: Test Top-1 Accuracy
            type: accuracy
            value: 0.931367
          - name: Test Top-3 Accuracy
            type: accuracy
            value: 0.974633
---

# DoodleMind CNN (`doodlemind.onnx`)

A lightweight, 3-block Convolutional Neural Network trained on **300,000** hand-drawn sketches across **30 classes** from Google's [Quick, Draw!](https://quickdraw.withgoogle.com/data) dataset (`10,000` samples per class, `80/10/10` stratified split).

Exported as a single self-contained **1.16 MB** ONNX model (`opset 17`) that runs entirely in the browser via ONNX Runtime Web (WASM) — powering **DoodleMind**, an explainable, multilingual sketch-recognition app.

## Key Results (from `metrics.json`)

| Model | Parameters | Test Top-1 Acc | Test Top-3 Acc | Train Time (T4) |
|---|---:|---:|---:|---:|
| MLP Baseline | 540,958 | 82.61% | 94.33% | 71.1 s |
| **DoodleCNN (this model)** | **290,942** | **93.14%** | **97.46%** | **371.8 s** |

- **+10.52 percentage points** higher Top-1 accuracy than the MLP baseline while using **46.2% fewer parameters**.
- **Top classes:** `bicycle` (98.3%), `house` (97.6%), `umbrella` (97.2%).
- **Most confused pairs:** `cat` ↔ `dog`, `moon` ↔ `banana`.

## Model Inputs & Outputs

- **Input:** `"input"` — `float32[1, 1, 28, 28]` scaled to `[0, 1]` (white strokes on black background).
- **Outputs:**
  - `"logits"` — `float32[1, 30]` (raw class logits)
  - `"feat1"` — `float32[1, 32, 28, 28]` (Layer 1 activations)
  - `"feat2"` — `float32[1, 64, 14, 14]` (Layer 2 activations)

## Quick Usage (Python + ONNX Runtime)

```python
import numpy as np
import onnxruntime as ort

session = ort.InferenceSession("doodlemind.onnx", providers=["CPUExecutionProvider"])
x = np.zeros((1, 1, 28, 28), dtype=np.float32)  # your 28x28 sketch in [0, 1]
logits, feat1, feat2 = session.run(["logits", "feat1", "feat2"], {"input": x})
pred_idx = int(np.argmax(logits, axis=1)[0])
```

## Architecture

1. **Block 1:** `Conv(1→32, 3×3, p=1) → BN → ReLU → Conv(32→32, 3×3, p=1) → BN → ReLU` (`feat1: 32×28×28`) `→ MaxPool(2)`
2. **Block 2:** `Conv(32→64, 3×3, p=1) → BN → ReLU → Conv(64→64, 3×3, p=1) → BN → ReLU` (`feat2: 64×14×14`) `→ MaxPool(2)`
3. **Block 3:** `Conv(64→128, 3×3, p=1) → BN → ReLU → MaxPool(2)` (`128×3×3`)
4. **Head:** `Flatten(1152) → Linear(1152→128) → ReLU → Dropout(0.4) → Linear(128→30)`

## Dataset Credit

**Quick, Draw! Dataset** by Google, licensed under **CC BY 4.0**.
