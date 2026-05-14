/**
 * Authentication controller.
 *
 * VULNERABLE MODE
 * ---------------
 * Token = base64(user_id + ":" + timestamp_seconds)
 * - Predictable: an attacker who knows (or guesses) a victim's user_id can
 *   brute-force the timestamp (a small finite range — e.g. last 24h = 86400 values)
 *   and forge a valid cookie for ANY user.
 * - No server-side storage: the server simply trusts whatever decodes to a known user.
 * - No expiry, no rotation, no integrity (no HMAC / signature).
 * - Token also accepted from URL (?token=...) — leaks via Referer / logs.
 *
 * SECURE MODE
 * -----------
 * Token = crypto.randomBytes(32).toString("hex")  (256 bits of entropy)
 * - Stored in `sessions` table with expires_at (1 hour).
 * - Validated via DB lookup (cannot be forged without compromising the DB).
 * - HttpOnly + SameSite cookie (no JS access, no CSRF leak via URL).
 * - Cannot be predicted, brute-forced, or reused after expiry / logout.
 */
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { getPool } = require("../config/db");
const { getMode } = require("../config/mode");

const ONE_HOUR = 60 * 60 * 1000;

function generateVulnerableToken(userId) {
  // Predictable on purpose — DEMO ONLY.
  const ts = Math.floor(Date.now() / 1000);
  return Buffer.from(`${userId}:${ts}`).toString("base64");
}

function parseVulnerableToken(token) {
  try {
    // Must be valid base64 that decodes to exactly "digits:digits"
    const decoded = Buffer.from(token, "base64").toString("utf8");
    if (!/^\d+:\d+$/.test(decoded)) return null;
    const [userId, ts] = decoded.split(":");
    if (!userId || !ts) return null;
    const parsed = { userId: parseInt(userId, 10), ts: parseInt(ts, 10) };
    // Expiry check: token valid only within ±5 minutes of its timestamp
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - parsed.ts) > 300) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function generateSecureToken(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + ONE_HOUR);
  await getPool().query(
    "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
    [token, userId, expires]
  );
  return token;
}

async function logAuth(username, action, success, ip) {
  try {
    await getPool().query(
      "INSERT INTO auth_log (username, action, success, ip, mode) VALUES (?, ?, ?, ?, ?)",
      [username, action, success ? 1 : 0, ip, getMode()]
    );
  } catch (e) {
    console.error("[auth_log]", e.message);
  }
}

function setAuthCookie(res, token) {
  // In vulnerable mode we deliberately leave HttpOnly OFF to highlight
  // that the token is even more exposed (XSS can read it).
  if (getMode() === "secure") {
    res.cookie("token", token, {
      httpOnly: true,
      sameSite: "strict",
      maxAge: ONE_HOUR,
    });
  } else {
    res.cookie("token", token, { httpOnly: false, maxAge: ONE_HOUR });
  }
}

exports.register = async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).send("username & password required");
  try {
    const hash = await bcrypt.hash(password, 10);
    await getPool().query("INSERT INTO users (username, password) VALUES (?, ?)", [username, hash]);
    await logAuth(username, "register", true, req.ip);
    res.redirect("/login");
  } catch (e) {
    await logAuth(username, "register", false, req.ip);
    res.status(400).send("Registration failed: " + e.message);
  }
};

exports.login = async (req, res) => {
  const { username, password } = req.body;
  const [rows] = await getPool().query("SELECT * FROM users WHERE username = ?", [username]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password))) {
    await logAuth(username, "login", false, req.ip);
    return res.status(401).send("Invalid credentials. <a href='/login'>retry</a>");
  }
  const token =
    getMode() === "secure"
      ? await generateSecureToken(user.id)
      : generateVulnerableToken(user.id);
  setAuthCookie(res, token);
  await logAuth(username, "login", true, req.ip);
  res.redirect(user.is_admin ? "/admin" : "/dashboard");
};

exports.logout = async (req, res) => {
  const token = req.cookies.token;
  if (token && getMode() === "secure") {
    await getPool().query("DELETE FROM sessions WHERE token = ?", [token]);
  }
  res.clearCookie("token");
  res.redirect("/login");
};

// Middleware
exports.requireAuth = async (req, res, next) => {
  // Vulnerable mode also accepts ?token= in URL — another bad practice.
  const token =
    req.cookies.token ||
    (getMode() === "vulnerable" ? req.query.token : null);
  if (!token) return res.redirect("/login");

  if (getMode() === "vulnerable") {
    const parsed = parseVulnerableToken(token);
    if (!parsed) return res.redirect("/login");
    const [rows] = await getPool().query("SELECT id, username, is_admin FROM users WHERE id = ?", [
      parsed.userId,
    ]);
    if (!rows[0]) return res.redirect("/login");
    req.user = rows[0];
    req.token = token;
    return next();
  }

  // secure mode: DB lookup + expiry check
  const [rows] = await getPool().query(
    `SELECT u.id, u.username, u.is_admin FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > NOW()`,
    [token]
  );
  if (!rows[0]) {
    res.clearCookie("token");
    return res.redirect("/login");
  }
  req.user = rows[0];
  req.token = token;
  next();
};

exports.generateVulnerableToken = generateVulnerableToken;
exports.parseVulnerableToken = parseVulnerableToken;
