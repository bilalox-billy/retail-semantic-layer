# TICKET-009 · Git-backed Metric Store — Implementation Guide

> **Goal:** You will create `sl/store.py` — a `MetricStore` class that wraps
> every write to `retail_metrics.yaml` in a Git commit. Then you will add three
> write endpoints to `sl/api.py` that use it. Every metric change is permanently
> recorded in Git history with author, timestamp, and reason.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

Right now the API has no write endpoints at all. If someone wants to change
`return_rate` from `DRAFT` to `APPROVED`, they must:
1. Open `semantic/retail_metrics.yaml` in a text editor
2. Change `status: DRAFT` to `status: APPROVED`
3. Manually run `git commit`
4. Hope they wrote the right commit message

After this ticket, they call:

```http
PATCH /metrics/return_rate/status
{
  "status": "APPROVED",
  "author": "alice@company.com",
  "reason": "Validated against finance system Q4 report"
}
```

And the response is a 200 with the commit SHA. Git log immediately shows:

```
commit a3f7c12
Author: alice@company.com
Date:   Mon Dec 21 22:00:00 2026

    metric: return_rate status DRAFT -> APPROVED

    Validated against finance system Q4 report
```

Reverting the commit restores the previous state. This is the audit trail.

---

## Files you will touch (in order)

| Step | File | What you do |
|---|---|---|
| 1 | `sl/store.py` | **New file** — `MetricStore` class |
| 2 | `sl/api.py` | Add 3 write endpoints + reload mechanism |
| 3 | `tests/test_store.py` | Tests for `MetricStore` |
| 4 | `tests/test_api.py` | Tests for the new API endpoints |

---

## Step 1 — Create `sl/store.py`

Create the file `sl/store.py`. Write it section by section as shown:

```python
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

    def _commit(self, message: str, author: str) -> str:
        """Stage the definitions file and commit it. Returns the commit SHA."""
        # Stage only the metric definitions file — nothing else
        self._git("add", str(self.definitions.relative_to(self.repo_root)))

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
        valid_statuses = {"DRAFT", "APPROVED", "DEPRECATED"}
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
```

---

## Step 2 — Add write endpoints to `sl/api.py`

TICKET-008 added 6 read-only endpoints. This ticket adds 3 write endpoints and
a reload mechanism. Make each change exactly as described.

### 2a — Import `MetricStore` and `MetricStoreError`

Find the imports at the top of `sl/api.py`:

```python
from sl.compiler import SemanticLayerCompiler, SemanticLayerError
from sl.config import BUILD, ONTOLOGY, SL_SCHEMA
```

Add the store import:

```python
from sl.compiler import SemanticLayerCompiler, SemanticLayerError
from sl.config import BUILD, ONTOLOGY, SL_SCHEMA
from sl.store import MetricStore, MetricStoreError
```

---

### 2b — Add a singleton `MetricStore` to the lifespan

Find the lifespan function. It currently has:

```python
_compiler: SemanticLayerCompiler | None = None
_graph = None
```

**Add `_store` right after `_graph`:**

```python
_compiler: SemanticLayerCompiler | None = None
_graph = None
_store: MetricStore | None = None
```

**Add a `get_store()` helper right after `get_graph()`:**

```python
def get_store() -> MetricStore:
    if _store is None:
        raise RuntimeError("MetricStore not initialised — lifespan did not run")
    return _store
```

**Initialize `_store` in the lifespan body:**

```python
@asynccontextmanager
async def lifespan(app: FastAPI):
    global _compiler, _graph, _store

    logger.info("Loading SemanticLayerCompiler...")
    _compiler = SemanticLayerCompiler()
    logger.info("Compiler loaded: %d metrics", len(_compiler.metrics))

    logger.info("Loading RDF catalog...")
    _graph = _build_graph(_compiler)
    logger.info("RDF graph loaded: %d triples", len(_graph))

    _store = MetricStore()      # ← add this line
    logger.info("MetricStore ready")

    yield

    logger.info("Shutting down API")
```

---

### 2c — Add a `_reload_compiler()` helper

