"""Back-test the STUB baseline ML scorer against the 35 labelled failures.

Honest evaluation - the result is written to backend/eval/ml_baseline_eval.json and
shown on the Observability page whatever it is. Target (brief): >=70% of labelled
failures flagged at least 24 h early.

Reads the instructor sensor files directly (offline evaluation). The hourly scan is
vectorised with cumulative sums but mirrors BaselineZScoreScorer exactly; a
spot-check against the real adapter is run and reported.

Run:  python scripts/eval_ml_baseline.py
"""
from __future__ import annotations

import json
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app import db, sensors  # noqa: E402
from app.adapters.ml import FLOORS, BaselineZScoreScorer  # noqa: E402
from app.config import DEFAULT_SETTINGS  # noqa: E402

DATA = ROOT / "provided" / "data"
SLOW = {"SPINDLE_BEARING_WEAR", "HYDRAULIC_PUMP_WEAR"}
HIGH = float(DEFAULT_SETTINGS["anomaly_high"])
R2_HIGH = float(DEFAULT_SETTINGS["r2_anomaly_high"])  # R2's score.py threshold, applied here to the stub score for comparison
PILOT = {"IMM", "VMC"}
LABELLED = (pd.Timestamp("2025-11-01T00:00:00+05:30"), pd.Timestamp("2026-10-31T23:00:00+05:30"))


