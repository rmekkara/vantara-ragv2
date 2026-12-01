"""Vantara Predictive Maintenance Operations - FastAPI backend / BFF."""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import db, documents, fleet, runtime, trace
from .api import approvals, demo, jobs, knowledge, machines, observability, operations, workflows
from .config import ENV


@asynccontextmanager
async def lifespan(app: FastAPI):
    trace.setup_logging()
    db.init(ENV.db_path)
    documents.load()
    runtime.start()
    if ENV.run_background:
        fleet.scan_async()
    yield
    runtime.stop()


app = FastAPI(title="Vantara Predictive Maintenance Operations API", version="1.0", lifespan=lifespan,
              description="Backend/BFF for the G4 capstone. Advisory only: no machine/PLC/SCADA control exists in this API.")
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"], allow_methods=["*"], allow_headers=["*"])

for r in (machines.router, workflows.router, approvals.router, operations.router, observability.router, demo.router, jobs.router, knowledge.router):
    app.include_router(r)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "runtime": runtime.state()}