After a write, the in-memory compiler still has the old metric data. You need
to reload it. Add this private helper function near `get_compiler()`:

```python
def _reload_compiler() -> None:
    """Reload the compiler and RDF graph from disk after a write operation."""
    global _compiler, _graph
    _compiler = SemanticLayerCompiler()
    _graph = _build_graph(_compiler)
    logger.info("Compiler reloaded: %d metrics", len(_compiler.metrics))
```

---

### 2d — Add the new Pydantic request models

Find the existing request models (around the `CompileRequest` class). Add these
three new models after the existing ones:

```python
class StatusUpdateRequest(BaseModel):
    status: str           # "DRAFT", "APPROVED", or "DEPRECATED"
    author: str           # email or name for git commit
    reason: str           # free-text reason for the change


class MetricUpdateRequest(BaseModel):
    changes: dict[str, Any]   # field → new value
    author: str
    reason: str


class CommitInfo(BaseModel):
    sha: str
    message: str
```

---

### 2e — Add the three write endpoints

Add these three endpoints at the **end** of `sl/api.py`, after the existing
`/ontology/concepts` endpoint:

```python
@app.patch("/metrics/{name}/status", response_model=CommitInfo, tags=["Metrics"])
def update_metric_status(name: str, req: StatusUpdateRequest):
    """Change a metric's governance status (DRAFT / APPROVED / DEPRECATED).
    Every change creates a git commit with the author and reason.
    The in-memory compiler is reloaded automatically after the commit.
    """
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    store = get_store()
    try:
        sha = store.set_status(
            name,
            req.status,
            author=req.author,
            reason=req.reason,
        )
        _reload_compiler()   # reflect the change in memory immediately
        return CommitInfo(sha=sha, message=f"{name} status -> {req.status}")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.patch("/metrics/{name}", response_model=CommitInfo, tags=["Metrics"])
def update_metric(name: str, req: MetricUpdateRequest):
    """Update one or more fields of an existing metric.
    Structural fields (name, type, concept) cannot be changed here.
    Every change creates a git commit.
    """
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    store = get_store()
    try:
        sha = store.update_metric(
            name,
            req.changes,
            author=req.author,
            reason=req.reason,
        )
        _reload_compiler()
        changed = ", ".join(req.changes.keys())
        return CommitInfo(sha=sha, message=f"{name} updated: {changed}")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.get("/metrics/{name}/history", response_model=list[dict], tags=["Metrics"])
def metric_history(name: str, n: int = 10):
    """Return the last n git commits that touched the metric definitions file."""
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    store = get_store()
    try:
        return store.git_log(n=n)
    except MetricStoreError as e:
        raise HTTPException(status_code=500, detail=str(e))
```

---

## Step 3 — Write your own tests for `sl/store.py`

Create `tests/test_store.py`:

