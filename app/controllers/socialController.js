const { getPool } = require("../config/db");

async function fetchFeedPosts(db, viewerId, where = "", params = []) {
  const [posts] = await db.query(
    `SELECT p.*, u.username,
       (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
       (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
       EXISTS(SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked
     FROM posts p JOIN users u ON u.id = p.user_id
     ${where}
     ORDER BY p.created_at DESC LIMIT 50`,
    [viewerId, ...params]
  );
  if (!posts.length) return [];
  const ids = posts.map((p) => p.id);
  const [comments] = await db.query(
    `SELECT c.*, u.username FROM comments c JOIN users u ON u.id = c.user_id
     WHERE c.post_id IN (?) ORDER BY c.created_at ASC`,
    [ids]
  );
  const byPost = {};
  comments.forEach((c) => { (byPost[c.post_id] ||= []).push(c); });
  posts.forEach((p) => { p.comments = byPost[p.id] || []; });
  return posts;
}

exports.dashboard = async (req, res) => {
  const db = getPool();
  const posts = await fetchFeedPosts(db, req.user.id);
  const [friends] = await db.query(
    `SELECT u.id, u.username FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?`,
    [req.user.id]
  );
  const [users] = await db.query("SELECT id, username FROM users WHERE id <> ?", [req.user.id]);
  const [stories] = await db.query(
    `SELECT s.*, u.username FROM stories s JOIN users u ON u.id = s.user_id
     WHERE s.created_at > (NOW() - INTERVAL 24 HOUR)
     ORDER BY s.created_at DESC LIMIT 30`
  );
  res.render("dashboard", { user: req.user, posts, friends, users, stories });
};

exports.profile = async (req, res) => {
  const db = getPool();
  const posts = await fetchFeedPosts(db, req.user.id, "WHERE p.user_id = ?", [req.user.id]);
  const [friends] = await db.query(
    `SELECT u.id, u.username FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?`,
    [req.user.id]
  );
  res.render("profile", { user: req.user, posts, friends });
};

exports.friendsPage = async (req, res) => {
  const db = getPool();
  const [friends] = await db.query(
    `SELECT u.id, u.username FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?`,
    [req.user.id]
  );
  const friendIds = new Set(friends.map((f) => f.id));
  const [allUsers] = await db.query("SELECT id, username FROM users WHERE id <> ?", [req.user.id]);
  const suggestions = allUsers.filter((u) => !friendIds.has(u.id));
  res.render("friends", { user: req.user, friends, suggestions });
};

exports.messagesPage = async (req, res) => {
  const db = getPool();
  const [users] = await db.query("SELECT id, username FROM users WHERE id <> ?", [req.user.id]);
  const peerId = parseInt(req.query.with, 10);
  let peer = null, conversation = [];
  if (peerId) {
    peer = users.find((u) => u.id === peerId) || null;
    if (peer) {
      const [msgs] = await db.query(
        `SELECT * FROM messages WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)
         ORDER BY created_at ASC LIMIT 200`,
        [req.user.id, peerId, peerId, req.user.id]
      );
      conversation = msgs;
    }
  }
  res.render("messages", { user: req.user, users, peer, conversation });
};

exports.notificationsPage = async (req, res) => {
  const db = getPool();
  const [recent] = await db.query(
    `SELECT m.created_at, u.username AS from_user, m.content
     FROM messages m JOIN users u ON u.id = m.sender_id
     WHERE m.receiver_id = ? ORDER BY m.created_at DESC LIMIT 30`,
    [req.user.id]
  );
  const notifications = recent.map((r) => ({
    from: r.from_user, text: `sent you a message: "${r.content.slice(0, 60)}"`, created_at: r.created_at,
  }));
  res.render("notifications", { user: req.user, notifications });
};

function detectMediaType(file) {
  if (!file) return null;
  if (file.mimetype.startsWith("image/")) return "image";
  if (file.mimetype.startsWith("video/")) return "video";
  return null;
}

exports.createPost = async (req, res) => {
  const content = (req.body.content || "").trim();
  let mediaUrl = null, mediaType = null;
  if (req.file) {
    mediaUrl = "/static/uploads/" + req.file.filename;
    mediaType = detectMediaType(req.file);
  }
  if (!content && !mediaUrl) return res.redirect(req.get("Referer") || "/dashboard");
  await getPool().query(
    "INSERT INTO posts (user_id, content, media_url, media_type) VALUES (?, ?, ?, ?)",
    [req.user.id, content, mediaUrl, mediaType]
  );
  res.redirect(req.get("Referer") || "/dashboard");
};

exports.toggleLike = async (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const db = getPool();
  const [exists] = await db.query("SELECT 1 FROM likes WHERE post_id=? AND user_id=?", [postId, req.user.id]);
  if (exists.length) {
    await db.query("DELETE FROM likes WHERE post_id=? AND user_id=?", [postId, req.user.id]);
  } else {
    await db.query("INSERT IGNORE INTO likes (post_id, user_id) VALUES (?, ?)", [postId, req.user.id]);
  }
  res.redirect(req.get("Referer") || "/dashboard");
};

exports.addComment = async (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const content = (req.body.content || "").trim();
  if (content) {
    await getPool().query("INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)",
      [postId, req.user.id, content]);
  }
  res.redirect(req.get("Referer") || "/dashboard");
};

exports.createStory = async (req, res) => {
  if (!req.file) return res.redirect("/dashboard");
  const mediaType = detectMediaType(req.file);
  if (!mediaType) return res.redirect("/dashboard");
  await getPool().query(
    "INSERT INTO stories (user_id, media_url, media_type) VALUES (?, ?, ?)",
    [req.user.id, "/static/uploads/" + req.file.filename, mediaType]
  );
  res.redirect("/dashboard");
};

exports.search = async (req, res) => {
  const q = (req.query.q || "").trim();
  let users = [], posts = [];
  if (q) {
    const like = `%${q}%`;
    const db = getPool();
    [users] = await db.query("SELECT id, username FROM users WHERE username LIKE ? LIMIT 30", [like]);
    [posts] = await db.query(
      `SELECT p.id, p.content, p.created_at, u.username FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.content LIKE ? ORDER BY p.created_at DESC LIMIT 30`, [like]
    );
  }
  res.render("search", { user: req.user, q, users, posts });
};

exports.addFriend = async (req, res) => {
  const friendId = parseInt(req.body.friend_id, 10);
  if (!friendId || friendId === req.user.id) return res.redirect("back");
  await getPool().query("INSERT IGNORE INTO friends (user_id, friend_id) VALUES (?, ?)",
    [req.user.id, friendId]);
  res.redirect(req.get("Referer") || "/friends");
};

exports.sendMessage = async (req, res) => {
  const receiverId = parseInt(req.body.receiver_id, 10);
  const content = req.body.content || "";
  await getPool().query("INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)",
    [req.user.id, receiverId, content]);
  res.redirect(`/messages?with=${receiverId}`);
};
