# Vantara Components — G4 Data Pack and Mock APIs

UST FDE Capstone, Case Study 4: Predictive Maintenance & Spares Agent.
All data is synthetic. Company, OEM, supplier and person names are fictional.

## 1. Run the mock APIs (5 minutes)

```bash
cd mock_api
pip install -r requirements.txt
uvicorn main:app --port 8000
# open http://localhost:8000/docs  (Swagger UI, try every call there)
```
Or with Docker, from this folder: `docker build -t vantara-api . && docker run -p 8000:8000 vantara-api`

Every call needs header `X-API-Key: g4-team-key` (set env `API_KEY` to change it; keep it in `.env`, never commit it).
State is in memory. Restart the server or call `POST /admin/reset` to start clean.

```bash
curl -H "X-API-Key: g4-team-key" http://localhost:8000/historian/machines/P1-VMC-04/latest
```

## 2. Simulation clock

"Now" for the plant is **Sat 14 Nov 2026, 08:00 IST**. The Historian never returns data after the clock.
- `POST /admin/clock {"sim_clock": "2026-03-01T10:00:00+05:30"}` moves the clock, e.g. back in time to replay a labelled failure for your demo.
- Labelled year: 1 Nov 2025 – 31 Oct 2026. After that (1–14 Nov 2026) the data is unlabelled "live" data. Some machines may be developing a fault right now.

## 3. What's in `data/`

| File | What it holds |
|---|---|
| `machines.csv` | 40 machines across 3 plants: plant, **machine_class**, OEM, **model**, line, criticality, downtime cost per hour |
| `sensors/sensor_readings_P1/P2/P3.csv.gz` | Hourly vibration RMS, temperature, spindle/drive load, machine state, with unit columns. 1 Nov 2025 – 14 Nov 2026 |
| `failure_labels.csv` | 35 labelled failures (time, mode, downtime, linked work order) for back-testing |
| `maintenance_logs.csv` | 3 years of CMMS history (~2,000 work orders): breakdown, preventive, corrective. Free-text notes in English, Hinglish and Hindi |
| `production_schedule.csv` | Shift plan per machine to 13 Dec 2026: part, qty, customer, order priority (P1-CRITICAL / P2-HIGH / P3-NORMAL / NO_LOAD) |
| `spare_parts_master.csv` | 26 parts: compatible models, cost, criticality, reorder point, max stock, suppliers, related failure modes |
| `stock_levels.csv` | On-hand stock per part per plant |
| `suppliers.csv`, `supplier_lead_times.csv` | 8 suppliers; lead time, express option, price, on-time % |
| `documents/` | 4 OEM manual extracts and 13 SOP files (PDF). Some are **scanned images**: you will need OCR. `document_register.csv` is the document-control list. Legacy scans are not fully indexed yet |

Machine classes: **VMC** (Kestrel VM-850), **TURN** (Torvex TL-25), **GRIND** (Granite GX-400), **IMM** (Moldra IM-180). Use `machine_class` / `model` to pick your two priority classes.

Expect real-world mess: gaps, missing rows, units that change, sensors that drift or freeze, short-warning failures, typos and mixed languages in notes. Finding and handling these is part of R3's job.

## 4. API map

| System | Key endpoints |
|---|---|
| Historian | `GET /historian/machines` · `GET /historian/machines/{id}/readings?start&end&limit` · `GET /historian/machines/{id}/latest` |
| Plant 2 edge gateway | `GET /edge/p2/historian/machines/{id}/readings` (Plant 2 machines only; works when the cloud link is down) |
| CMMS / SAP PM | `GET /cmms/work-orders?machine_id&status&wo_type&since` · `GET /cmms/work-orders/{wo}` · `POST /cmms/work-orders` (creates DRAFT; needs steps, LOTO steps, SOP references) · `PATCH /cmms/work-orders/{wo}` (RELEASED needs `approved_by`) |
| Production Planning | `GET /planning/schedule?machine_id` · `GET /planning/windows?machine_id&duration_hours&allow_priority` · `POST /planning/maintenance-requests` (planner may confirm, hold, or reject with counter-proposals; P1-CRITICAL clashes need `override_approved_by`) |
| Inventory | `GET /inventory/parts?model&failure_mode&q` · `GET /inventory/parts/{pn}` · `POST /inventory/reservations` · `DELETE /inventory/reservations/{id}` · `POST /inventory/transfers` |
| Procurement | `POST /procurement/requisitions` (value > INR 2,00,000 → PENDING_APPROVAL) · `POST /procurement/requisitions/{pr}/decision` (Procurement Manager only) · `GET /procurement/requisitions` |
| Supplier | `GET /suppliers` · `GET /suppliers/lead-time?part_number` |
| Admin | `GET/POST /admin/clock` · `GET/POST /admin/chaos` · `GET /admin/audit` · `POST /admin/reset` |

The CMMS checks the structure of a work order, not whether its SOP is current or its parts are right. Those checks belong in your agents.

## 5. Failure drills (`POST /admin/chaos`)

```json
{"timeout_rate": 0.1}                                   // 1 in 10 calls hangs 8 s then 504
{"error_rate": 1.0, "target_prefixes": ["/suppliers"]}  // Supplier API down
{"latency_ms": 1500}                                    // slow everything
{"stale_feed_machines": ["P1-VMC-04"]}                  // frozen sensor feed
{"plant2_cloud": "offline"}                             // Plant 2 cloud link down ("weekend" = down Sat/Sun of sim clock)
```
Mentors may switch these on during the build and the demo. Reset with `POST /admin/reset`.
