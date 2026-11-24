"""Pre-demo health check: mock API, backend, every integration, document index, eval file.
Run: python scripts/health_check.py   (exit code 1 if anything critical is down)"""
from __future__ import annotations

import sys

import httpx

BACKEND = "http://localhost:8100"
# Views are role-guarded; the check reads them as the Product Owner (demo identity headers, not real auth).
HEADERS = {"X-Demo-Role": "Product Owner", "X-Demo-User": "health-check"}


def main() -> int:
    ok = True
    try:
        h = httpx.get(f"{BACKEND}/api/integrations/health", headers=HEADERS, timeout=30).json()
    except httpx.HTTPError as e:
        print(f"BACKEND DOWN at {BACKEND}: {e}")
        return 1
    print(f"Mock API {h['mock_api_base_url']}: {h['mock_api'].get('status')}  sim clock {h['mock_api'].get('sim_clock')}  auth configured: {h['auth_configured']}")
    for s in h["services"]:
        flag = "OK " if s["status"] in ("UP", "EMPTY", "QUEUED") else "!! "
        if flag == "!! " and s["name"] not in ("Historian (Plant 2 via cloud)",):
            ok = False
        print(f"  {flag}{s['name']:<28} {s['status']:<8} {s.get('latency_ms') or '':>8} {s.get('error') or s.get('detail') or ''}")
    st = httpx.get(f"{BACKEND}/api/demo/state", headers=HEADERS, timeout=10).json()
    if st.get("active_conditions"):
        print("  !! ACTIVE CHAOS:", ", ".join(st["active_conditions"]))
    r = httpx.get(f"{BACKEND}/api/observability/summary", headers=HEADERS, timeout=30)
    if r.status_code != 200:
        print(f"  !! Observability summary: HTTP {r.status_code} {r.text[:200]}")
        print("RESULT: NOT READY")
        return 1
    obs = r.json()
    ev = obs["ml"]["evaluation"]
    print("  ML eval:", f"{ev['detected_24h_early']}/{ev['failures']} >=24h early ({ev['early_24h_rate']:.0%}) target 70%" if ev else "missing - run scripts/eval_ml_baseline.py")
    print("  RAG adapter:", obs["rag"]["adapter"], "| R3 eval:", obs["rag"].get("r3_evaluation") or "n/a")
    print("RESULT:", "READY" if ok else "NOT READY")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
