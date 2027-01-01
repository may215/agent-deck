#!/usr/bin/env python3
"""Safe, non-sensitive, offline benchmark task for the Software Factory.

What it does:
  1. Runs a deterministic SHA-256 chain over fixed synthetic inputs.
  2. If PyTorch + CUDA are available, runs a tiny fixed-seed integer-valued
     float32 matmul and reports timing + an exact integer checksum.
  3. Prints one JSON receipt (synthetic data only, no network, no secrets).

No account, network, dataset, personal data, or provider-specific code.
"""

import argparse
import hashlib
import json
import platform
import sys
import time

EXPERIMENT_ID = "safe-bench-v1"
SEED = b"agent-deck-safe-bench-v1"
GPU_DIM = 512
GPU_SEED = 12345


def hash_chain(iterations: int) -> str:
    digest = hashlib.sha256(SEED).digest()
    for i in range(iterations):
        digest = hashlib.sha256(digest + i.to_bytes(8, "big")).digest()
    return digest.hex()


def run_gpu_probe() -> dict:
    try:
        import torch
    except Exception:
        return {"available": False, "reason": "torch_unavailable"}
    try:
        if not torch.cuda.is_available():
            return {"available": False, "reason": "cuda_unavailable"}
        torch.manual_seed(GPU_SEED)
        a = torch.randint(0, 4, (GPU_DIM, GPU_DIM), device="cuda", dtype=torch.float32)
        b = torch.randint(0, 4, (GPU_DIM, GPU_DIM), device="cuda", dtype=torch.float32)
        torch.cuda.synchronize()
        started = time.perf_counter()
        c = a @ b
        torch.cuda.synchronize()
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        # Values are small integers (<= 512*9) exactly representable in float32.
        idx = torch.arange(1, GPU_DIM + 1, device="cuda", dtype=torch.int64)
        c64 = c.to(torch.int64)
        checksum = int((c64 * idx[:, None] * idx[None, :]).sum().item())
        return {
            "available": True,
            "device": torch.cuda.get_device_name(0),
            "dim": GPU_DIM,
            "checksum": checksum,
            "elapsed_ms": round(elapsed_ms, 3),
        }
    except Exception as exc:  # keep the receipt safe and short
        return {"available": False, "reason": type(exc).__name__}


def main() -> int:
    parser = argparse.ArgumentParser(description="Agent Deck safe offline benchmark")
    parser.add_argument("--iterations", type=int, default=2000)
    parser.add_argument("--no-gpu", action="store_true")
    args = parser.parse_args()
    if args.iterations < 0 or args.iterations > 10_000_000:
        parser.error("iterations must be between 0 and 10000000")

    started = time.perf_counter()
    final_hash = hash_chain(args.iterations)
    cpu_elapsed_ms = (time.perf_counter() - started) * 1000.0

    gpu = {"available": False, "reason": "disabled_by_flag"} if args.no_gpu else run_gpu_probe()

    receipt = {
        "experiment": EXPERIMENT_ID,
        "task": "sha256-chain",
        "iterations": args.iterations,
        "final_hash": final_hash,
        "cpu_elapsed_ms": round(cpu_elapsed_ms, 3),
        "gpu": gpu,
        "runtime": "python",
        "python": platform.python_version(),
        "platform": sys.platform,
        "machine": platform.machine(),
        "network_used": False,
        "contains_sensitive_data": False,
    }
    print(json.dumps(receipt, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
