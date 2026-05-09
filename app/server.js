require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");
const cookieParser = require("cookie-parser");
const { connectWithRetry, getPool } = require("./config/db");
const routes = require("./routes");
const { getMode } = require("./config/mode");

async function seedAdmin() {
  const bcrypt = require("bcryptjs");
  try {
    // Schema upgrades (safe to ignore failures if already applied)
    const safeAlters = [
      "ALTER TABLE users ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0",
      "ALTER TABLE posts ADD COLUMN media_url VARCHAR(500) NULL",
      "ALTER TABLE posts ADD COLUMN media_type VARCHAR(20) NULL",
    ];
    for (const sql of safeAlters) { await getPool().query(sql).catch(()=>{}); }
    await getPool().query(`CREATE TABLE IF NOT EXISTS likes (
      post_id INT NOT NULL, user_id INT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)`).catch(()=>{});
    await getPool().query(`CREATE TABLE IF NOT EXISTS comments (
      id INT AUTO_INCREMENT PRIMARY KEY, post_id INT NOT NULL, user_id INT NOT NULL,
      content TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)`).catch(()=>{});
    await getPool().query(`CREATE TABLE IF NOT EXISTS stories (
      id INT AUTO_INCREMENT PRIMARY KEY, user_id INT NOT NULL,
      media_url VARCHAR(500) NOT NULL, media_type VARCHAR(20) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)`).catch(()=>{});

    const [rows] = await getPool().query("SELECT id FROM users WHERE username = 'admin'");
    if (!rows.length) {
      const hash = await bcrypt.hash("admin123", 10);
      await getPool().query("INSERT INTO users (username, password, is_admin) VALUES (?, ?, 1)", ["admin", hash]);
      console.log("[SEED] Admin user created → username: admin / password: admin123");
    } else {
      await getPool().query("UPDATE users SET is_admin = 1 WHERE username = 'admin'");
    }
  } catch (e) { console.error("[SEED] Failed:", e.message); }
}

async function main() {
  await connectWithRetry();
  await seedAdmin();

  // Ensure uploads directory exists
  const uploadsDir = path.join(__dirname, "public", "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });

  const app = express();
  app.set("view engine", "ejs");
  app.set("views", path.join(__dirname, "views"));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use(cookieParser());
  app.use("/static", express.static(path.join(__dirname, "public")));
  app.use("/logo.png", express.static(path.join(__dirname, "views", "logo.png")));
  app.use((req, _res, next) => {
    console.log(`[${new Date().toISOString()}] [${getMode()}] ${req.method} ${req.url}`);
    next();
  });

  app.use("/", routes);

  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Mini Social running on :${port} in ${getMode().toUpperCase()} mode`);
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
