/**
 * src/routes/audit.js
 * Handles: audit log, data sync
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── GET /api/audit/log ───────────────────────────────────────────
// Called by: getAuditLog()
// Query: ?limit= &action= &actor= &from= &to=
router.get('/log', async (req, res) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit) || 100, 500);
    const action = req.query.action || null;   // optional filter: 'LOGIN', 'CREATE_USER', etc.
    const actor  = req.query.actor  || null;   // optional filter by employee_id
    const from   = req.query.from   || null;   // ISO date string
    const to     = req.query.to     || null;

    let sql    = 'SELECT * FROM audit_log WHERE 1=1';
    const args = [];

    if (action) { sql += ' AND action = ?';    args.push(action); }
    if (actor)  { sql += ' AND actor  = ?';    args.push(actor);  }
    if (from)   { sql += ' AND timestamp >= ?'; args.push(from);  }
    if (to)     { sql += ' AND timestamp <= ?'; args.push(to);    }

    sql += ' ORDER BY timestamp DESC LIMIT ?';
    args.push(limit);

    const [rows] = await db.query(sql, args);

    // Frontend renderAuditLog expects each log as a 5-element array:
    // [time, action, by, target, details]
    const logs = rows.map(r => [
      r.timestamp ? new Date(r.timestamp).toLocaleString('en-US', {
        month : 'short', day   : 'numeric', year  : 'numeric',
        hour  : '2-digit', minute: '2-digit', hour12: true,
      }) : '—',
      r.action  || '—',
      r.actor   || '—',
      r.target  || '—',
      r.details || r.target || '—',
    ]);

    res.json({ success: true, data: { logs, count: logs.length } });

  } catch (e) {
    console.error('GET /api/audit/log error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

module.exports = router;
