"""
TICKET-018: Collibra / data catalog integration.

CollibraConnector supports three modes:
  sandbox  — no real Collibra; returns realistic mock data (default when no env vars set)
  live     — calls the real Collibra REST API v2
  offline  — Collibra URL set but unreachable; falls back to YAML gracefully

Configuration (environment variables):
  COLLIBRA_BASE_URL   e.g. https://your-org.collibra.com   (omit = sandbox mode)
  COLLIBRA_USERNAME   Collibra service-account username
  COLLIBRA_PASSWORD   Collibra service-account password
  COLLIBRA_COMMUNITY  Community name  (default: "Data Governance")
  COLLIBRA_DOMAIN     Domain name     (default: "Retail Metrics")

Usage:
    from sl.integrations.collibra import CollibraConnector
    c = CollibraConnector()
    print(c.mode)                   # 'sandbox' | 'live' | 'offline'
    concepts = c.get_all_concepts()
    result   = c.sync_metric_status("net_revenue", "Net Revenue", "APPROVED", "...")
"""
from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

# ── Sandbox mock data ─────────────────────────────────────────────────────────
# Realistic Collibra-style terms that mirror our retail_metrics.yaml concepts
_SANDBOX_CONCEPTS = [
    {
        "id": "c001-net-revenue",
        "name": "Net Revenue",
        "definition": "Total revenue from completed orders after line discounts, excluding shipping.",
        "status": "ACCEPTED",   # Collibra uses ACCEPTED = our APPROVED
        "domain": "Retail Metrics",
        "community": "Data Governance",
        "last_modified": "2026-11-15T10:30:00Z",
        "owner": "finance",
        "tags": ["kpi", "revenue", "certified"],
    },
    {
        "id": "c002-order-count",
        "name": "Order Count",
        "definition": "Number of distinct completed orders.",
        "status": "ACCEPTED",
        "domain": "Retail Metrics",
        "community": "Data Governance",
        "last_modified": "2026-11-15T10:30:00Z",
        "owner": "finance",
        "tags": ["kpi", "volume"],
    },
    {
        "id": "c003-active-customers",
        "name": "Active Customers",
        "definition": "Customers who placed at least one completed order.",
        "status": "ACCEPTED",
        "domain": "Retail Metrics",
        "community": "Data Governance",
        "last_modified": "2026-11-20T09:00:00Z",
        "owner": "marketing",
        "tags": ["kpi", "customers"],
    },
    {
        "id": "c004-return-rate",
        "name": "Return Rate",
        "definition": "Fraction of orders that were returned.",
        "status": "CANDIDATE",   # = our DRAFT
        "domain": "Retail Metrics",
        "community": "Data Governance",
        "last_modified": "2026-12-01T14:00:00Z",
        "owner": "operations",
        "tags": ["kpi", "returns"],
    },
    {
        "id": "c005-avg-shipping-fee",
        "name": "Average Shipping Fee",
        "definition": "Mean shipping fee charged per completed order.",
        "status": "CANDIDATE",
        "domain": "Retail Metrics",
        "community": "Data Governance",
        "last_modified": "2026-12-10T11:00:00Z",
        "owner": "operations",
        "tags": ["kpi", "logistics"],
    },
    {
        "id": "c006-churn-rate",
        "name": "Customer Churn Rate",
        "definition": "Percentage of customers who stop ordering over a given period.",
        "status": "CANDIDATE",
        "domain": "Retail Metrics",
        "community": "Data Governance",
        "last_modified": "2026-12-18T08:00:00Z",
        "owner": "marketing",
        "tags": ["kpi", "retention"],  # exists in Collibra but NOT in local ontology
    },
]

# Collibra → our status mapping
_COLLIBRA_TO_LOCAL = {
    "ACCEPTED":     "APPROVED",
    "CANDIDATE":    "DRAFT",
    "OBSOLETE":     "DEPRECATED",
    "UNDER_REVIEW": "PENDING_REVIEW",
    "REJECTED":     "DRAFT",
}

_LOCAL_TO_COLLIBRA = {
    "APPROVED":       "ACCEPTED",
    "DRAFT":          "CANDIDATE",
    "DEPRECATED":     "OBSOLETE",
    "PENDING_REVIEW": "UNDER_REVIEW",
}


@dataclass
class CollibraConcept:
    id: str
    name: str
    definition: str
    collibra_status: str          # e.g. "ACCEPTED"
    local_status: str             # mapped e.g. "APPROVED"
    domain: str
    community: str
    owner: str
    last_modified: str
    tags: list[str] = field(default_factory=list)
    # Comparison fields (populated by compare_with_local)
    local_match: Optional[str] = None   # local metric name that matches
    conflict: Optional[str] = None      # description of any conflict


