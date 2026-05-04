/**
 * src/routes/settings.js
 * Handles: GET and POST /api/settings
 *
 * Stores all system-wide settings as a single JSON blob in a
 * `system_settings` table so every user fetches the same config
 * on login rather than reading from admin-only localStorage.
 *
 * Table DDL (run once):
 *   CREATE TABLE IF NOT EXISTS system_settings (
 *     id          INT PRIMARY KEY DEFAULT 1,
 *     settings    LONGTEXT NOT NULL,
 *     updated_by  VARCHAR(64),
 *     updated_at  DATETIME
 *   );
 *   INSERT IGNORE INTO system_settings (id, settings, updated_at)
 *   VALUES (1, '{}', NOW());
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── GET /api/settings ────────────────────────────────────────────
// Called by every client on app launch to hydrate _ssState.
// Returns the stored JSON blob; falls back to {} if table is empty.
router.get('/', async (req, res) => {
  try {
    // Auto-create the table if it doesn't exist yet
    await db.query(`
      CREATE TABLE IF NOT EXISTS system_settings (
        id          INT PRIMARY KEY DEFAULT 1,
        settings    LONGTEXT NOT NULL,
        updated_by  VARCHAR(64),
        updated_at  DATETIME
      )
    `).catch(() => {});

    const [[row]] = await db.query(
      'SELECT settings FROM system_settings WHERE id = 1'
    );

    if (!row) {
      return res.json({ success: true, settings: {} });
    }

    let parsed = {};
    try { parsed = JSON.parse(row.settings); } catch (e) {}

    res.json({ success: true, settings: parsed });

  } catch (e) {
    console.error('GET /api/settings error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/settings ───────────────────────────────────────────
// Admin-only: persist the full settings blob.
// Body: { actorId, settings: { ...allFields } }
router.post('/', async (req, res) => {
  try {
    const { actorId, settings } = req.body;

    if (!actorId)
      return res.json({ success: false, message: 'Missing actorId.' });

    // Verify actor is admin
    const [[actor]] = await db.query(
      'SELECT role FROM users WHERE employee_id = ?', [actorId]
    );
    if (!actor || actor.role !== 'admin')
      return res.json({ success: false, message: 'Unauthorized. Admin role required.' });

    if (!settings || typeof settings !== 'object')
      return res.json({ success: false, message: 'Invalid settings payload.' });

    const json = JSON.stringify(settings);

    // Upsert — always row id=1
    await db.query(`
      INSERT INTO system_settings (id, settings, updated_by, updated_at)
      VALUES (1, ?, ?, NOW())
      ON DUPLICATE KEY UPDATE
        settings   = VALUES(settings),
        updated_by = VALUES(updated_by),
        updated_at = NOW()
    `, [json, actorId]);

    // Audit trail
    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['UPDATE_SETTINGS', 'system_settings', actorId]
    ).catch(() => {});

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/settings error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

module.exports = router;