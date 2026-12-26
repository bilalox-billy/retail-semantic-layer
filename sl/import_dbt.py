"""
TICKET-019: dbt integration — import CLI.

Parses a dbt ``manifest.json`` and writes an ``entities_from_dbt.yaml`` file
that the SemanticLayerCompiler merges at startup alongside hand-written entities.

Usage
-----
    # Use the built-in demo manifest (no dbt project needed)
    python -m sl.import_dbt --demo

    # Import from a real dbt project (must have run `dbt compile` first)
    python -m sl.import_dbt --project path/to/my_dbt_project

    # Point directly at a manifest.json
    python -m sl.import_dbt --manifest path/to/manifest.json

    # Inspect without writing
    python -m sl.import_dbt --demo --dry-run

Output: build/entities_from_dbt.yaml  (overridable with --output)
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import yaml

from sl.config import BUILD, ROOT

# ── Paths ─────────────────────────────────────────────────────────────────────

DEMO_MANIFEST_PATH: Path = ROOT / "data" / "demo_dbt_manifest.json"
DEFAULT_OUTPUT: Path = BUILD / "entities_from_dbt.yaml"


# ── Helpers ───────────────────────────────────────────────────────────────────

def to_camel(name: str) -> str:
    """Convert snake_case model name to CamelCase LinkML class name.

    Examples
    --------
    >>> to_camel("orders")
    'Orders'
    >>> to_camel("order_items")
    'OrderItems'
    >>> to_camel("stg_customers")
    'StagingCustomers'  # 'stg' prefix expanded
    """
    # Expand common dbt prefixes
    _PREFIX_MAP = {"stg": "Staging", "fct": "Fact", "dim": "Dimension", "int": "Intermediate"}
    parts = name.split("_")
    if parts and parts[0] in _PREFIX_MAP:
        return _PREFIX_MAP[parts[0]] + "".join(w.capitalize() for w in parts[1:])
    return "".join(w.capitalize() for w in parts)


_DBT_PREFIXES = ("stg_", "fct_", "dim_", "int_", "rpt_", "mart_", "base_")


def _stem_lookup(all_model_names: set[str]) -> dict[str, str]:
    """Build a dict of stem → full_model_name for FK resolution.

    Example: {"customers": "stg_customers", "orders": "stg_orders", ...}

    For models without a dbt prefix (e.g. ``raw_orders``) the name is also
    indexed as-is so both ``order_id → stg_orders`` and
    ``order_id → orders`` can be resolved.
    """
    lookup: dict[str, str] = {}
    for name in all_model_names:
        # Index the full name
        lookup.setdefault(name, name)
        # Also index after stripping a known prefix
        for prefix in _DBT_PREFIXES:
            if name.startswith(prefix):
                stem = name[len(prefix):]
                lookup.setdefault(stem, name)   # first match wins
    return lookup


def detect_joins(model_name: str, columns: dict, all_model_names: set[str]) -> list[dict]:
    """Infer FK joins from ``*_id`` column naming conventions.

    For every column ``<stem>_id`` where ``<stem>`` (or ``stg_<stem>``,
    ``dim_<stem>``, etc.) is a known model name, emit a ``MANY_TO_ONE``
    join declaration.

    Args:
        model_name:      The current model (to avoid self-references).
        columns:         Dict of column_name → column metadata from manifest.
        all_model_names: Set of all model names in the manifest.

    Returns:
        List of join dicts, each with keys: to_entity, from_column,
        to_column, cardinality.
    """
    # Build a stem → model lookup so "customer_id" resolves to "stg_customers"
    stem_map = _stem_lookup(all_model_names)

    joins: list[dict] = []
    seen_targets: set[str] = set()

    for col_name in columns:
        if not col_name.endswith("_id"):
            continue
        stem = col_name[:-3]  # strip '_id'

        # Skip the model's own PK (e.g. "order_id" on "stg_orders")
        own_stem = model_name
        for prefix in _DBT_PREFIXES:
            if model_name.startswith(prefix):
                own_stem = model_name[len(prefix):]
                break
        if stem == own_stem or stem == model_name:
            continue

        # Try exact stem, then common pluralisations (customer→customers, order→orders)
        target = (
            stem_map.get(stem)
            or stem_map.get(stem + "s")       # singular → plural  (customer → customers)
            or stem_map.get(stem + "es")      # e.g. address → addresses
            or (stem_map.get(stem[:-1]) if stem.endswith("s") else None)   # plural → singular
        )
        if not target or target == model_name:
            continue
        if target in seen_targets:
            continue

        seen_targets.add(target)
        joins.append({
            "to_entity":   target,
            "from_column": col_name,
            "to_column":   col_name,       # conservative: same column name on both sides
            "cardinality": "MANY_TO_ONE",
        })

    return joins


# ── Core parser ───────────────────────────────────────────────────────────────

def parse_manifest(manifest_path: Path) -> tuple[list[dict], dict]:
    """Parse a dbt ``manifest.json`` and return ``(entities, metadata)``.

    ``entities`` is a list of entity dicts ready to write to YAML.
    ``metadata`` is the manifest metadata block (dbt_version, project_name, …).

    Args:
        manifest_path: Absolute path to the dbt manifest.json.

    Returns:
        Tuple of (entities_list, metadata_dict).
    """
    raw: dict = json.loads(manifest_path.read_text(encoding="utf-8"))
    metadata: dict = raw.get("metadata", {})

    # ── Collect models ──────────────────────────────────────────────────────
    model_nodes: dict[str, dict] = {
        v["name"]: v
        for v in raw.get("nodes", {}).values()
        if v.get("resource_type") == "model"
    }

    # ── Collect sources ──────────────────────────────────────────────────────
    source_nodes: dict[str, dict] = {
        v["name"]: v
        for v in raw.get("sources", {}).values()
        if v.get("resource_type") == "source"
    }

    all_names: set[str] = set(model_nodes) | set(source_nodes)
    entities: list[dict] = []

    for name, node in sorted({**model_nodes, **source_nodes}.items()):
        columns: dict = node.get("columns", {})
        joins: list[dict] = detect_joins(name, columns, all_names - {name})

        entity: dict = {
            "name":        name,
            "linkml_class": to_camel(name),
            "description": node.get("description") or f"Imported from dbt: {name}",
        }

        # Preserve materialization and tags as optional metadata
        config = node.get("config", {})
        if config.get("materialized"):
            entity["dbt_materialized"] = config["materialized"]
        if node.get("tags"):
            entity["dbt_tags"] = node["tags"]

        # Store column count for informational purposes
        entity["dbt_column_count"] = len(columns)

        if joins:
            entity["joins"] = joins

        entities.append(entity)

    return entities, metadata


# ── Validation ────────────────────────────────────────────────────────────────

def validate_entities(entities: list[dict]) -> list[str]:
    """Lightweight structural validation — returns a list of error messages.

    Checks required fields and join completeness. Does not perform
    LinkML schema validation (that runs when the compiler loads the file).
    """
    errors: list[str] = []
    seen: set[str] = set()
    valid_cardinalities = {"MANY_TO_ONE", "ONE_TO_ONE"}

    for e in entities:
        name = e.get("name")
        if not name:
            errors.append("Entity missing required 'name' field")
            continue

        if name in seen:
            errors.append(f"Duplicate entity name: '{name}'")
        seen.add(name)

        if not e.get("linkml_class"):
            errors.append(f"Entity '{name}' missing required 'linkml_class' field")

        for j in e.get("joins", []):
            for req in ("to_entity", "from_column", "to_column", "cardinality"):
                if req not in j:
                    errors.append(
                        f"Entity '{name}': join to '{j.get('to_entity', '?')}' "
                        f"is missing required field '{req}'"
                    )
            cardinality = j.get("cardinality")
            if cardinality and cardinality not in valid_cardinalities:
                errors.append(
                    f"Entity '{name}': join cardinality '{cardinality}' is not valid. "
                    f"Use one of: {sorted(valid_cardinalities)}"
                )

    return errors


# ── Writer ────────────────────────────────────────────────────────────────────

def write_entities_yaml(
    entities: list[dict],
    metadata: dict,
    output_path: Path,
) -> None:
    """Serialise entities to YAML and write to *output_path*.

    The file is **not** a full SemanticLayer document — it only contains the
    ``entities`` list plus generation metadata.  The compiler reads it
    separately and merges the entities into its own registry.

    Args:
        entities:    Validated entity dicts.
        metadata:    dbt manifest metadata block.
        output_path: Destination file path; parent directories are created.
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)

    doc = {
        "# source":    "auto-generated by sl.import_dbt — do not edit by hand",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dbt_version":  metadata.get("dbt_version", "unknown"),
        "dbt_project":  metadata.get("project_name", "unknown"),
        "entity_count": len(entities),
        "entities":     entities,
    }

    output_path.write_text(
        yaml.dump(doc, allow_unicode=True, sort_keys=False, default_flow_style=False),
        encoding="utf-8",
    )