@dataclass
class SyncResult:
    metric_name: str
    action: str         # created | updated | skipped | failed
    collibra_id: Optional[str]
    message: str
    timestamp: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class CollibraConnector:
    """
    Client for the Collibra Data Intelligence Cloud REST API v2.

    Instantiate once per request (or as a singleton in the FastAPI lifespan).

    Sandbox mode is used automatically when COLLIBRA_BASE_URL is not set —
    this lets the full UI demo work without a Collibra licence.
    """

    def __init__(
        self,
        base_url:  Optional[str] = None,
        username:  Optional[str] = None,
        password:  Optional[str] = None,
        community: Optional[str] = None,
        domain:    Optional[str] = None,
    ):
        self.base_url  = (base_url  or os.getenv("COLLIBRA_BASE_URL",  "")).rstrip("/")
        self.username  = username  or os.getenv("COLLIBRA_USERNAME",  "")
        self.password  = password  or os.getenv("COLLIBRA_PASSWORD",  "")
        self.community = community or os.getenv("COLLIBRA_COMMUNITY", "Data Governance")
        self.domain    = domain    or os.getenv("COLLIBRA_DOMAIN",    "Retail Metrics")

        # Determine mode
        if not self.base_url:
            self._mode = "sandbox"
        else:
            self._mode = "live" if self._check_live() else "offline"

    # ── Public properties ─────────────────────────────────────────────────────

    @property
    def mode(self) -> str:
        """'sandbox' | 'live' | 'offline'"""
        return self._mode

    @property
    def is_connected(self) -> bool:
        return self._mode in ("sandbox", "live")

    # ── Connection ────────────────────────────────────────────────────────────

    def _check_live(self) -> bool:
        """Try a lightweight ping against the Collibra API. Returns True on success."""
        try:
            import urllib.request, base64
            token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
            req = urllib.request.Request(
                f"{self.base_url}/rest/2.0/ping",
                headers={"Authorization": f"Basic {token}"},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status == 200
        except Exception:
            return False

    def test_connection(self) -> dict:
        """Return a detailed connection status dict."""
        t0 = time.monotonic()
        if self._mode == "sandbox":
            return {
                "mode":        "sandbox",
                "connected":   True,
                "latency_ms":  0,
                "version":     "sandbox-1.0",
                "base_url":    None,
                "community":   self.community,
                "domain":      self.domain,
                "message":     (
                    "Running in sandbox mode — no real Collibra connection. "
                    "Set COLLIBRA_BASE_URL, COLLIBRA_USERNAME, COLLIBRA_PASSWORD "
                    "environment variables to connect to live Collibra."
                ),
            }
        elif self._mode == "live":
            latency = int((time.monotonic() - t0) * 1000)
            return {
                "mode":      "live",
                "connected": True,
                "latency_ms": latency,
                "version":   self._get_version(),
                "base_url":  self.base_url,
                "community": self.community,
                "domain":    self.domain,
                "message":   f"Connected to Collibra at {self.base_url}",
            }
        else:
            return {
                "mode":      "offline",
                "connected": False,
                "latency_ms": None,
                "version":   None,
                "base_url":  self.base_url,
                "community": self.community,
                "domain":    self.domain,
                "message":   (
                    f"Cannot reach Collibra at {self.base_url}. "
                    "Governance source falling back to YAML."
                ),
            }

    def _get_version(self) -> str:
        try:
            import urllib.request, base64, json
            token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
            req = urllib.request.Request(
                f"{self.base_url}/rest/2.0/application/info",
                headers={"Authorization": f"Basic {token}"},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                data = json.loads(resp.read())
                return data.get("version", "unknown")
        except Exception:
            return "unknown"

    # ── Read from Collibra ────────────────────────────────────────────────────

    def get_all_concepts(self) -> list[CollibraConcept]:
        """Return all business terms in the configured domain."""
        if self._mode == "sandbox":
            return self._sandbox_concepts()
        elif self._mode == "live":
            return self._live_get_concepts(approved_only=False)
        else:
            return []

    def get_approved_concepts(self) -> list[CollibraConcept]:
        """Return only ACCEPTED (= APPROVED) terms from Collibra."""
        return [c for c in self.get_all_concepts() if c.collibra_status == "ACCEPTED"]

    def _sandbox_concepts(self) -> list[CollibraConcept]:
        return [
            CollibraConcept(
                id=c["id"],
                name=c["name"],
                definition=c["definition"],
                collibra_status=c["status"],
                local_status=_COLLIBRA_TO_LOCAL.get(c["status"], "DRAFT"),
                domain=c["domain"],
                community=c["community"],
                owner=c["owner"],
                last_modified=c["last_modified"],
                tags=c.get("tags", []),
            )
            for c in _SANDBOX_CONCEPTS
        ]

    def _live_get_concepts(self, approved_only: bool = True) -> list[CollibraConcept]:
        """Call Collibra REST API to list assets of type 'Business Term' in our domain."""
        try:
            import urllib.request, urllib.parse, base64, json
            token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
            params = urllib.parse.urlencode({
                "domainId":  self._get_domain_id(),
                "typeNames": "Business Term",
                "limit":     200,
                "offset":    0,
            })
            req = urllib.request.Request(
                f"{self.base_url}/rest/2.0/assets?{params}",
                headers={"Authorization": f"Basic {token}", "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read())
            results = []
            for asset in data.get("results", []):
                status = asset.get("status", {}).get("name", "CANDIDATE")
                if approved_only and status != "ACCEPTED":
                    continue
                results.append(CollibraConcept(
                    id=asset["id"],
                    name=asset["displayName"],
                    definition=asset.get("definition", ""),
                    collibra_status=status,
                    local_status=_COLLIBRA_TO_LOCAL.get(status, "DRAFT"),
                    domain=self.domain,
                    community=self.community,
                    owner=asset.get("responsibility", {}).get("owner", {}).get("email", ""),
                    last_modified=asset.get("lastModifiedOn", ""),
                    tags=[t["name"] for t in asset.get("tags", [])],
                ))
            return results
        except Exception as exc:
            raise RuntimeError(f"Failed to fetch concepts from Collibra: {exc}") from exc

    def _get_domain_id(self) -> str:
        """Resolve domain name to Collibra UUID."""
        import urllib.request, urllib.parse, base64, json
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
        params = urllib.parse.urlencode({"name": self.domain, "limit": 1})
        req = urllib.request.Request(
            f"{self.base_url}/rest/2.0/domains?{params}",
            headers={"Authorization": f"Basic {token}", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read())
        results = data.get("results", [])
        if not results:
            raise RuntimeError(f"Domain '{self.domain}' not found in Collibra")
        return results[0]["id"]

    # ── Write to Collibra ─────────────────────────────────────────────────────

    def sync_metric_status(
        self,
        metric_name: str,
        label:       str,
        status:      str,    # local status e.g. "APPROVED"
        definition:  str,
        owner:       str = "",
    ) -> SyncResult:
        """
        Push a metric's certification status back to Collibra.

        In sandbox mode this logs the action without making real API calls.
        In live mode this creates or updates the Business Term asset.
        """
        collibra_status = _LOCAL_TO_COLLIBRA.get(status, "CANDIDATE")

        if self._mode == "sandbox":
            return SyncResult(
                metric_name=metric_name,
                action="simulated",
                collibra_id=f"sandbox-{metric_name}",
                message=(
                    f"[SANDBOX] Would push '{label}' → status={collibra_status} "
                    f"to domain '{self.domain}'. No real API call made."
                ),
            )

        if self._mode == "offline":
            return SyncResult(
                metric_name=metric_name,
                action="skipped",
                collibra_id=None,
                message="Collibra unreachable — sync skipped. Will retry on next connection.",
            )

        # Live mode — find or create the asset
        try:
            existing_id = self._find_asset_id(label)
            if existing_id:
                self._update_asset_status(existing_id, collibra_status)
                return SyncResult(
                    metric_name=metric_name,
                    action="updated",
                    collibra_id=existing_id,
                    message=f"Updated '{label}' status to {collibra_status} in Collibra",
                )
            else:
                new_id = self._create_asset(label, definition, collibra_status, owner)
                return SyncResult(
                    metric_name=metric_name,
                    action="created",
                    collibra_id=new_id,
                    message=f"Created new Business Term '{label}' with status {collibra_status}",
                )
        except Exception as exc:
            return SyncResult(
                metric_name=metric_name,
                action="failed",
                collibra_id=None,
                message=f"Sync failed: {exc}",
            )

    def sync_all_metrics(self, metrics: dict) -> list[SyncResult]:
        """Sync every APPROVED metric to Collibra. Returns one SyncResult per metric."""
        results = []
        for name, m in metrics.items():
            if m.status not in ("APPROVED", "DEPRECATED"):
                results.append(SyncResult(
                    metric_name=name,
                    action="skipped",
                    collibra_id=None,
                    message=f"Status '{m.status}' not synced (only APPROVED/DEPRECATED are pushed)",
                ))
                continue
            results.append(self.sync_metric_status(
                metric_name=name,
                label=m.label,
                status=m.status,
                definition=m.description,
                owner=m.owner,
            ))
        return results

    def _find_asset_id(self, label: str) -> Optional[str]:
        import urllib.request, urllib.parse, base64, json
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
        params = urllib.parse.urlencode({
            "name":      label,
            "domainId":  self._get_domain_id(),
            "typeNames": "Business Term",
            "limit":     1,
        })
        req = urllib.request.Request(
            f"{self.base_url}/rest/2.0/assets?{params}",
            headers={"Authorization": f"Basic {token}", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read())
        results = data.get("results", [])
        return results[0]["id"] if results else None

    def _create_asset(self, label: str, definition: str, status: str, owner: str) -> str:
        import urllib.request, base64, json
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
        payload = json.dumps({
            "name":       label,
            "displayName": label,
            "definition": definition,
            "domainId":   self._get_domain_id(),
            "typeId":     self._get_business_term_type_id(),
            "statusId":   self._get_status_id(status),
        }).encode()
        req = urllib.request.Request(
            f"{self.base_url}/rest/2.0/assets",
            data=payload, method="POST",
            headers={
                "Authorization":  f"Basic {token}",
                "Content-Type":   "application/json",
                "Accept":         "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read())
        return data["id"]

    def _update_asset_status(self, asset_id: str, status: str) -> None:
        import urllib.request, base64, json
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
        payload = json.dumps({"statusId": self._get_status_id(status)}).encode()
        req = urllib.request.Request(
            f"{self.base_url}/rest/2.0/assets/{asset_id}",
            data=payload, method="PATCH",
            headers={
                "Authorization": f"Basic {token}",
                "Content-Type":  "application/json",
            },
        )
        urllib.request.urlopen(req, timeout=10).close()

    def _get_business_term_type_id(self) -> str:
        """Cache and return the UUID for the 'Business Term' asset type."""
        import urllib.request, urllib.parse, base64, json
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
        params = urllib.parse.urlencode({"name": "Business Term", "limit": 1})
        req = urllib.request.Request(
            f"{self.base_url}/rest/2.0/assetTypes?{params}",
            headers={"Authorization": f"Basic {token}", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read())
        return data["results"][0]["id"]

    def _get_status_id(self, status_name: str) -> str:
        """Resolve Collibra status name (e.g. 'ACCEPTED') to its UUID."""
        import urllib.request, urllib.parse, base64, json
        token = base64.b64encode(f"{self.username}:{self.password}".encode()).decode()
        params = urllib.parse.urlencode({"name": status_name, "limit": 1})
        req = urllib.request.Request(
            f"{self.base_url}/rest/2.0/statuses?{params}",
            headers={"Authorization": f"Basic {token}", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read())
        return data["results"][0]["id"]

    # ── Concept comparison ────────────────────────────────────────────────────

    def compare_with_local(
        self,
        local_metrics: dict,
        local_concepts: list[str],   # list of concept URIs/names from ontology
    ) -> dict:
        """
        Compare Collibra concepts against local metrics and ontology.

        Returns:
          matched      — in both Collibra and local
          only_collibra — in Collibra but not in local ontology
          only_local   — in local ontology but not in Collibra
          conflicts    — in both but with different statuses
        """
        collibra_all = {c.name.lower(): c for c in self.get_all_concepts()}
        local_names  = {m.label.lower() for m in local_metrics.values()}

        matched       = []
        only_collibra = []
        only_local    = []
        conflicts     = []

        for cname, concept in collibra_all.items():
            if cname in local_names:
                # Find the matching local metric
                local_m = next(
                    (m for m in local_metrics.values() if m.label.lower() == cname),
                    None
                )
                concept.local_match = local_m.name if local_m else None
                # Check for status conflict
                if local_m and concept.local_status != local_m.status:
                    concept.conflict = (
                        f"Collibra: {concept.collibra_status} "
                        f"(≈{concept.local_status}) vs "
                        f"Local: {local_m.status}"
                    )
                    conflicts.append(concept)
                else:
                    matched.append(concept)
            else:
                only_collibra.append(concept)

        for m in local_metrics.values():
            if m.label.lower() not in collibra_all:
                only_local.append({
                    "name":   m.name,
                    "label":  m.label,
                    "status": m.status,
                    "owner":  m.owner,
                })

        return {
            "matched":        [self._concept_to_dict(c) for c in matched],
            "only_collibra":  [self._concept_to_dict(c) for c in only_collibra],
            "only_local":     only_local,
            "conflicts":      [self._concept_to_dict(c) for c in conflicts],
            "summary": {
                "total_collibra": len(collibra_all),
                "total_local":    len(local_metrics),
                "matched":        len(matched),
                "only_collibra":  len(only_collibra),
                "only_local":     len(only_local),
                "conflicts":      len(conflicts),
            },
        }

    @staticmethod
    def _concept_to_dict(c) -> dict:
        if isinstance(c, dict):
            return c
        return {
            "id":               c.id,
            "name":             c.name,
            "definition":       c.definition,
            "collibra_status":  c.collibra_status,
            "local_status":     c.local_status,
            "domain":           c.domain,
            "community":        c.community,
            "owner":            c.owner,
            "last_modified":    c.last_modified,
            "tags":             c.tags,
            "local_match":      c.local_match,
            "conflict":         c.conflict,
        }
