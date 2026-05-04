/**
 * src/routes/infractions.js
 * Handles: pending, notices, filed, team, acknowledge, explain, file, review
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── GET /api/infractions/pending ────────────────────────────────
// Returns infractions where the current user IS the responsible supervisor
router.get('/pending', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const [infractions] = await db.query(
      'SELECT * FROM infractions WHERE supervisor_id = ? AND status = "Filed" ORDER BY created_at DESC',
      [empId]
    );

    res.json({ success: true, data: { infractions } });

  } catch (e) {
    console.error('GET /api/infractions/pending error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/infractions/notices ────────────────────────────────
router.get('/notices', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const [infractions] = await db.query(
      'SELECT * FROM infractions WHERE employee_id = ? ORDER BY created_at DESC',
      [empId]
    );

    res.json({ success: true, data: { infractions } });

  } catch (e) {
    console.error('GET /api/infractions/notices error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/infractions/filed ──────────────────────────────────
router.get('/filed', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const [infractions] = await db.query(
      'SELECT * FROM infractions WHERE filed_by_id = ? ORDER BY created_at DESC',
      [empId]
    );

    res.json({ success: true, data: { infractions } });

  } catch (e) {
    console.error('GET /api/infractions/filed error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/infractions/team ────────────────────────────────────
router.get('/team', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const [directReports] = await db.query(
      'SELECT employee_id FROM users WHERE supervisor_id = ?',
      [empId]
    );

    const directIds = directReports.map(function(r){ return r.employee_id; });

    let members = [];
    if (directIds.length) {
      const placeholders = directIds.map(function(){ return '?'; }).join(',');
      const [allStaff] = await db.query(
        'SELECT employee_id, full_name, designation, division FROM users WHERE supervisor_id IN (' + placeholders + ') OR supervisor_id = ? ORDER BY full_name ASC',
        [...directIds, empId]
      );
      members = allStaff;
    } else {
      const [allStaff] = await db.query(
        'SELECT employee_id, full_name, designation, division FROM users WHERE supervisor_id = ? ORDER BY full_name ASC',
        [empId]
      );
      members = allStaff;
    }

    res.json({ success: true, data: { members } });

  } catch (e) {
    console.error('GET /api/infractions/team error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/infractions/acknowledge ───────────────────────────
router.post('/acknowledge', async (req, res) => {
  try {
    const { infId, empId } = req.body;
    if (!infId || !empId) return res.json({ success: false, message: 'Missing fields.' });

    await db.query(
      'UPDATE infractions SET staff_acknowledged = "Yes", acknowledged_at = ? WHERE id = ? AND employee_id = ?',
      [new Date(), infId, empId]
    );

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/infractions/acknowledge error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/infractions/explain ───────────────────────────────
router.post('/explain', async (req, res) => {
  try {
    const { infId, empId, explanation } = req.body;
    if (!infId || !empId || !explanation) return res.json({ success: false, message: 'Missing fields.' });

    await db.query(
      'UPDATE infractions SET staff_explanation = ?, explanation_submitted_at = ?, status = "Explained" WHERE id = ? AND employee_id = ?',
      [explanation, new Date(), infId, empId]
    );

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/infractions/explain error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/infractions/file ───────────────────────────────────
router.post('/file', async (req, res) => {
  try {
    const {
      filedById, filedByName,
      employeeId, employeeName,
      designation, division,
      infractionType, severity,
      incidentDate, description,
      evidence, status
    } = req.body;

    if (!filedById || !employeeId || !infractionType || !description) {
      return res.json({ success: false, message: 'Missing required infraction fields.' });
    }

    // Look up the employee's supervisor_id so the infraction routes to the right reviewer
    let supervisorId = null;
    const [empRows] = await db.query(
      'SELECT supervisor_id FROM users WHERE employee_id = ? LIMIT 1',
      [employeeId]
    );
    if (empRows && empRows.length) {
      supervisorId = empRows[0].supervisor_id || null;
    }

    await db.query('INSERT INTO infractions SET ?', [{
      filed_by_id      : filedById,
      filed_by_name    : filedByName,
      employee_id      : employeeId,
      employee_name    : employeeName,
      designation      : designation,
      division         : division,
      infraction_type  : infractionType,
      severity         : severity,
      incident_date    : incidentDate,
      description      : description,
      evidence         : evidence,
      supervisor_id    : supervisorId,
      status           : status || 'Filed',
      created_at       : new Date()
    }]);

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/infractions/file error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/infractions/review ────────────────────────────────
router.post('/review', async (req, res) => {
  try {
    const {
      infId, reviewerId,
      supervisorReview, supervisorNotes,
      reviewedBy, status, forwardToStaff
    } = req.body;

    if (!infId || !reviewerId || !status) {
      return res.json({ success: false, message: 'Missing required review fields.' });
    }

    await db.query(
      `UPDATE infractions SET
        supervisor_review = ?, supervisor_notes = ?,
        reviewed_by = ?, reviewed_by_id = ?,
        status = ?, forward_to_staff = ?, reviewed_at = ?
       WHERE id = ?`,
      [supervisorReview, supervisorNotes, reviewedBy, reviewerId,
       status, forwardToStaff ? 1 : 0, new Date(), infId]
    );

    if (forwardToStaff) {
      await db.query('UPDATE infractions SET staff_notified = 1 WHERE id = ?', [infId]);
    }

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/infractions/review error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/infractions/subordinate-history ────────────────────
// Returns full infraction history for all direct (and indirect) reports
// of the requesting supervisor. Supports optional filters.
// Query: ?empId= &employeeId= &status= &type= &from= &to= &limit=
router.get('/subordinate-history', async (req, res) => {
  try {
    const { empId, employeeId, status, type, from, to } = req.query;
    const limit = Math.min(parseInt(req.query.limit) || 200, 500);
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    // ── BFS to collect the full subordinate tree ──────────────────
    const visited = new Set([empId]);
    let queue = [empId];
    const subordinateIds = [];

    while (queue.length) {
      const placeholders = queue.map(() => '?').join(', ');
      const [rows] = await db.query(
        `SELECT employee_id, full_name FROM users WHERE supervisor_id IN (${placeholders})`,
        queue
      );
      queue = [];
      for (const row of rows) {
        if (!visited.has(row.employee_id)) {
          visited.add(row.employee_id);
          subordinateIds.push({ id: row.employee_id, name: row.full_name });
          queue.push(row.employee_id);
        }
      }
    }

    if (!subordinateIds.length) {
      return res.json({ success: true, data: { infractions: [], subordinates: [] } });
    }

    const ids = subordinateIds.map(s => s.id);
    const placeholders = ids.map(() => '?').join(', ');

    let sql = `SELECT * FROM infractions WHERE employee_id IN (${placeholders})`;
    const args = [...ids];

    if (employeeId) { sql += ' AND employee_id = ?';    args.push(employeeId); }
    if (status)     { sql += ' AND status = ?';          args.push(status);     }
    if (type)       { sql += ' AND infraction_type = ?'; args.push(type);       }
    if (from)       { sql += ' AND incident_date >= ?';  args.push(from);       }
    if (to)         { sql += ' AND incident_date <= ?';  args.push(to);         }

    sql += ' ORDER BY created_at DESC LIMIT ?';
    args.push(limit);

    const [infractions] = await db.query(sql, args);

    res.json({
      success: true,
      data: {
        infractions,
        subordinates: subordinateIds, // for filter dropdown
      },
    });

  } catch (e) {
    console.error('GET /api/infractions/subordinate-history error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/infractions/stats ──────────────────────────────────
// Returns infraction counts for the dashboard summary cards
router.get('/stats', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const [[{ filed }]]   = await db.query(
      'SELECT COUNT(*) AS filed FROM infractions WHERE filed_by_id = ?', [empId]);
    const [[{ pending }]] = await db.query(
      'SELECT COUNT(*) AS pending FROM infractions WHERE supervisor_id = ? AND status = "Filed"', [empId]);
    const [[{ resolved }]]= await db.query(
      'SELECT COUNT(*) AS resolved FROM infractions WHERE filed_by_id = ? AND status IN ("Resolved","Acknowledged","Dismissed")', [empId]);

    res.json({ success: true, data: { filed, pending, resolved } });

  } catch (e) {
    console.error('GET /api/infractions/stats error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

module.exports = router;
