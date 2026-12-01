# DoodleMind 🧠✏️

> **An explainable, multilingual sketch-recognition tool that shows why it guessed and admits when it is unsure**  
> PyTorch training on Google Colab, deployed in-browser with ONNX Runtime Web.

---

## What It Does

DoodleMind lets anyone draw in a browser canvas and instantly recognises sketches from **30 classes** using a CNN trained on 300,000 Google Quick, Draw! sketches — running entirely **in the browser** with no backend.

1. **You can see why it decided:** `🔍 Why?` occlusion sensitivity highlights the parts of your drawing that convinced the AI.
2. **It is honest:** admits uncertainty (`"I'm not sure. Maybe a cat or a dog?"`) on ambiguous sketches and scribbles, and challenges you to find blind spots in **Trick the AI** mode.
3. **It speaks your language:** translates labels and speaks answers aloud in **English**, **Tamil (தமிழ்)**, and **Hindi (हिन्दी)** for learners.
4. **Watch AI demo & Replay:** animates real human sketches stroke-by-stroke with plain-English narration and a stroke-by-stroke confidence timeline.

| Feature | Detail |
|---------|--------|
| Classes | 30 (cat, dog, fish, bird, … snowman) |
| Training samples | 300,000 (10,000 / class) |
| CNN test accuracy | **93.1%** top-1 · **97.5%** top-3 |
| Model format | ONNX (opset 17), ~1.1 MB |
| Inference engine | ONNX Runtime Web (WASM) |

---

## Repo Structure

```
doodlemind/
├── training/
│   ├── train.ipynb          # Full training notebook (runs on Colab T4 GPU)
│   └── requirements.txt     # Python dependencies
├── web/
│   ├── index.html           # Static web app (single page)
│   ├── css/style.css
│   ├── js/
│   │   ├── main.js          # App bootstrap + tab routing
│   │   ├── state.js         # Shared state store
│   │   ├── model.js         # ONNX Runtime Web inference
│   │   ├── preprocess.js    # Stroke → 28×28 tensor (matches training)
│   │   ├── draw.js          # Draw screen + live predictions
│   │   ├── brain.js         # Brain View (feature maps)
│   │   ├── game.js          # 6-round Quick Draw game
│   │   ├── dashboard.js     # Metrics dashboard
│   │   └── about.js         # About page + self-test
│   ├── model/
│   │   └── doodlemind.onnx  # Trained model (produced by notebook)
│   └── data/
│       ├── classes.json     # 30 classes with emojis
│       ├── metrics.json     # Training & test metrics
│       ├── tsne.json        # 2D t-SNE embeddings (1,500 samples)
│       └── samples.json     # 30 reference images for self-test
├── reports/figures/         # Training figures (PNG)
└── README.md
```

---

## Step 1 — Run the Training Notebook on Google Colab

1. Upload `training/train.ipynb` to [Google Colab](https://colab.research.google.com/).
2. Set the runtime: **Runtime → Change runtime type → T4 GPU**.
3. **Run All** (`Runtime → Run all`).
4. The notebook will:
   - Download 30 Quick, Draw! classes (≈ 2 GB, cached across runs)
   - Train the MLP baseline and DoodleCNN
   - Verify the CNN clearly beats the MLP (asserts > 3 pp gap)
   - Export `doodlemind.onnx` and generate all JSON data files
   - Zip everything into `doodlemind_artifacts.zip` and `figures.zip`
5. Trigger automatic downloads at the end (Colab `files.download`).

> **Training time:** ~6 minutes on a T4 GPU.

---

## Step 2 — Unzip the Artifacts

After downloading `doodlemind_artifacts.zip`, unzip it into the **`web/`** directory:

```
# From the repo root:
Expand-Archive doodlemind_artifacts.zip -DestinationPath web   # Windows PowerShell
# or
unzip doodlemind_artifacts.zip -d web                           # macOS / Linux
```

Verify these files exist:

```
web/model/doodlemind.onnx
web/data/classes.json
web/data/metrics.json
web/data/tsne.json
web/data/samples.json
```

Optionally unzip `figures.zip` into `reports/figures/`.

---

## Step 3 — Run Locally

ONNX Runtime Web loads the model via `fetch`, so it must be served over HTTP (not `file://`).

```bash
cd web
python -m http.server 8000
# then open http://localhost:8000
```

Or use any static file server (`npx serve`, `npx http-server`, VS Code Live Server, etc.).

---

## Step 4 — Deploy to GitHub Pages

The app is fully static — no build step needed.

1. Push the repo to GitHub (the `web/` folder must include the ONNX model and JSON files).
2. Go to **Settings → Pages → Source: Deploy from a branch**.
3. Set the branch to `main` and the folder to `/web`.
4. GitHub Pages will serve `https://<username>.github.io/<repo>/`.

> **Important:** GitHub has a 100 MB per-file limit. The ONNX model is ~1.1 MB, well within that limit. If you use Git LFS, follow the standard LFS setup before pushing.

---

## Screens

| Tab | Description |
|-----|-------------|
| **✏️ Draw** | Freehand canvas; predicts live with top-5 animated bars and confidence ring |
| **🔬 Brain View** | 28×28 model input, 16 feat1 channels (stroke detectors), 16 feat2 channels (part detectors), inferno colourmap |
| **🎮 Game** | 6 rounds · 20 s each · win at ≥60% confidence · confetti on win |
| **📊 Dashboard** | KPI tiles, CNN vs MLP bars, learning curves, per-class accuracy, 30×30 confusion matrix, t-SNE scatter |
| **ℹ️ About** | Project info, CNN architecture diagram, self-test button |

---

## Preprocessing (critical — matches training)

Strokes are re-rendered on a 256×256 offscreen canvas (black background, white strokes, `lineWidth 16`, round caps/joins). The bounding box is computed, the drawing is scaled uniformly so its longest side fits in 224 px (256 − 2×16), and centred. The result is downscaled to 28×28 with high-quality smoothing, one channel is read, and pixel values are divided by 255. This exactly matches the Quick, Draw! dataset format used during training.

---

## Dataset Credit

**Quick, Draw! Dataset** by Google, CC BY 4.0  
<https://quickdraw.withgoogle.com/data>

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Training | PyTorch, scikit-learn, ONNX |
| Inference | ONNX Runtime Web 1.20.1 (WASM) |
| UI framework | Vanilla ES Modules, Tailwind CDN |
| Charts | Chart.js 4.4 |
| Fonts | Space Grotesk + Inter (Google Fonts) |
| Animations | canvas-confetti |

