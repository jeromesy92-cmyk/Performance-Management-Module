/**
 * src/db.js
 * MySQL database connection pool
 * Used by all route files via: const db = require('../config/db');
 */

const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host    : process.env.DB_HOST     || 'localhost',
  user    : process.env.DB_USER     || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME     || 'lifebank_system',
  waitForConnections: true,
  connectionLimit   : 10,
  queueLimit        : 0
});

// Test connection on startup
pool.getConnection()
  .then(conn => {
    console.log('✅ Database connected successfully.');
    conn.release();
  })
  .catch(err => {
    console.error('❌ Database connection failed:', err.message);
  });

module.exports = pool;
