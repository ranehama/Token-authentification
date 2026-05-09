const mysql = require("mysql2/promise");

let pool;

async function connectWithRetry(retries = 30) {
  for (let i = 0; i < retries; i++) {
    try {
      pool = mysql.createPool({
        host: process.env.DB_HOST || "mysql",
        port: process.env.DB_PORT || 3306,
        user: process.env.DB_USER || "root",
        password: process.env.DB_PASSWORD || "root",
        database: process.env.DB_NAME || "social_db",
        waitForConnections: true,
        connectionLimit: 10,
      });
      await pool.query("SELECT 1");
      console.log("[DB] Connected to MySQL");
      return pool;
    } catch (e) {
      console.log(`[DB] Waiting for MySQL... (${i + 1}/${retries}) ${e.code || e.message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error("Could not connect to MySQL");
}

function getPool() {
  if (!pool) throw new Error("DB pool not initialized");
  return pool;
}

module.exports = { connectWithRetry, getPool };
