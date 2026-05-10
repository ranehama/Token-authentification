const express = require("express");
const path = require("path");
const multer = require("multer");
const router = express.Router();
const auth = require("../controllers/authController");
const social = require("../controllers/socialController");
const { getMode, setMode } = require("../config/mode");
const { getPool } = require("../config/db");

// Multer config: store uploads in app/public/uploads
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, path.join(__dirname, "..", "public", "uploads")),
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    cb(null, Date.now() + "_" + Math.round(Math.random() * 1e9) + "_" + safe);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 30 * 1024 * 1024 }, // 30MB
  fileFilter: (_req, file, cb) => {
    if (/^(image|video)\//.test(file.mimetype)) cb(null, true);
    else cb(null, false);
  },
});

router.get("/", (req, res) => res.redirect("/login"));

// Dev panel — no auth required, standalone mode switcher
router.get("/devpanel", (req, res) => res.render("devpanel", { mode: getMode() }));
router.post("/devpanel/switch", (req, res) => {
  const next = getMode() === "secure" ? "vulnerable" : "secure";
  setMode(next);
  res.redirect("/devpanel");
});

router.get("/register", (req, res) => res.render("register", { mode: getMode() }));
router.post("/register", auth.register);

router.get("/login", (req, res) => res.render("login", { mode: getMode() }));
router.post("/login", auth.login);
router.get("/logout", auth.logout);

router.get("/dashboard", auth.requireAuth, social.dashboard);
router.get("/profile", auth.requireAuth, social.profile);
router.get("/friends", auth.requireAuth, social.friendsPage);
router.get("/messages", auth.requireAuth, social.messagesPage);
router.get("/notifications", auth.requireAuth, social.notificationsPage);
router.get("/search", auth.requireAuth, social.search);

router.post("/posts", auth.requireAuth, upload.single("media"), social.createPost);
router.post("/posts/:id/like", auth.requireAuth, social.toggleLike);
router.post("/posts/:id/comment", auth.requireAuth, social.addComment);
router.post("/stories", auth.requireAuth, upload.single("media"), social.createStory);

router.post("/friends", auth.requireAuth, social.addFriend);
router.post("/follow", auth.requireAuth, social.toggleFollow);
router.post("/messages", auth.requireAuth, social.sendMessage);

// Admin-only middleware
async function requireAdmin(req, res, next) {
  if (!req.user) return res.redirect("/login");
  const [rows] = await getPool().query("SELECT is_admin FROM users WHERE id = ?", [req.user.id]);
  if (!rows.length || !rows[0].is_admin) return res.status(403).send("Forbidden — admin only");
  next();
}

router.get("/admin", auth.requireAuth, requireAdmin, async (req, res) => {
  const db = getPool();
  const [users] = await db.query(
    `SELECT u.id, u.username, u.is_admin,
            COUNT(p.id) AS post_count
     FROM users u
     LEFT JOIN posts p ON p.user_id = u.id
     GROUP BY u.id ORDER BY u.id ASC`
  );
  const [[stats]] = await db.query(
    `SELECT
       (SELECT COUNT(*) FROM users) AS users,
       (SELECT COUNT(*) FROM posts) AS posts,
       (SELECT COUNT(*) FROM likes) AS likes,
       (SELECT COUNT(*) FROM messages) AS messages`
  );
  res.render("admin", { mode: getMode(), user: req.user, users, stats });
});

router.post("/admin/mode", auth.requireAuth, requireAdmin, (req, res) => {
  const next = getMode() === "secure" ? "vulnerable" : "secure";
  setMode(next);
  res.redirect("/admin");
});

router.post("/admin/users/:id/delete", auth.requireAuth, requireAdmin, async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (userId === req.user.id) return res.redirect("/admin"); // can't delete yourself
  const db = getPool();
  const [[target]] = await db.query("SELECT is_admin FROM users WHERE id = ?", [userId]);
  if (target && !target.is_admin) {
    await db.query("DELETE FROM users WHERE id = ?", [userId]);
  }
  res.redirect("/admin");
});

module.exports = router;
