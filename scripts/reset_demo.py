"""Demo reset / seed: resets the mock APIs (clock, chaos, CMMS/inventory/PR state),
clears app workflows/approvals/trace, and optionally loads a replay scenario.

  python scripts/reset_demo.py            # full reset to default 'now' (Sat 14 Nov 2026 08:00 IST)
  python scripts/reset_demo.py A          # reset, then load scenario A (P2-VMC-02 servo overheat replay)
"""
from __future__ import annotations

import sys

import httpx

BACKEND = "http://localhost:8100"
H = {"X-Demo-Role": "Product Owner", "X-Demo-User": "reset-script"}


def main() -> None:
    r = httpx.post(f"{BACKEND}/api/demo/reset", headers=H, timeout=60)
    r.raise_for_status()
    print("reset:", r.json())
    if len(sys.argv) > 1:
        r = httpx.post(f"{BACKEND}/api/demo/scenario/{sys.argv[1]}", headers=H, timeout=60)
        r.raise_for_status()
        sc = r.json()
        print(f"scenario {sc['scenario']}: {sc['title']} -> open machine {sc['machine_id']} at sim {sc['sim_clock']}")


if __name__ == "__main__":
    main()
