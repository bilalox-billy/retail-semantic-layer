"""Shared settings for every script in the tutorial"""

import os
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://semantic:semantic@localhost:5432/retail"
)

API_PORT = int(os.getenv("API_PORT", "8000"))

ONTOLOGY = ROOT / "ontology" / "retail.ttl"
DATA_SCHEMA = ROOT / "schema" / "retail.yaml"
DATASET_SCHEMA = ROOT / "schema" / "retail_dataset.yaml"
SL_SCHEMA = ROOT / "schema" / "semantic_layer.yaml"
SL_DEFINITIONS = ROOT / "semantic" / "retail_metrics.yaml"
SEED_FILE = ROOT / "data" / "retail_seed.yaml"
BUILD = ROOT / "build"
DRIFT_CHECK = os.getenv("SL_DRIFT_CHECK", "0") == "1"

# ── Collibra integration (TICKET-018) ─────────────────────────────────────────
# Leave COLLIBRA_BASE_URL unset to run in sandbox/demo mode.
COLLIBRA_BASE_URL  = os.getenv("COLLIBRA_BASE_URL",  "")
COLLIBRA_USERNAME  = os.getenv("COLLIBRA_USERNAME",  "")
COLLIBRA_PASSWORD  = os.getenv("COLLIBRA_PASSWORD",  "")
COLLIBRA_COMMUNITY = os.getenv("COLLIBRA_COMMUNITY", "Data Governance")
COLLIBRA_DOMAIN    = os.getenv("COLLIBRA_DOMAIN",    "Retail Metrics")
GOVERNANCE_SOURCE  = os.getenv("GOVERNANCE_SOURCE",  "yaml")  # "yaml" | "collibra"