def _cum(ts: np.ndarray, vals: np.ndarray, at: np.ndarray, side: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(count, sum, sumsq) of observations with ts < at (side='left') or ts <= at (side='right')."""
    pos = np.searchsorted(ts, at, side=side)
    c = np.concatenate([[0.0], np.cumsum(np.ones_like(vals))])
    s = np.concatenate([[0.0], np.cumsum(vals)])
    q = np.concatenate([[0.0], np.cumsum(vals * vals)])
    return c[pos], s[pos], q[pos]


def hourly_scores(df: pd.DataFrame) -> pd.DataFrame:
    """Vectorised replica of BaselineZScoreScorer.score at every hourly timestamp t:
    baseline = RUNNING rows in [t-17d, t-3d); recent = RUNNING rows in (t-12h, t]."""
    idx = pd.DatetimeIndex(df["ts"].drop_duplicates().sort_values()).as_unit("ns")
    at = idx.asi8
    run = df[df["machine_state"] == "RUNNING"].sort_values("ts")
    h = 3600 * 10**9
    out = pd.DataFrame(index=idx)
    # row counts (adapter checks len(base) >= 24 and len(recent) >= 3 on rows, NaNs included)
    all_ts = pd.DatetimeIndex(run["ts"]).as_unit("ns").asi8
    ones = np.ones(len(all_ts))
    out["base_n"] = _cum(all_ts, ones, at - 3 * 24 * h, "left")[0] - _cum(all_ts, ones, at - 17 * 24 * h, "left")[0]
    out["recent_n"] = _cum(all_ts, ones, at, "right")[0] - _cum(all_ts, ones, at - 12 * h, "right")[0]
    zs = []
    for sig, floor in FLOORS.items():
        r = run[run[sig].notna()]
        ts = pd.DatetimeIndex(r["ts"]).as_unit("ns").asi8
        v = r[sig].to_numpy(dtype=float)
        c1, s1, q1 = _cum(ts, v, at - 3 * 24 * h, "left")
        c0, s0, q0 = _cum(ts, v, at - 17 * 24 * h, "left")
        bn, bs, bq = c1 - c0, s1 - s0, q1 - q0
        mu = np.divide(bs, bn, out=np.full_like(bs, np.nan), where=bn > 0)
        var = np.divide(bq - bn * mu * mu, bn - 1, out=np.full_like(bs, np.nan), where=bn > 1)
        sd = np.sqrt(np.clip(var, 0, None))
        r1, rs1, _ = _cum(ts, v, at, "right")
        r0, rs0, _ = _cum(ts, v, at - 12 * h, "right")
        rn, rsum = r1 - r0, rs1 - rs0
        rm = np.divide(rsum, rn, out=np.full_like(rsum, np.nan), where=rn > 0)
        z = (rm - mu) / np.maximum(np.nan_to_num(sd, nan=0.0), floor)
        out[f"z_{sig}"] = z
        zs.append(z)
    Z = np.vstack(zs)
    zmax = np.nan_to_num(np.nanmax(np.where(np.isnan(Z), -np.inf, np.clip(Z, 0, None)), axis=0), neginf=0.0)
    zmax = np.maximum(zmax, 0.0)
    n_el = np.sum(np.nan_to_num(Z, nan=-1) >= 2.0, axis=0)
    an = 1 - np.exp(-zmax / 3.0)
    an = np.minimum(1.0, an + 0.08 * (n_el >= 2))
    ok = (out["recent_n"] >= 3) & (out["base_n"] >= 24)
    out["anomaly"] = np.where(ok, np.round(an, 3), np.nan)
    out["high"] = ok & (out["anomaly"] >= HIGH)
    return out


def _episodes(high: pd.Series, fails: pd.DataFrame, within: pd.Timedelta) -> list[bool]:
    """One entry per alert episode (a run of consecutive HIGH hours): True if a labelled failure follows within `within`."""
    starts = high[high & ~high.shift(1, fill_value=False)].index
    return [any(s0 <= f.t <= s0 + within for f in fails.itertuples()) for s0 in starts]


def _early(sc: pd.DataFrame, col: str, t: pd.Timestamp) -> bool:
    w = sc[(sc.index >= t - pd.Timedelta(hours=72)) & (sc.index < t)]
    return bool(((w.index <= t - pd.Timedelta(hours=24)) & w[col]).any())


def _share(rows: list[dict], key: str) -> dict:
    """Early-warning rate by count and weighted by lost (downtime) hours."""
    hrs = sum(r["downtime_hours"] for r in rows)
    hit = [r for r in rows if r[key]]
    return {"failures": len(rows), "detected": len(hit), "rate": round(len(hit) / len(rows), 3) if rows else None,
            "lost_hours": round(hrs, 1), "lost_hours_detected": round(sum(r["downtime_hours"] for r in hit), 1),
            "lost_hours_rate": round(sum(r["downtime_hours"] for r in hit) / hrs, 3) if hrs else None}


def _precision(eps: list[bool]) -> dict:
    return {"alert_episodes": len(eps), "followed_by_failure": sum(eps), "precision": round(sum(eps) / len(eps), 3) if eps else None}


def main() -> None:
    db.init(":memory:")
    machines = pd.read_csv(DATA / "machines.csv")
    labels = pd.read_csv(DATA / "failure_labels.csv")
    labels["t"] = pd.to_datetime(labels["failure_time"])
    raw = pd.concat([pd.read_csv(DATA / "sensors" / f"sensor_readings_{p}.csv.gz") for p in ("P1", "P2", "P3")])
    scorer = BaselineZScoreScorer()
    per_failure, episodes, spot = [], [], []
    ep7 = {"ours": {"pilot": [], "all": []}, "r2": {"pilot": [], "all": []}}
    running_hours: dict[str, float] = {}
    healthy_high = healthy_total = 0
    rnd = random.Random(7)
    end_labelled = LABELLED[1]
    for mid, g in raw.groupby("machine_id"):
        df, _ = sensors.normalize(g.to_dict("records"))
        sc = hourly_scores(df)
        sc["high_r2"] = sc["anomaly"].notna() & (sc["anomaly"] >= R2_HIGH)
        fails = labels[labels.machine_id == mid]
        m = machines[machines.machine_id == mid].iloc[0].to_dict()
        pilot = m["machine_class"] in PILOT
        in_year = (df.ts >= LABELLED[0]) & (df.ts <= LABELLED[1])
        running_hours[mid] = float(df[in_year & (df["machine_state"] == "RUNNING")].ts.nunique())
        for t in rnd.sample(list(sc.index[500:]), 3):
            real = scorer.score(m, df[df.ts <= t], t)
            vec = sc.loc[t, "anomaly"]
            spot.append((real.risk == "UNKNOWN" and pd.isna(vec)) or (not pd.isna(vec) and abs(real.anomaly_score - vec) < 0.01))
        near = np.zeros(len(sc), dtype=bool)
        for _, f in fails.iterrows():
            w = sc[(sc.index >= f.t - pd.Timedelta(hours=72)) & (sc.index < f.t)]
            hi = w[w["high"]]
            first = round((f.t - hi.index.min()).total_seconds() / 3600, 1) if len(hi) else None
            per_failure.append({"failure_id": f.failure_id, "machine_id": mid, "machine_class": m["machine_class"], "pilot": pilot,
                                "failure_mode": f.failure_mode, "failure_time": f.failure_time, "downtime_hours": float(f.downtime_hours),
                                "downtime_cost_inr": round(float(f.downtime_hours) * float(m["downtime_cost_inr_per_hour"])),
                                "first_high_hours_before": first, "detected_24h_early": _early(sc, "high", f.t), "detected_72h": bool(len(hi)),
                                "detected_24h_early_at_r2_threshold": _early(sc, "high_r2", f.t)})
            near |= (sc.index >= f.t - pd.Timedelta(days=7)) & (sc.index <= f.t + pd.Timedelta(days=3))
        labelled = sc.index <= end_labelled
        healthy = sc[(~near) & labelled & sc["anomaly"].notna()]
        healthy_total += len(healthy)
        healthy_high += int(healthy["high"].sum())
        episodes += _episodes(sc.loc[labelled, "high"], fails, pd.Timedelta(hours=72))
        for key, col in (("ours", "high"), ("r2", "high_r2")):
            e = _episodes(sc.loc[labelled, col], fails, pd.Timedelta(days=7))
            ep7[key]["all"] += e
            if pilot:
                ep7[key]["pilot"] += e
    n = len(per_failure)
    early = sum(f["detected_24h_early"] for f in per_failure)
    slow = [f for f in per_failure if f["failure_mode"] in SLOW]
    pil = [f for f in per_failure if f["pilot"]]
    res = {
        "model_version": BaselineZScoreScorer.version, "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "failures": n, "detected_24h_early": early, "early_24h_rate": round(early / n, 3),
        "recall_72h": round(sum(f["detected_72h"] for f in per_failure) / n, 3),
        "slow_wear_failures": len(slow), "slow_wear_detected_24h": sum(f["detected_24h_early"] for f in slow),
        "false_positive_rate": round(healthy_high / healthy_total, 4) if healthy_total else None, "healthy_hours": healthy_total,
        "alert_episodes": len(episodes), "precision": round(sum(episodes) / len(episodes), 3) if episodes else None,
        "target_24h_rate": 0.70, "meets_target": early / n >= 0.70,
        "adapter_spot_check_agreement": f"{sum(spot)}/{len(spot)}",
        # success-slide measures (deck slide 28): pilot = IMM + VMC; lost hours = labelled downtime hours
        "early_24h": {"all": _share(per_failure, "detected_24h_early"), "pilot": _share(pil, "detected_24h_early")},
        "alert_precision_7d": {"all": _precision(ep7["ours"]["all"]), "pilot": _precision(ep7["ours"]["pilot"])},
        "at_r2_threshold": {"anomaly_high": R2_HIGH,
                            "early_24h": {"all": _share(per_failure, "detected_24h_early_at_r2_threshold"),
                                          "pilot": _share(pil, "detected_24h_early_at_r2_threshold")},
                            "alert_precision_7d": {"all": _precision(ep7["r2"]["all"]), "pilot": _precision(ep7["r2"]["pilot"])},
                            "note": "R2's HIGH threshold (0.85) applied to the stub's score, for comparison only. R2's own model is evaluated by R2."},
        "definition": f"HIGH = anomaly >= anomaly_high ({HIGH}). Early = any HIGH in [T-72h, T-24h]. FPR over labelled-year machine-hours not within 7 d before / 3 d after a labelled failure. Precision = alert episodes followed by a failure within 72 h; alert_precision_7d uses 7 days (the deck's trust measure). Lost hours = downtime_hours in failure_labels.csv.",
        "per_failure": per_failure,
    }
    out = ROOT / "backend" / "eval" / "ml_baseline_eval.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, indent=2))
    print(json.dumps({k: v for k, v in res.items() if k != "per_failure"}, indent=2))

    # Business baseline for the success scorecard (deck slide 28): labelled year, pilot classes, frozen before go-live.
    def base(rows: list[dict], mids: list[str]) -> dict:
        run_h = sum(running_hours.get(x, 0.0) for x in mids)
        lost = sum(r["downtime_hours"] for r in rows)
        cost = sum(r["downtime_cost_inr"] for r in rows)
        return {"machines": len(mids), "failures": len(rows), "lost_hours": round(lost, 1), "running_hours": round(run_h),
                "mtbf_hours": round(run_h / len(rows)) if rows else None, "mttr_hours": round(lost / len(rows), 1) if rows else None,
                "failure_cost_inr": cost, "cost_per_lost_hour_inr": round(cost / lost) if lost else None}
    in_year = [f for f in per_failure if LABELLED[0] <= pd.Timestamp(f["failure_time"]) <= LABELLED[1]]
    pilot_m = machines[machines.machine_class.isin(PILOT)].machine_id.tolist()
    sb = {"generated_at": res["generated_at"], "labelled_year": [LABELLED[0].isoformat(), LABELLED[1].isoformat()],
          "pilot_classes": sorted(PILOT),
          "pilot": base([f for f in in_year if f["pilot"]], pilot_m), "fleet": base(in_year, machines.machine_id.tolist()),
          "source": "provided/data failure_labels.csv (downtime_hours), machines.csv (downtime_cost_inr_per_hour), sensor files (RUNNING hours)"}
    (ROOT / "backend" / "eval" / "success_baseline.json").write_text(json.dumps(sb, indent=2))
    print(json.dumps(sb, indent=2))


if __name__ == "__main__":
    main()
