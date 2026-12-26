"""
TICKET-019: dbt integration connector.

``DbtConnector`` wraps dbt manifest parsing into the same class-based API
pattern used by ``CollibraConnector`` (TICKET-018).

Three modes
-----------
demo    — built-in retail demo manifest, no dbt project needed (default)
live    — reads from a real dbt project path / manifest.json on disk
offline — project path configured but manifest.json not found
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import yaml

from sl.config import BUILD, ROOT
from sl.import_dbt import (
    DEFAULT_OUTPUT,
    DEMO_MANIFEST_PATH,
    parse_manifest,
    validate_entities,
    write_entities_yaml,
)

# ── Data-classes (returned by connector methods) ──────────────────────────────


@dataclass
class DbtModel:
    """Summary of one dbt model / source as seen in the manifest."""

    name: str
    linkml_class: str
    description: str
    resource_type: str = "model"          # "model" | "source"
    materialized: str = "view"
    n_columns: int = 0
    n_joins: int = 0
    tags: list[str] = field(default_factory=list)


@dataclass
class DbtImportResult:
    """Result of importing one entity from dbt."""

    entity_name: str
    action: str           # "imported" | "simulated" | "skipped" | "failed"
    message: str
    timestamp: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )


# ── Connector ─────────────────────────────────────────────────────────────────


class DbtConnector:
    """Reads a dbt project/manifest and manages entity imports.

    Parameters
    ----------
    project_path:
        Path to a dbt project root.  ``target/manifest.json`` must exist.
    manifest_path:
        Direct path to a ``manifest.json`` (overrides *project_path*).
    output_path:
        Where to write ``entities_from_dbt.yaml``.
        Defaults to ``build/entities_from_dbt.yaml``.

    Modes
    -----
    ``demo``    — no path given *or* path not found → use built-in demo manifest
    ``live``    — manifest resolved and exists on disk
    ``offline`` — path given but manifest missing

    Attributes
    ----------
    mode : str
        One of "demo", "live", "offline".
    """

    def __init__(
        self,
        project_path: Optional[str] = None,
        manifest_path: Optional[str] = None,
        output_path: Path = DEFAULT_OUTPUT,
    ) -> None:
        self.output_path: Path = output_path
        self._manifest_path: Optional[Path] = None
        self._project_meta: dict = {}
        self._cached_models: list[DbtModel] = []
        self._loaded: bool = False

        # ── Resolve manifest path ────────────────────────────────────────────
        if manifest_path:
            p = Path(manifest_path)
            self._manifest_path = p if p.exists() else None
        elif project_path:
            p = Path(project_path) / "target" / "manifest.json"
            self._manifest_path = p if p.exists() else None

        # ── Determine mode ───────────────────────────────────────────────────
        if self._manifest_path and self._manifest_path != DEMO_MANIFEST_PATH:
            self.mode = "live"
        elif DEMO_MANIFEST_PATH.exists():
            self.mode = "demo"
            self._manifest_path = DEMO_MANIFEST_PATH
        else:
            self.mode = "offline"

    # ── Lazy loading ──────────────────────────────────────────────────────────

    def _ensure_loaded(self) -> None:
        if self._loaded or not self._manifest_path:
            return
        raw: dict = json.loads(self._manifest_path.read_text(encoding="utf-8"))
        self._project_meta = raw.get("metadata", {})
        self._cached_models = self._build_model_list(raw)
        self._loaded = True

    def _build_model_list(self, raw: dict) -> list[DbtModel]:
        from sl.import_dbt import to_camel, detect_joins  # local import to avoid cycles

        all_node_names: set[str] = {
            v["name"]
            for v in raw.get("nodes", {}).values()
            if v.get("resource_type") == "model"
        } | {
            v["name"]
            for v in raw.get("sources", {}).values()
        }

        models: list[DbtModel] = []

        for node in raw.get("nodes", {}).values():
            if node.get("resource_type") != "model":
                continue
            cols = node.get("columns", {})
            n_joins = len(detect_joins(node["name"], cols, all_node_names - {node["name"]}))
            models.append(DbtModel(
                name=node["name"],
                linkml_class=to_camel(node["name"]),
                description=node.get("description", f"dbt model: {node['name']}"),
                resource_type="model",
                materialized=node.get("config", {}).get("materialized", "view"),
                n_columns=len(cols),
                n_joins=n_joins,
                tags=node.get("tags", []),
            ))

        for src in raw.get("sources", {}).values():
            if src.get("resource_type") != "source":
                continue
            cols = src.get("columns", {})
            models.append(DbtModel(
                name=src["name"],
                linkml_class=to_camel(src["name"]),
                description=src.get("description", f"dbt source: {src['name']}"),
                resource_type="source",
                materialized="source",
                n_columns=len(cols),
                n_joins=0,
                tags=[],
            ))

        return sorted(models, key=lambda m: m.name)

    # ── Public API ────────────────────────────────────────────────────────────

    def get_all_models(self) -> list[DbtModel]:
        """Return all dbt models and sources available in the manifest."""
        self._ensure_loaded()
        return self._cached_models

    def status(self) -> dict:
        """Return a status dict summarising the connection and import state.

        Returns
        -------
        dict with keys:
            mode, manifest_path, project_name, dbt_version, models_available,
            output_file_exists, output_entity_count, output_last_modified.
        """
        self._ensure_loaded()

        output_exists = self.output_path.exists()
        output_mtime: Optional[str] = None
        output_entity_count = 0

        if output_exists:
            output_mtime = datetime.fromtimestamp(
                self.output_path.stat().st_mtime, tz=timezone.utc
            ).isoformat()
            try:
                data: dict = yaml.safe_load(self.output_path.read_text(encoding="utf-8"))
                output_entity_count = len(data.get("entities", []))
            except Exception:
                pass

        return {
            "mode":                 self.mode,
            "manifest_path":        str(self._manifest_path) if self._manifest_path else None,
            "project_name":         self._project_meta.get("project_name"),
            "dbt_version":          self._project_meta.get("dbt_version"),
            "models_available":     len(self._cached_models),
            "output_file_exists":   output_exists,
            "output_entity_count":  output_entity_count,
            "output_last_modified": output_mtime,
        }

    def import_entities(self) -> list[DbtImportResult]:
        """Parse the manifest and write ``entities_from_dbt.yaml``.

        In *demo* mode the write is **real** (the demo manifest is on disk) but
        the results are labelled ``"simulated"`` to signal they come from demo data.

        Returns
        -------
        List of ``DbtImportResult`` objects — one per entity imported.
        """
        if not self._manifest_path:
            return [DbtImportResult(
                entity_name="*",
                action="failed",
                message=(
                    "No dbt manifest available. "
                    "Set DBT_PROJECT_PATH or run with --demo."
                ),
            )]

        self._ensure_loaded()
        entities, metadata = parse_manifest(self._manifest_path)
        errors = validate_entities(entities)

        if errors:
            return [DbtImportResult(
                entity_name="*",
                action="failed",
                message=f"Validation failed: {'; '.join(errors)}",
            )]

        write_entities_yaml(entities, metadata, self.output_path)
        # Invalidate the in-memory cache so the next status() call reflects the write
        self._loaded = False

        action = "imported" if self.mode == "live" else "simulated"
        return [
            DbtImportResult(
                entity_name=e["name"],
                action=action,
                message=(
                    f"{to_camel_simple(e['name'])} — "
                    f"{e.get('dbt_column_count', 0)} cols, "
                    f"{len(e.get('joins', []))} joins"
                ),
            )
            for e in entities
        ]

    def get_imported_entities(self) -> list[dict]:
        """Return the entity list from the on-disk ``entities_from_dbt.yaml``.

        Returns an empty list if the file does not exist or cannot be parsed.
        """
        if not self.output_path.exists():
            return []
        try:
            data: dict = yaml.safe_load(self.output_path.read_text(encoding="utf-8"))
            return data.get("entities", [])
        except Exception:
            return []

    def remove_entities_file(self) -> bool:
        """Delete ``entities_from_dbt.yaml`` if it exists. Returns True on success."""
        if self.output_path.exists():
            self.output_path.unlink()
            return True
        return False


# ── Internal helper ───────────────────────────────────────────────────────────

def to_camel_simple(name: str) -> str:
    return "".join(w.capitalize() for w in name.split("_"))
