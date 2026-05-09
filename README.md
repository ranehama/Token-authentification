# Mini Social Network — Token Security Demo

A tiny social network (users, posts, friends, private messages) built to
demonstrate a **predictable authentication token vulnerability** vs a
**secure random session-token** implementation.

## Stack
- Node.js + Express + EJS
- MySQL 8
- Docker + docker-compose

## Run

```bash
docker compose up --build
```

Open http://localhost:3000

The app waits for MySQL (healthcheck) before starting.

## Switching modes

Two ways:

1. **Env var** — edit `.env` or `docker-compose.yml`:
   ```
   MODE=vulnerable   # or: secure
   ```
   Then `docker compose up --build`.

2. **Admin page** — go to http://localhost:3000/admin and click the toggle button.
   Switching is instant — token generation **and** validation logic both swap.

## Features
- Register / Login / Logout
- Profile (id, username)
- Create + view posts
- Add friends
- Send + read private messages
- Token-based auth in cookies

## Demo endpoints
- `/dashboard` — shows your current token in plain text (demo only!)
- `/debug/token` — JSON inspector with notes on why it is (in)secure
- `/attack/simulate?user_id=1&window=120` — brute-force forgery attempt
- `/admin` — toggle auth mode

## The vulnerability (MODE=vulnerable)

```js
// token = base64(user_id + ":" + timestamp_seconds)
const token = Buffer.from(`${userId}:${ts}`).toString("base64");
```

Why insecure:
- **Predictable**: only ~86 400 possible values per user per day.
- **Not stored**: server trusts anything that decodes to a known user id.
- **No expiry, no signature, no integrity**.
- **Accepted via `?token=` URL param** → leaks via Referer / browser history / logs.
- Cookie is **not** HttpOnly → readable by any XSS payload.

Result: hit `/attack/simulate?user_id=2` — the server forges valid tokens
for user 2 in seconds, granting full access to their messages.

## The fix (MODE=secure)

```js
const token = crypto.randomBytes(32).toString("hex"); // 256 bits
await db.query(
  "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
  [token, userId, new Date(Date.now() + 60*60*1000)]
);
```

Why secure:
- **Unguessable**: 2²⁵⁶ search space.
- **Server-side validation**: token must exist in `sessions` AND not be expired.
- **1-hour expiry** → reduces reuse window.
- **HttpOnly + SameSite=strict cookie** → not readable by JS, not sent on cross-site requests.
- URL `?token=` is rejected.
- Logout deletes the row → token cannot be reused.

Run `/attack/simulate` in secure mode → 0 successful forgeries.

## Database
- `users(id, username, password)` — bcrypt-hashed
- `posts(id, user_id, content, created_at)`
- `friends(user_id, friend_id)`
- `messages(id, sender_id, receiver_id, content, created_at)`
- `sessions(token, user_id, expires_at)` — used in secure mode
- `auth_log(...)` — every login/register attempt is logged

MySQL config: `database=social_db`, `user=root`, `password=root`.

## Project layout

```
.
├── docker-compose.yml
├── Dockerfile
├── .env
├── package.json
└── app
    ├── server.js
    ├── config/  (db.js, mode.js, init.sql)
    ├── controllers/  (authController.js, socialController.js)
    ├── routes/  (index.js)
    └── views/   (login, register, dashboard, admin)
```

## Suggested demo script

1. `docker compose up --build`
2. Register two users: `alice` and `bob`.
3. Log in as `bob`, send a private message to `alice`.
4. Log in as `alice`, copy her token from the dashboard.
5. Visit `/attack/simulate?user_id=<alice_id>` while logged out — see successful forgeries.
6. Open `/admin`, switch to **Secure Mode**.
7. Re-login (old vulnerable token won't validate anymore).
8. Visit `/attack/simulate?user_id=<alice_id>` again — **0 successful forgeries**.
