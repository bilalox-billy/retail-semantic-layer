# TICKET-015 · Role-Based Access Control (RBAC)

> **Milestone 5 — Enterprise Governance**
> Adds JWT authentication and role enforcement to every write endpoint,
> and surfaces the user identity in the React UI.

---

## What Was Built

### 1. `sl/auth.py` — Backend Auth Module

This is the single source of truth for all auth logic.

#### Demo Users

```python
DEMO_USERS = {
    "alice": { "password": "alice123", "role": "analyst",      ... },
    "bob":   { "password": "bob123",   "role": "metric_owner", ... },
    "carol": { "password": "carol123", "role": "data_steward", ... },
    "admin": { "password": "admin123", "role": "admin",        ... },
}
```

In production, replace this dict with a real identity provider call
(LDAP bind, OAuth2 token introspection, Okta API, etc.).

#### Role Hierarchy

```
analyst (1) < metric_owner (2) < data_steward (3) < admin (4)
```

A user with rank ≥ the required rank is allowed through.
This means an `admin` can do everything a `data_steward` can.

#### `create_token(username, password) → dict`

Validates credentials, signs a JWT with `HS256`, returns:
```json
{
  "access_token": "eyJ...",
  "token_type":   "bearer",
  "role":         "data_steward",
  "name":         "Carol Davis",
  "expires_in":   28800
}
```

#### `require_role(*roles)` — FastAPI Dependency Factory

```python
# Any of these roles (or higher) may call this endpoint:
@app.post("/metrics/{name}/approve")
def approve(name: str, _user=Depends(require_role("data_steward", "admin"))):
    ...
```

Under the hood it reads the `Authorization: Bearer <token>` header,
decodes the JWT, and checks the role rank.
Returns `HTTP 401` if no token, `HTTP 403` if the role is too low.

---

### 2. New API Endpoints

| Method | Path | Auth required | Description |
|--------|------|---------------|-------------|
| `POST` | `/auth/token` | Public | Exchange credentials for JWT |
| `GET`  | `/auth/me`    | Any valid token | Returns your profile + role |
| `GET`  | `/auth/roles` | Public | Lists all roles + descriptions |
| `GET`  | `/auth/demo-users` | Public | Lists demo accounts (no passwords) |

#### Try it in the terminal

```bash
# 1. Get a token
curl -s -X POST http://localhost:8001/auth/token \
  -H "Content-Type: application/json" \
  -d '{"username":"carol","password":"carol123"}' | python -m json.tool

# 2. Use it
TOKEN="<paste access_token here>"

# As carol (data_steward) — should work
curl -s -X POST http://localhost:8001/metrics/return_rate/approve \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"steward":"carol@demo.com","reason":"Validated SQL"}' | python -m json.tool

# As alice (analyst) — should return HTTP 403
ALICE_TOKEN=$(curl -s -X POST http://localhost:8001/auth/token \
  -H "Content-Type: application/json" \
  -d '{"username":"alice","password":"alice123"}' | python -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

curl -s -o /dev/null -w "%{http_code}" \
  -X POST http://localhost:8001/metrics/return_rate/approve \
  -H "Authorization: Bearer $ALICE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"steward":"alice@demo.com","reason":"Should fail"}'
# → 403
```

---

### 3. Protected Endpoints (Role Gates)

| Endpoint | Minimum role |
|----------|-------------|
| `POST /metrics` | `metric_owner` |
| `PATCH /metrics/{name}` | `metric_owner` |
| `PATCH /metrics/{name}/status` | `metric_owner` |
| `POST /metrics/{name}/submit` | `metric_owner` |
| `POST /metrics/{name}/approve` | `data_steward` |
| `POST /metrics/{name}/reject` | `data_steward` |
| `GET /approval-queue` | `data_steward` |

**Read endpoints remain public** — no token is needed to browse metrics,
run queries against APPROVED metrics, or view the governance dashboard.

---

### 4. `ui/src/api.js` — Authenticated Fetch Wrapper

All write operations in the UI import `apiFetch` instead of plain `fetch`:

```js
import { apiFetch } from '../api.js'

// Token is read from localStorage automatically
const resp = await apiFetch('/api/metrics/return_rate/submit', {
  method: 'POST',
  body: JSON.stringify({ author, reason }),
})
```

