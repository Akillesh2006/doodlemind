"""Upload DoodleMind ONNX model + model card to a Hugging Face Model repo,
and optionally deploy web/ to a free Hugging Face Static Space.

Usage:
    pip install huggingface_hub
    huggingface-cli login
    python scripts/push_to_hf.py --username YOUR_HF_USERNAME
"""

import argparse
from pathlib import Path
from huggingface_hub import HfApi

ROOT = Path(__file__).resolve().parent.parent
MODEL_PATH = ROOT / "web" / "model" / "doodlemind.onnx"
MODEL_CARD_PATH = ROOT / "hf" / "MODEL_CARD.md"
WEB_DIR = ROOT / "web"

SPACE_README_TEMPLATE = """---
title: DoodleMind
emoji: 🧠
colorFrom: cyan
colorTo: purple
sdk: static
pinned: false
license: mit
---

# DoodleMind

An explainable, multilingual sketch-recognition web app running a 1.16 MB CNN entirely in the browser via ONNX Runtime Web.
"""


def main():
    parser = argparse.ArgumentParser(description="Push DoodleMind to Hugging Face Hub")
    parser.add_argument("--username", required=True, help="Your Hugging Face username")
    parser.add_argument("--model-repo", default="doodlemind-cnn", help="Model repository name")
    parser.add_argument("--space-repo", default="doodlemind", help="Static Space name")
    parser.add_argument("--skip-space", action="store_true", help="Only upload model repo")
    args = parser.parse_args()

    api = HfApi()
    model_repo_id = f"{args.username}/{args.model_repo}"
    space_repo_id = f"{args.username}/{args.space_repo}"

    print(f"1. Creating/updating Model Repo: {model_repo_id}")
    api.create_repo(repo_id=model_repo_id, repo_type="model", exist_ok=True)
    api.upload_file(
        path_or_fileobj=str(MODEL_PATH),
        path_in_repo="doodlemind.onnx",
        repo_id=model_repo_id,
        repo_type="model",
    )
    api.upload_file(
        path_or_fileobj=str(MODEL_CARD_PATH),
        path_in_repo="README.md",
        repo_id=model_repo_id,
        repo_type="model",
    )
    print(f"   Model published at: https://huggingface.co/{model_repo_id}")

    if not args.skip_space:
        print(f"2. Creating/updating Static Space: {space_repo_id}")
        api.create_repo(
            repo_id=space_repo_id,
            repo_type="space",
            space_sdk="static",
            exist_ok=True,
        )
        api.upload_folder(
            folder_path=str(WEB_DIR),
            repo_id=space_repo_id,
            repo_type="space",
            ignore_patterns=[".gitkeep"],
        )
        api.upload_file(
            path_or_fileobj=SPACE_README_TEMPLATE.encode("utf-8"),
            path_in_repo="README.md",
            repo_id=space_repo_id,
            repo_type="space",
        )
        print(f"   Static Space published at: https://huggingface.co/spaces/{space_repo_id}")


if __name__ == "__main__":
    main()
