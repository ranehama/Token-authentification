const { getPool } = require("../config/db");


async function getUnread(db, userId) {
  try {
    const [[row]] = await db.query(
      "SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND is_read=0", [userId]
    );
    return row.n;
  } catch(e) { return 0; }
}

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

async function createNotification(db, { userId, fromUserId, type, postId = null, messageId = null }) {
  if (userId === fromUserId) return; // don't notify yourself
  try {
    await db.query(
      `INSERT INTO notifications (user_id, from_user_id, type, post_id, message_id)
       VALUES (?, ?, ?, ?, ?)`,
      [userId, fromUserId, type, postId, messageId]
    );
  } catch (e) {
    console.error("[notif]", e.message);
  }
}

exports.dashboard = async (req, res) => {
  const db = getPool();
  const posts = await fetchFeedPosts(db, req.user.id);
  const [friends] = await db.query(
    `SELECT u.id, u.username FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?`,
    [req.user.id]
  );
  const [users] = await db.query("SELECT id, username FROM users WHERE id <> ? AND is_admin = 0", [req.user.id]);
  const [stories] = await db.query(
    `SELECT s.*, u.username FROM stories s JOIN users u ON u.id = s.user_id
     WHERE s.created_at > (NOW() - INTERVAL 24 HOUR)
     ORDER BY s.created_at DESC LIMIT 30`
  );
  let unread = 0;
  try {
    const [[row]] = await db.query(
      "SELECT COUNT(*) AS unread FROM notifications WHERE user_id = ? AND is_read = 0",
      [req.user.id]
    );
    unread = row.unread;
  } catch (e) { /* table may not exist yet */ }
  res.render("dashboard", { user: req.user, posts, friends, users, stories, unreadNotifs: unread });
};

exports.profile = async (req, res) => {
  const db = getPool();
  const posts = await fetchFeedPosts(db, req.user.id, "WHERE p.user_id = ?", [req.user.id]);
  const [friends] = await db.query(
    `SELECT u.id, u.username FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?`,
    [req.user.id]
  );
  const unreadNotifs = await getUnread(db, req.user.id);
  res.render("profile", { user: req.user, posts, friends, unreadNotifs });
};

exports.friendsPage = async (req, res) => {
  const db = getPool();
  const q = (req.query.q || "").trim();
  const [friends] = await db.query(
    `SELECT u.id, u.username FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?`,
    [req.user.id]
  );
  const friendIds = new Set(friends.map((f) => f.id));

  // Get follow data
  await db.query(`CREATE TABLE IF NOT EXISTS follows (
    follower_id INT NOT NULL, following_id INT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (follower_id, following_id),
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
  )`).catch(() => {});
  const [followRows] = await db.query("SELECT following_id FROM follows WHERE follower_id=?", [req.user.id]);
  const followingIds = new Set(followRows.map(r => r.following_id));

  let allUsers;
  if (q) {
    [allUsers] = await db.query("SELECT id, username FROM users WHERE id <> ? AND is_admin = 0 AND username LIKE ? LIMIT 50", [req.user.id, `%${q}%`]);
  } else {
    [allUsers] = await db.query("SELECT id, username FROM users WHERE id <> ? AND is_admin = 0", [req.user.id]);
  }
  const suggestions = allUsers.filter((u) => !friendIds.has(u.id));
  const unreadNotifs = await getUnread(db, req.user.id);
  res.render("friends", { user: req.user, friends, suggestions, followingIds, q, unreadNotifs });
};

exports.messagesPage = async (req, res) => {
  const db = getPool();
  const q = (req.query.q || "").trim();
  let users;
  if (q) {
    [users] = await db.query("SELECT id, username FROM users WHERE id <> ? AND is_admin = 0 AND username LIKE ? LIMIT 50", [req.user.id, `%${q}%`]);
  } else {
    [users] = await db.query("SELECT id, username FROM users WHERE id <> ? AND is_admin = 0", [req.user.id]);
  }
  const peerId = parseInt(req.query.with, 10);
  let peer = null, conversation = [];
  if (peerId) {
    const [peerRow] = await db.query("SELECT id, username FROM users WHERE id=?", [peerId]);
    peer = peerRow[0] || null;
    if (peer) {
      const [msgs] = await db.query(
        `SELECT * FROM messages WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)
         ORDER BY created_at ASC LIMIT 200`,
        [req.user.id, peerId, peerId, req.user.id]
      );
      conversation = msgs;
    }
  }
  const unreadNotifs = await getUnread(db, req.user.id);
  res.render("messages", { user: req.user, users, peer, conversation, q, unreadNotifs });
};

exports.notificationsPage = async (req, res) => {
  const db = getPool();

  // Ensure notifications table exists (migration safety)
  await db.query(`CREATE TABLE IF NOT EXISTS notifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    from_user_id INT NOT NULL,
    type ENUM('like','comment','friend','message') NOT NULL,
    post_id INT NULL,
    message_id INT NULL,
    is_read TINYINT(1) NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE
  )`).catch(() => {});

  let rows = [];
  try {
    [rows] = await db.query(
      `SELECT n.id, n.type, n.is_read, n.created_at,
              n.from_user_id, n.post_id,
              u.username AS from_username,
              p.content  AS post_content
       FROM notifications n
       JOIN users u ON u.id = n.from_user_id
       LEFT JOIN posts p ON p.id = n.post_id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC
       LIMIT 50`,
      [req.user.id]
    );
  } catch (e) {
    console.error("[notif fetch]", e.message);
  }

  // Mark all as read
  await db.query("UPDATE notifications SET is_read = 1 WHERE user_id = ?", [req.user.id]).catch(() => {});

  const notifications = rows.map((n) => {
    let text = "", link = "/notifications";
    if (n.type === "like")         { text = "a aimé votre post"; link = n.post_id ? `/dashboard#post-${n.post_id}` : "/dashboard"; }
    else if (n.type === "comment") { text = "a commenté votre post"; link = n.post_id ? `/dashboard#post-${n.post_id}` : "/dashboard"; }
    else if (n.type === "friend")  { text = "vous a ajouté comme ami"; link = "/friends"; }
    else if (n.type === "follow")  { text = "vous suit maintenant"; link = "/friends"; }
    else if (n.type === "message") { text = "vous a envoyé un message"; link = `/messages?with=${n.from_user_id || ""}`; }
    return {
      from: n.from_username,
      text,
      link,
      type: n.type,
      created_at: n.created_at,
      postContent: n.post_content || null,
      is_read: n.is_read,
      from_user_id: n.from_user_id,
      post_id: n.post_id,
    };
  });

  res.render("notifications", { user: req.user, notifications, unreadNotifs: 0 });
};