Key behaviours:
- Reads `Authorization: Bearer <token>` from `localStorage` automatically
- On `401`: clears the token, fires `window.dispatchEvent(new CustomEvent('sl:auth-expired'))`
- On `403`: throws with the backend's `detail` message

Helper functions also exported:
```js
hasRole(user, 'data_steward', 'admin')  // → boolean
getStoredUser()                          // → { username, name, role, avatar }
clearAuth()                              // → logs out
```

---

### 5. `ui/src/components/LoginModal.jsx` — Login Screen

Shown as a full-screen overlay when no token is in `localStorage`.

**Two tabs:**
- **⚡ Quick Sign-In** — click any demo user card to log in instantly
- **🔑 Manual** — type username + password manually

After login, the JWT is stored in `localStorage` and the overlay disappears.

---

### 6. `ui/src/App.jsx` — Auth State & Role-Gated UI

#### Auth state initialisation

```js
const [user, setUser] = useState(() => getStoredUser())  // restore from localStorage

useEffect(() => {
  if (!getToken()) setShowLogin(true)   // force login if no token
}, [])
```

#### Listening for token expiry

```js
window.addEventListener('sl:auth-expired', () => {
  setUser(null)
  setShowLogin(true)
})
```

#### Role-gated elements

```jsx
// Approvals nav only shown to data stewards and admins
{hasRole(user, 'data_steward', 'admin') && (
  <button onClick={goApprovals}>Approvals {pendingCount > 0 && <Badge />}</button>
)}

// + New Metric only for owners and above
{view === 'registry' && hasRole(user, 'metric_owner', 'data_steward', 'admin') && (
  <button onClick={() => setView('new')}>+ New Metric</button>
)}
```

#### User Pill (top-right)

Clicking the user pill in the nav opens a dropdown showing:
- Name + email + avatar
- Permission checklist (✓ / ✕ for each action)
- **Sign Out** button

---

## Dependency Added

```toml
# pyproject.toml
[project.dependencies]
"PyJWT>=2.8.0"
```

Install with:
```bash
uv sync
# or
uv add PyJWT
```

---

## Security Notes for Production

| What we did (demo) | What to do in production |
|--------------------|--------------------------|
| Hardcoded passwords in `DEMO_USERS` dict | Query LDAP / Okta / Azure AD |
| `SECRET_KEY = "dev-secret-change-me"` | Set `SL_JWT_SECRET` env var from secrets manager |
| Passwords stored in plain text | Use `bcrypt` / `argon2` with `passlib` |
| No token refresh | Add a `POST /auth/refresh` endpoint with refresh tokens |
| `allow_origins=["*"]` in CORS | Restrict to your app domain |
| No token revocation | Add a Redis-backed denylist for logout |

---

## How the Full Flow Works

```
User opens app
  ↓
No token in localStorage?
  ↓ yes
LoginModal shown (full screen)
  ↓ user clicks "carol" card
POST /auth/token { username: "carol", password: "carol123" }
  ↓ 200 OK
{ access_token: "eyJ...", role: "data_steward", ... }
  ↓
saveAuth() → localStorage
App renders with user = { name: "Carol Davis", role: "data_steward" }
  ↓
Approvals nav item appears (data_steward role)
Carol opens Approvals → GET /approval-queue (Authorization: Bearer eyJ...)
  ↓ 200 OK (token valid, role passes gate)
Carol approves a metric → POST /metrics/return_rate/approve
  ↓ 200 OK → git commit recorded
  ↓
Token expires after 8h
Next write call → apiFetch → 401 → sl:auth-expired event
LoginModal shown again
```

---

## Running the App with Auth

```bash
# Terminal 1 — API
SL_JWT_SECRET=my-strong-secret uv run uvicorn sl.api:app --reload --port 8001

# Terminal 2 — UI
cd ui && npm run dev
```

Open http://localhost:3000 — you'll see the login screen first.

| Username | Password   | What they can do |
|----------|------------|-----------------|
| alice    | alice123   | View metrics, run queries (APPROVED only) |
| bob      | bob123     | Create/edit metrics, submit for review |
| carol    | carol123   | Everything bob can do + approve/reject |
| admin    | admin123   | Full access |
