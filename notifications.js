/**
 * src/routes/notifications.js
 * Handles: in-app notifications for all users
 *
 * Table DDL (run once):
 *   CREATE TABLE IF NOT EXISTS notifications (
 *     id          INT AUTO_INCREMENT PRIMARY KEY,
 *     recipient   VARCHAR(64) NOT NULL,         -- employee_id of the recipient
 *     type        VARCHAR(64) NOT NULL,          -- e.g. 'JOURNAL_SUBMITTED', 'INFRACTION_FILED'
 *     title       VARCHAR(255) NOT NULL,
 *     body        TEXT,
 *     link_page   VARCHAR(64),                  -- which app page to navigate to
 *     link_id     VARCHAR(128),                 -- optional entity id (entryId, infId, etc.)
 *     is_read     TINYINT(1) NOT NULL DEFAULT 0,
 *     created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 *     INDEX idx_recipient (recipient),
 *     INDEX idx_recipient_read (recipient, is_read)
 *   );
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── Auto-create table on first import ───────────────────────────
(async () => {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        recipient   VARCHAR(64)  NOT NULL,
        type        VARCHAR(64)  NOT NULL,
        title       VARCHAR(255) NOT NULL,
        body        TEXT,
        link_page   VARCHAR(64),
        link_id     VARCHAR(128),
        is_read     TINYINT(1)   NOT NULL DEFAULT 0,
        created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_recipient (recipient),
        INDEX idx_recipient_read (recipient, is_read)
      )
    `);
  } catch (e) {
    console.error('notifications table init error:', e.message);
  }
})();

// ── Helper: create a notification (used internally by other routes too) ──
async function createNotification({ recipient, type, title, body, linkPage, linkId }) {
  if (!recipient || !type || !title) return;
  try {
    await db.query(
      `INSERT INTO notifications (recipient, type, title, body, link_page, link_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [recipient, type, title, body || null, linkPage || null, linkId || null]
    );
  } catch (e) {
    console.error('createNotification error:', e.message);
  }
}
module.exports.createNotification = createNotification;

// ── GET /api/notifications ───────────────────────────────────────
// Returns the 40 most recent notifications for a user
// Query: ?empId=  &unreadOnly=true
router.get('/', async (req, res) => {
  try {
    const { empId, unreadOnly } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    let sql = 'SELECT * FROM notifications WHERE recipient = ?';
    const args = [empId];
    if (unreadOnly === 'true') { sql += ' AND is_read = 0'; }
    sql += ' ORDER BY created_at DESC LIMIT 40';

    const [rows] = await db.query(sql, args);

    // Count unread separately for the badge
    const [[{ unread }]] = await db.query(
      'SELECT COUNT(*) AS unread FROM notifications WHERE recipient = ? AND is_read = 0',
      [empId]
    );

    res.json({ success: true, notifications: rows, unread });

  } catch (e) {
    console.error('GET /api/notifications error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/notifications/read ────────────────────────────────
// Mark one or all notifications as read
// Body: { empId, id? }   — omit `id` to mark ALL read
router.post('/read', async (req, res) => {
  try {
    const { empId, id } = req.body;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    if (id) {
      await db.query(
        'UPDATE notifications SET is_read = 1 WHERE id = ? AND recipient = ?',
        [id, empId]
      );
    } else {
      await db.query(
        'UPDATE notifications SET is_read = 1 WHERE recipient = ? AND is_read = 0',
        [empId]
      );
    }

    res.json({ success: true });
  } catch (e) {
    console.error('POST /api/notifications/read error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── DELETE /api/notifications ────────────────────────────────────
// Delete one or all notifications for a user
// Body: { empId, id? }
router.delete('/', async (req, res) => {
  try {
    const { empId, id } = req.body;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    if (id) {
      await db.query('DELETE FROM notifications WHERE id = ? AND recipient = ?', [id, empId]);
    } else {
      await db.query('DELETE FROM notifications WHERE recipient = ?', [empId]);
    }

    res.json({ success: true });
  } catch (e) {
    console.error('DELETE /api/notifications error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/notifications/push ────────────────────────────────
// Internal/server-side: push a notification from one user action
// Body: { actorId, type, recipientId, title, body, linkPage, linkId }
// Used by other routes that want to fire notifications without importing this file
router.post('/push', async (req, res) => {
  try {
    const { recipientId, type, title, body, linkPage, linkId } = req.body;
    if (!recipientId || !type || !title)
      return res.json({ success: false, message: 'Missing required fields.' });

    await createNotification({ recipient: recipientId, type, title, body, linkPage, linkId });
    res.json({ success: true });
  } catch (e) {
    console.error('POST /api/notifications/push error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

module.exports = router;
module.exports.createNotification = createNotification;