function detectMediaType(file) {
  if (!file) return null;
  if (file.mimetype.startsWith("image/")) return "image";
  if (file.mimetype.startsWith("video/")) return "video";
  return null;
}

exports.createPost = async (req, res) => {
  if (req.user.is_admin) return res.redirect(req.get("Referer") || "/dashboard");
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
  if (req.user.is_admin) return res.redirect(req.get("Referer") || "/dashboard");
  const postId = parseInt(req.params.id, 10);
  const db = getPool();
  const [exists] = await db.query("SELECT 1 FROM likes WHERE post_id=? AND user_id=?", [postId, req.user.id]);
  if (exists.length) {
    await db.query("DELETE FROM likes WHERE post_id=? AND user_id=?", [postId, req.user.id]);
  } else {
    await db.query("INSERT IGNORE INTO likes (post_id, user_id) VALUES (?, ?)", [postId, req.user.id]);
    // Notify post owner
    const [[post]] = await db.query("SELECT user_id FROM posts WHERE id = ?", [postId]);
    if (post) await createNotification(db, { userId: post.user_id, fromUserId: req.user.id, type: "like", postId });
  }
  res.redirect(req.get("Referer") || "/dashboard");
};

exports.addComment = async (req, res) => {
  if (req.user.is_admin) return res.redirect(req.get("Referer") || "/dashboard");
  const postId = parseInt(req.params.id, 10);
  const content = (req.body.content || "").trim();
  if (content) {
    const db = getPool();
    await db.query("INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)",
      [postId, req.user.id, content]);
    const [[post]] = await db.query("SELECT user_id FROM posts WHERE id = ?", [postId]);
    if (post) await createNotification(db, { userId: post.user_id, fromUserId: req.user.id, type: "comment", postId });
  }
  res.redirect(req.get("Referer") || "/dashboard");
};

exports.createStory = async (req, res) => {
  if (req.user.is_admin) return res.redirect("/dashboard");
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
    [users] = await db.query("SELECT id, username FROM users WHERE username LIKE ? AND is_admin = 0 LIMIT 30", [like]);
    [posts] = await db.query(
      `SELECT p.id, p.content, p.created_at, u.username FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.content LIKE ? ORDER BY p.created_at DESC LIMIT 30`, [like]
    );
  }
  const db2 = getPool(); const unreadNotifs = await getUnread(db2, req.user.id);
  res.render("search", { user: req.user, q, users, posts, unreadNotifs });
};

exports.addFriend = async (req, res) => {
  if (req.user.is_admin) return res.redirect("back");
  const friendId = parseInt(req.body.friend_id, 10);
  if (!friendId || friendId === req.user.id) return res.redirect("back");
  const db = getPool();
  await db.query("INSERT IGNORE INTO friends (user_id, friend_id) VALUES (?, ?)",
    [req.user.id, friendId]);
  await createNotification(db, { userId: friendId, fromUserId: req.user.id, type: "friend" });
  res.redirect(req.get("Referer") || "/friends");
};

exports.sendMessage = async (req, res) => {
  if (req.user.is_admin) return res.redirect("/dashboard");
  const receiverId = parseInt(req.body.receiver_id, 10);
  const content = req.body.content || "";
  const db = getPool();
  const [r] = await db.query("INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)",
    [req.user.id, receiverId, content]);
  await createNotification(db, { userId: receiverId, fromUserId: req.user.id, type: "message", messageId: r.insertId });
  res.redirect(`/messages?with=${receiverId}`);
};

exports.toggleFollow = async (req, res) => {
  if (req.user.is_admin) return res.redirect(req.get("Referer") || "/friends");
  const targetId = parseInt(req.body.target_id, 10);
  if (!targetId || targetId === req.user.id) return res.redirect(req.get("Referer") || "/friends");
  const db = getPool();

  // Ensure follows table exists
  await db.query(`CREATE TABLE IF NOT EXISTS follows (
    follower_id INT NOT NULL,
    following_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (follower_id, following_id),
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
  )`).catch(() => {});

  const [exists] = await db.query(
    "SELECT 1 FROM follows WHERE follower_id=? AND following_id=?",
    [req.user.id, targetId]
  );
  if (exists.length) {
    await db.query("DELETE FROM follows WHERE follower_id=? AND following_id=?", [req.user.id, targetId]);
  } else {
    await db.query("INSERT IGNORE INTO follows (follower_id, following_id) VALUES (?, ?)", [req.user.id, targetId]);
    // Notify target — add 'follow' type safely
    try {
      await db.query(
        `INSERT INTO notifications (user_id, from_user_id, type) VALUES (?, ?, 'follow')`,
        [targetId, req.user.id]
      );
    } catch (e) { console.error("[follow notif]", e.message); }
  }
  res.redirect(req.get("Referer") || "/friends");
};