# ── CLI entry-point ───────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        prog="python -m sl.import_dbt",
        description="Import dbt models as semantic layer entity declarations.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument(
        "--project", type=Path, metavar="PATH",
        help="Path to dbt project root (expects target/manifest.json inside).",
    )
    source.add_argument(
        "--manifest", type=Path, metavar="PATH",
        help="Direct path to a dbt manifest.json file.",
    )
    source.add_argument(
        "--demo", action="store_true",
        help="Use the built-in retail demo manifest (no dbt project needed).",
    )
    parser.add_argument(
        "--output", type=Path, default=DEFAULT_OUTPUT, metavar="PATH",
        help=f"Output YAML path (default: {DEFAULT_OUTPUT}).",
    )
    parser.add_argument(
        "--dry-run", action="store_true",
        help="Print the generated YAML to stdout without writing to disk.",
    )
    args = parser.parse_args()

    # ── Resolve manifest path ───────────────────────────────────────────────
    if args.demo:
        manifest_path = DEMO_MANIFEST_PATH
        if not manifest_path.exists():
            print(f"ERROR: Demo manifest not found at {manifest_path}", file=sys.stderr)
            sys.exit(1)
        print(f"[demo] Using built-in manifest: {manifest_path}")
    elif args.manifest:
        manifest_path = args.manifest
        if not manifest_path.exists():
            print(f"ERROR: Manifest file not found: {manifest_path}", file=sys.stderr)
            sys.exit(1)
    else:
        manifest_path = args.project / "target" / "manifest.json"
        if not manifest_path.exists():
            print(
                f"ERROR: manifest.json not found at {manifest_path}\n"
                "       Run 'dbt compile' or 'dbt run' in your dbt project first "
                "to generate it.",
                file=sys.stderr,
            )
            sys.exit(1)

    # ── Parse ───────────────────────────────────────────────────────────────
    print(f"Parsing: {manifest_path}")
    entities, metadata = parse_manifest(manifest_path)

    if metadata.get("project_name"):
        print(f"dbt project : {metadata['project_name']}  (dbt {metadata.get('dbt_version', '?')})")
    print(f"Models found: {len(entities)}  — {', '.join(e['name'] for e in entities)}")

    # ── Validate ────────────────────────────────────────────────────────────
    errors = validate_entities(entities)
    if errors:
        print("\nValidation errors:", file=sys.stderr)
        for err in errors:
            print(f"  ✕ {err}", file=sys.stderr)
        sys.exit(1)

    total_joins = sum(len(e.get("joins", [])) for e in entities)
    print(f"Validation   : ✓  ({len(entities)} entities, {total_joins} inferred joins)")

    # ── Output ──────────────────────────────────────────────────────────────
    if args.dry_run:
        print("\n─── DRY RUN ─── (not writing to disk)\n")
        print(yaml.dump({"entities": entities}, allow_unicode=True, sort_keys=False))
        return

    write_entities_yaml(entities, metadata, args.output)
    print(f"Written to   : {args.output}")
    print()
    print("Next steps:")
    print("  1. Review the generated file and adjust joins if needed.")
    print("  2. Restart the API: uv run uvicorn sl.api:app --reload --port 8001")
    print("  3. The new entities are now available for measure/metric definitions.")
    print("  4. Check /api/integrations/dbt/entities for the merged entity list.")


if __name__ == "__main__":
    main()