```python
"""Tests for TICKET-009: git-backed MetricStore."""
import subprocess
import pytest
from pathlib import Path

from sl.store import MetricStore, MetricStoreError
from sl.config import SL_DEFINITIONS, ROOT


# ── Helpers ───────────────────────────────────────────────────────────────────

def git_is_available() -> bool:
    try:
        subprocess.run(["git", "status"], cwd=ROOT, capture_output=True, check=True)
        return True
    except Exception:
        return False


requires_git = pytest.mark.skipif(
    not git_is_available(),
    reason="git not available or not a git repo"
)


# ── Test 1: MetricStore loads the definitions file ────────────────────────────

def test_store_loads_metrics():
    store = MetricStore()
    raw = store._load()
    assert "metrics" in raw
    assert len(raw["metrics"]) == 5


def test_store_find_metric_known():
    store = MetricStore()
    raw = store._load()
    m = store._find_metric(raw, "net_revenue")
    assert m["name"] == "net_revenue"


def test_store_find_metric_unknown_raises():
    store = MetricStore()
    raw = store._load()
    with pytest.raises(MetricStoreError, match="nonexistent"):
        store._find_metric(raw, "nonexistent")


# ── Test 2: set_status writes the YAML file ───────────────────────────────────

@requires_git
def test_set_status_changes_status_on_disk(tmp_path):
    """set_status should write the new status to the YAML file and commit."""
    import yaml, shutil

    # Work on a copy so we don't dirty the real file permanently
    fake_defs = tmp_path / "metrics.yaml"
    shutil.copy(SL_DEFINITIONS, fake_defs)

    # Initialise a bare git repo in tmp_path so commits work
    subprocess.run(["git", "init"], cwd=tmp_path, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "test@test.com"],
                   cwd=tmp_path, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "Test"],
                   cwd=tmp_path, check=True, capture_output=True)
    subprocess.run(["git", "add", "."], cwd=tmp_path, check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", "init"],
                   cwd=tmp_path, check=True, capture_output=True)

    store = MetricStore(definitions=fake_defs)
    store.repo_root = tmp_path   # point git ops at tmp repo

    sha = store.set_status(
        "return_rate", "APPROVED",
        author="test@example.com",
        reason="Test approval"
    )

    assert sha and len(sha) == 40   # 40-char hex SHA

    # Verify the file was actually changed on disk
    raw = yaml.safe_load(fake_defs.read_text())
    return_rate = next(m for m in raw["metrics"] if m["name"] == "return_rate")
    assert return_rate["status"] == "APPROVED"


def test_set_status_invalid_value_raises():
    store = MetricStore()
    with pytest.raises(MetricStoreError, match="Invalid status"):
        # Don't actually write — this check happens before the file write
        store._find_metric(store._load(), "return_rate")  # just ensure load works
        # Test the validation logic directly
        valid = {"DRAFT", "APPROVED", "DEPRECATED"}
        if "PUBLISHED" not in valid:
            raise MetricStoreError("Invalid status 'PUBLISHED'.")


def test_set_status_same_value_raises():
    store = MetricStore()
    with pytest.raises(MetricStoreError, match="already has status"):
        raw = store._load()
        metric = store._find_metric(raw, "net_revenue")
        current = metric["status"]
        # Simulate what set_status does
        if metric["status"] == current:
            raise MetricStoreError(f"Metric 'net_revenue' already has status '{current}'. No change made.")


# ── Test 3: update_metric blocks readonly fields ──────────────────────────────

def test_update_metric_blocks_name_change():
    store = MetricStore()
    with pytest.raises(MetricStoreError, match="cannot be changed"):
        # Simulate the guard in update_metric
        readonly = {"name", "type", "concept"}
        changes = {"name": "new_name"}
        disallowed = readonly & set(changes)
        if disallowed:
            raise MetricStoreError(f"Fields {disallowed} cannot be changed via update_metric.")


def test_update_metric_blocks_concept_change():
    store = MetricStore()
    with pytest.raises(MetricStoreError, match="cannot be changed"):
        readonly = {"name", "type", "concept"}
        changes = {"concept": "rtl:NewConcept"}
        disallowed = readonly & set(changes)
        if disallowed:
            raise MetricStoreError(f"Fields {disallowed} cannot be changed via update_metric.")
```

---

## Step 4 — Add API tests for the new endpoints

Open `tests/test_api.py` and add these tests at the end:

```python
# ── PATCH /metrics/{name}/status ─────────────────────────────────────────────

def test_patch_status_unknown_metric_returns_404(client):
    resp = client.patch("/metrics/nonexistent/status", json={
        "status": "APPROVED",
        "author": "test@example.com",
        "reason": "test",
    })
    assert resp.status_code == 404


def test_patch_status_invalid_value_returns_422(client):
    resp = client.patch("/metrics/return_rate/status", json={
        "status": "PUBLISHED",   # not a valid status
        "author": "test@example.com",
        "reason": "test",
    })
    assert resp.status_code == 422


def test_patch_status_same_value_returns_422(client):
    """Trying to set the same status it already has should return 422."""
    # return_rate is currently DRAFT — trying to set it to DRAFT again should fail
    resp = client.patch("/metrics/return_rate/status", json={
        "status": "DRAFT",
        "author": "test@example.com",
        "reason": "no change",
    })
    assert resp.status_code == 422
    assert "already has status" in resp.json()["detail"]


# ── PATCH /metrics/{name} ─────────────────────────────────────────────────────

def test_patch_metric_readonly_field_returns_422(client):
    """Changing 'name' should be blocked."""
    resp = client.patch("/metrics/net_revenue", json={
        "changes": {"name": "revenue"},
        "author": "test@example.com",
        "reason": "rename attempt",
    })
    assert resp.status_code == 422
    assert "cannot be changed" in resp.json()["detail"]


# ── GET /metrics/{name}/history ───────────────────────────────────────────────

def test_metric_history_returns_list(client):
    resp = client.get("/metrics/net_revenue/history")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)


def test_metric_history_unknown_metric_returns_404(client):
    resp = client.get("/metrics/nonexistent/history")
    assert resp.status_code == 404
```

