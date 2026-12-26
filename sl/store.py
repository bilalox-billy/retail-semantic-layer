"""
TICKET-009: Git-backed metric store.

MetricStore is the only component allowed to write to retail_metrics.yaml.
Every write is immediately followed by a git commit so the full change
history lives in the repository.

The class uses subprocess to call git directly — no git library dependency.
"""
from __future__ import annotations

import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import yaml

from sl.config import ROOT, SL_DEFINITIONS


class MetricStoreError(Exception):
    pass


class MetricStore:
    """Read and write retail_metrics.yaml, committing every change to Git.

    Usage:
        store = MetricStore()
        store.set_status("return_rate", "APPROVED",
                         author="alice@company.com",
                         reason="Validated Q4")
    """

    def __init__(self, definitions: Path = SL_DEFINITIONS) -> None:
        self.definitions = Path(definitions)
        self.repo_root = ROOT   # git operations run from here

    # ── Low-level file I/O ────────────────────────────────────────────────────

    def _load(self) -> dict:
        """Read the current retail_metrics.yaml and return it as a dict."""
        return yaml.safe_load(self.definitions.read_text(encoding="utf-8"))

    def _save(self, raw: dict) -> None:
        """Write the dict back to retail_metrics.yaml, preserving UTF-8."""
        self.definitions.write_text(
            yaml.dump(raw, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )

    # ── Git helpers ───────────────────────────────────────────────────────────

    def _git(self, *args: str) -> str:
        """Run a git command in the repo root. Returns stdout. Raises on error."""
        result = subprocess.run(
            ["git", *args],
            cwd=self.repo_root,
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            raise MetricStoreError(
                f"git {' '.join(args)} failed:\n{result.stderr.strip()}"
            )
        return result.stdout.strip()

    def _commit(self, message: str, author: str, path: Optional[Path] = None) -> str:
        """Stage a file and commit it. Defaults to the definitions YAML.

        Pass ``path`` when committing a file other than retail_metrics.yaml
        (e.g. ontology/retail.ttl).
        """
        target = path if path is not None else self.definitions
        self._git("add", str(target.relative_to(self.repo_root)))

        # Check there is actually something staged
        status = self._git("diff", "--cached", "--name-only")
        if not status:
            raise MetricStoreError(
                "Nothing staged — the file did not change. "
                "Did you try to set the same value it already has?"
            )

        # Commit with the author identity from the API request
        self._git(
            "commit",
            "--message", message,
            "--author", f"{author} <{author}>",
        )

        # Return the SHA of the commit we just made
        return self._git("rev-parse", "HEAD")

    def _find_metric(self, raw: dict, name: str) -> dict:
        """Return the metric dict from the raw YAML, or raise MetricStoreError."""
        for m in raw.get("metrics", []):
            if m.get("name") == name:
                return m
        raise MetricStoreError(
            f"Metric '{name}' not found in {self.definitions}. "
            f"Known metrics: {[m['name'] for m in raw.get('metrics', [])]}"
        )

    # ── Public write operations ───────────────────────────────────────────────

    def set_status(
        self,
        metric_name: str,
        new_status: str,
        *,
        author: str,
        reason: str,
    ) -> str:
        """Change a metric's status and commit the change.

        Args:
            metric_name: canonical metric name e.g. "return_rate"
            new_status:  one of DRAFT, APPROVED, DEPRECATED
            author:      email or name used in the git commit author field
            reason:      free-text reason stored in the commit message body

        Returns:
            The git commit SHA (40-char hex string)
        """
        valid_statuses = {"DRAFT", "PENDING_REVIEW", "APPROVED", "DEPRECATED"}
        if new_status not in valid_statuses:
            raise MetricStoreError(
                f"Invalid status '{new_status}'. Valid values: {valid_statuses}"
            )

        raw = self._load()
        metric = self._find_metric(raw, metric_name)
        old_status = metric.get("status", "UNKNOWN")

        if old_status == new_status:
            raise MetricStoreError(
                f"Metric '{metric_name}' already has status '{new_status}'. No change made."
            )

        metric["status"] = new_status
        self._save(raw)

        message = (
            f"metric: {metric_name} status {old_status} -> {new_status}\n\n"
            f"{reason}"
        )
        return self._commit(message, author)

    def update_metric(
        self,
        metric_name: str,
        changes: dict,
        *,
        author: str,
        reason: str,
    ) -> str:
        """Apply a dict of field updates to a metric and commit.

        Only the fields present in `changes` are modified.
        Protected fields that cannot be changed here: name, type, concept.

        Args:
            metric_name: canonical metric name
            changes:     dict of fields to update e.g. {"label": "Net Revenue (EUR)"}
            author:      email/name for the git commit
            reason:      commit message body

        Returns:
            The git commit SHA
        """
        readonly = {"name", "type", "concept"}
        disallowed = readonly & set(changes)
        if disallowed:
            raise MetricStoreError(
                f"Fields {disallowed} cannot be changed via update_metric. "
                f"They are structural — create a new metric instead."
            )

        raw = self._load()
        metric = self._find_metric(raw, metric_name)

        changed_fields = []
        for field, value in changes.items():
            old = metric.get(field)
            metric[field] = value
            changed_fields.append(f"{field}: {old!r} -> {value!r}")

        self._save(raw)

        message = (
            f"metric: {metric_name} updated {', '.join(k for k in changes)}\n\n"
            f"{reason}\n\nChanges:\n" + "\n".join(f"  {c}" for c in changed_fields)
        )
        return self._commit(message, author)

    def create_metric(self, metric_data: dict, *, author: str, reason: str) -> str:
        """Append a new metric to the definitions file and commit.

        Args:
            metric_data: dict with all required metric fields
            author:      email/name for the git commit
            reason:      commit message body

        Returns:
            The git commit SHA
        """
        required = {"name", "label", "description", "type", "status", "owner", "concept", "version"}
        missing = required - set(metric_data)
        if missing:
            raise MetricStoreError(f"Missing required fields: {missing}")

        name = metric_data["name"]
        raw = self._load()

        # Check for name collision
        existing = [m["name"] for m in raw.get("metrics", [])]
        if name in existing:
            raise MetricStoreError(
                f"Metric '{name}' already exists. Use PATCH /metrics/{name} to update it."
            )

        raw.setdefault("metrics", []).append(metric_data)
        self._save(raw)

        message = f"metric: add {name}\n\n{reason}"
        return self._commit(message, author)

    def submit_for_review(self, metric_name: str, *, author: str, reason: str) -> str:
        """Move a metric from DRAFT → PENDING_REVIEW and record a changelog entry."""
        raw = self._load()
        metric = self._find_metric(raw, metric_name)

        if metric.get("status") != "DRAFT":
            raise MetricStoreError(
                f"Only DRAFT metrics can be submitted for review. "
                f"'{metric_name}' is currently '{metric.get('status')}'."
            )

        metric["status"] = "PENDING_REVIEW"
        self._append_changelog(metric, author=author, change=f"Submitted for review: {reason}")
        self._save(raw)

        message = f"metric: {metric_name} status DRAFT -> PENDING_REVIEW\n\n{reason}"
        return self._commit(message, author)

    def approve_metric(self, metric_name: str, *, steward: str, reason: str) -> str:
        """Move a metric from PENDING_REVIEW → APPROVED. Must be called by a data steward."""
        raw = self._load()
        metric = self._find_metric(raw, metric_name)

        if metric.get("status") != "PENDING_REVIEW":
            raise MetricStoreError(
                f"Only PENDING_REVIEW metrics can be approved. "
                f"'{metric_name}' is currently '{metric.get('status')}'."
            )

        metric["status"] = "APPROVED"
        self._append_changelog(metric, author=steward, change=f"Approved by steward: {reason}")
        self._save(raw)

        message = f"metric: {metric_name} status PENDING_REVIEW -> APPROVED\n\n{reason}"
        return self._commit(message, steward)

    def reject_metric(self, metric_name: str, *, steward: str, reason: str) -> str:
        """Move a metric from PENDING_REVIEW → DRAFT. Reason is mandatory and stored in changelog."""
        raw = self._load()
        metric = self._find_metric(raw, metric_name)

        if metric.get("status") != "PENDING_REVIEW":
            raise MetricStoreError(
                f"Only PENDING_REVIEW metrics can be rejected. "
                f"'{metric_name}' is currently '{metric.get('status')}'."
            )

        metric["status"] = "DRAFT"
        self._append_changelog(metric, author=steward, change=f"Rejected by steward: {reason}")
        self._save(raw)

        message = f"metric: {metric_name} status PENDING_REVIEW -> DRAFT (rejected)\n\n{reason}"
        return self._commit(message, steward)

    @staticmethod
    def _append_changelog(metric: dict, *, author: str, change: str) -> None:
        """Append an entry to the metric's changelog list."""
        from datetime import date
        entry = {
            "version": metric.get("version", "1.0.0"),
            "date":    str(date.today()),
            "author":  author,
            "change":  change,
        }
        metric.setdefault("changelog", []).append(entry)

    def create_measure(self, measure_data: dict, *, author: str, reason: str) -> str:
        """Append a new measure to the definitions file and commit.

        Args:
            measure_data: dict with name, entity, aggregation, expression
            author:       email/name for the git commit
            reason:       commit message body

        Returns:
            The git commit SHA
        """
        required = {"name", "entity", "aggregation", "expression"}
        missing = required - set(measure_data)
        if missing:
            raise MetricStoreError(f"Missing required measure fields: {missing}")

        name = measure_data["name"]
        raw = self._load()

        existing = [m["name"] for m in raw.get("measures", [])]
        if name in existing:
            raise MetricStoreError(f"Measure '{name}' already exists.")

        raw.setdefault("measures", []).append(measure_data)
        self._save(raw)

        message = f"measure: add {name}\n\n{reason}"
        return self._commit(message, author)

    def create_concept(
        self,
        local_name: str,         # e.g. "AvgShippingFee"
        pref_label: str,         # e.g. "Average shipping fee"
        definition: str,
        alt_labels: list[str],
        ontology_path: Path,
        *,
        author: str,
        reason: str,
    ) -> str:
        """Append a new SKOS concept to retail.ttl and commit.

        Returns the git commit SHA.
        """
        # Check for duplicate
        ttl_text = ontology_path.read_text(encoding="utf-8")
        if f"rtl:{local_name}" in ttl_text:
            raise MetricStoreError(f"Concept 'rtl:{local_name}' already exists in {ontology_path.name}.")

        # Build the Turtle snippet
        alt_label_line = ""
        if alt_labels:
            quoted = " , ".join(f'"{a}"' for a in alt_labels)
            alt_label_line = f"\n    skos:altLabel {quoted} ;"

        snippet = (
            f"\nrtl:{local_name} a skos:Concept ;\n"
            f"    skos:inScheme rtl:KpiScheme ;\n"
            f"    skos:prefLabel \"{pref_label}\" ;"
            f"{alt_label_line}\n"
            f"    skos:definition \"{definition}\" .\n"
        )

        # Insert before the isAbout annotation property declaration
        marker = "rtl:isAbout a owl:AnnotationProperty"
        if marker in ttl_text:
            ttl_text = ttl_text.replace(marker, snippet + marker)
        else:
            ttl_text += snippet

        ontology_path.write_text(ttl_text, encoding="utf-8")

        message = f"ontology: add concept rtl:{local_name}\n\n{reason}"
        return self._commit(message, author, path=ontology_path)

    # ── Read operations ───────────────────────────────────────────────────────

    def git_log(self, n: int = 10) -> list[dict]:
        """Return the last n commits that touched the definitions file.

        Returns a list of dicts with keys: sha, author, date, message
        """
        log_format = "%H|%ae|%ai|%s"   # sha|author_email|date_iso|subject
        raw_log = self._git(
            "log",
            f"-{n}",
            f"--format={log_format}",
            "--",
            str(self.definitions.relative_to(self.repo_root)),
        )
        entries = []
        for line in raw_log.splitlines():
            if not line.strip():
                continue
            parts = line.split("|", 3)
            if len(parts) == 4:
                entries.append({
                    "sha": parts[0],
                    "author": parts[1],
                    "date": parts[2],
                    "message": parts[3],
                })
        return entries