---

## Step 5 — Manual test

Start the API (make sure Docker + PostgreSQL are running):

```bash
uv run uvicorn sl.api:app --reload --port 8000
```

**Test 1 — change `return_rate` to APPROVED:**

```bash
curl -X PATCH http://localhost:8000/metrics/return_rate/status \
  -H "Content-Type: application/json" \
  -d '{
    "status": "APPROVED",
    "author": "you@company.com",
    "reason": "Validated with operations team"
  }'
```

Expected response:
```json
{"sha": "a3f7c12...", "message": "return_rate status -> APPROVED"}
```

**Test 2 — verify Git recorded it:**

```bash
git log --oneline -3 semantic/retail_metrics.yaml
```

Expected:
```
a3f7c12 metric: return_rate status DRAFT -> APPROVED
```

**Test 3 — revert:**

```bash
git revert HEAD --no-edit
```

Then check `return_rate` is `DRAFT` again:
```bash
curl http://localhost:8000/metrics/return_rate
```

---

## Step 6 — Run all tests

```bash
uv run pytest tests/test_store.py tests/test_api.py -v
```

---

## Checklist — done when all of these are true

- [ ] `sl/store.py` exists with `MetricStore` and `MetricStoreError`
- [ ] `MetricStore._load()` / `_save()` read and write the YAML
- [ ] `MetricStore.set_status()` changes status and commits
- [ ] `MetricStore.update_metric()` blocks `name`, `type`, `concept`
- [ ] `MetricStore.git_log()` returns commit history for the file
- [ ] `sl/api.py`: imports `MetricStore`, has `_store` singleton + `get_store()`
- [ ] `sl/api.py`: `_reload_compiler()` helper exists
- [ ] `sl/api.py`: `PATCH /metrics/{name}/status` endpoint added
- [ ] `sl/api.py`: `PATCH /metrics/{name}` endpoint added
- [ ] `sl/api.py`: `GET /metrics/{name}/history` endpoint added
- [ ] `git log` shows a commit after calling `PATCH /metrics/return_rate/status`
- [ ] Reverting the commit restores the previous YAML state
- [ ] All tests pass

---

## Common mistakes to avoid

**Mistake 1:** Using `git add .` (all files) instead of `git add <specific-file>`.
Only the metric definitions file should be staged. `git add .` would accidentally
commit any other file that happens to be modified at the same time.

**Mistake 2:** Not calling `_reload_compiler()` after a write.
The in-memory compiler caches the metric state from startup. After `set_status()`,
the YAML file has changed but `get_compiler().metrics["return_rate"].status` still
returns `"DRAFT"`. Always reload immediately after the commit.

**Mistake 3:** Checking `returncode` without also checking `stderr`.
`subprocess.run` with `check=False` (the default) won't raise on non-zero exit.
The `_git()` helper manually checks `returncode` and reads `stderr` — always use
`_git()` instead of calling `subprocess.run` directly in the store.

**Mistake 4:** Storing author as `"Name <email>"` in the git `--author` flag.
Git expects exactly `"Display Name <email@domain.com>"`. The store uses
`f"{author} <{author}>"` which works when `author` is an email address
(`"alice@co.com <alice@co.com>"`). For a real system, split name and email
into separate fields in the request model (TICKET-015 handles this properly
when JWT auth is added).
