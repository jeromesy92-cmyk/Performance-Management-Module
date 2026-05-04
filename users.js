/**
 * src/routes/users.js
 * Handles: all, team, create, update, delete, reset-password, dropdowns
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── GET /api/users/all ───────────────────────────────────────────
// Called by: getAllUsers() / loadUserMgmt()
router.get('/all', async (req, res) => {
  try {
    const [users] = await db.query(
      'SELECT * FROM users ORDER BY full_name ASC'
    );
    res.json({ success: true, users });

  } catch (e) {
    console.error('GET /api/users/all error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/users/team ──────────────────────────────────────────
// Called by: getTeamData(CU.empId, CU.role)
// Query: ?empId= &role=
//
// Logic:
//   role_level 1–5  → direct reports only (flat)
//   role_level >= 6 → full recursive subtree (deep)
router.get('/team', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    // Get the caller's role_level first
    const [[caller]] = await db.query(
      'SELECT role_level FROM users WHERE employee_id = ?',
      [empId]
    );
    if (!caller) return res.json({ success: false, message: 'User not found.' });

    let members = [];
    let mode    = 'flat';

    if (caller.role_level >= 6) {
      // ── Deep / recursive: fetch full subtree via repeated BFS queries ──
      mode = 'deep';
      const visited = new Set([empId]);
      let   queue   = [empId];

      while (queue.length) {
        const placeholders = queue.map(() => '?').join(', ');
        const [rows] = await db.query(
          `SELECT employee_id, full_name, role, role_level, designation,
                  group_name, division, base_office, section_type,
                  section_role, supervisor_id, email, status, avatar_json
           FROM users
           WHERE supervisor_id IN (${placeholders})
             AND status = 'Active'`,
          queue
        );

        queue = [];
        for (const row of rows) {
          if (!visited.has(row.employee_id)) {
            visited.add(row.employee_id);
            members.push(row);
            queue.push(row.employee_id);
          }
        }
      }

    } else {
      // ── Flat: direct reports only ──
      const [rows] = await db.query(
        `SELECT employee_id, full_name, role, role_level, designation,
                group_name, division, base_office, section_type,
                section_role, supervisor_id, email, status, avatar_json
         FROM users
         WHERE supervisor_id = ?
           AND status = 'Active'
         ORDER BY full_name ASC`,
        [empId]
      );
      members = rows;
    }

    // Attach latest journal entry + map field names for the frontend
    if (members.length) {
      const empIds       = members.map(m => m.employee_id);
      const placeholders = empIds.map(() => '?').join(', ');
      const [journals]   = await db.query(
        `SELECT emp_id, status, submitted_at, updated_at, entry_id
         FROM journal_entries
         WHERE emp_id IN (${placeholders})
         ORDER BY updated_at DESC`,
        empIds
      );

      // Map: emp_id → most recent journal entry
      const journalMap = {};
      for (const j of journals) {
        if (!journalMap[j.emp_id]) journalMap[j.emp_id] = j;
      }

      members = members.map(m => {
        const j = journalMap[m.employee_id] || null;

        // Format the last entry date
        let lastEntry = null;
        if (j) {
          const d = new Date(j.submitted_at || j.updated_at);
          lastEntry = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        }

        return {
          // Fields the frontend uses directly
          name       : m.full_name,
          empId      : m.employee_id,
          designation: m.designation || '—',
          status     : j ? j.status : 'Missing',
          lastEntry  : lastEntry,
          entryId    : j ? j.entry_id : null,
          // Keep raw fields too in case other parts of the UI need them
          full_name  : m.full_name,
          employee_id: m.employee_id,
          role       : m.role,
          role_level : m.role_level,
          group_name : m.group_name,
          division   : m.division,
          base_office: m.base_office,
          supervisor_id: m.supervisor_id,
          userStatus : m.status,
        };
      });
    }

    res.json({ success: true, data: { members, mode } });

  } catch (e) {
    console.error('GET /api/users/team error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/users/dropdowns ─────────────────────────────────────
// Called by: getUMFormDropdowns()
router.get('/dropdowns', async (req, res) => {
  try {
    const [[desigs], [groups], [divisions], [bases], [sections], [sectionRoles], [supervisors]] =
      await Promise.all([
        db.query('SELECT DISTINCT designation  AS val FROM users WHERE designation  IS NOT NULL ORDER BY designation'),
        db.query('SELECT DISTINCT group_name   AS val FROM users WHERE group_name   IS NOT NULL ORDER BY group_name'),
        db.query('SELECT DISTINCT division     AS val FROM users WHERE division     IS NOT NULL ORDER BY division'),
        db.query('SELECT DISTINCT base_office  AS val FROM users WHERE base_office  IS NOT NULL ORDER BY base_office'),
        db.query('SELECT DISTINCT section_type AS val FROM users WHERE section_type IS NOT NULL ORDER BY section_type'),
        db.query('SELECT DISTINCT section_role AS val FROM users WHERE section_role IS NOT NULL ORDER BY section_role'),
        db.query(
          `SELECT employee_id AS employeeId, full_name AS fullName
           FROM users
           WHERE role_level >= 3 AND status = 'Active'
           ORDER BY full_name ASC`
        ),
      ]);

    res.json({
      success     : true,
      designations: desigs.map(r => r.val),
      groups      : groups.map(r => r.val),
      divisions   : divisions.map(r => r.val),
      bases       : bases.map(r => r.val),
      sections    : sections.map(r => r.val),
      sectionRoles: sectionRoles.map(r => r.val),
      supervisors,
    });

  } catch (e) {
    console.error('GET /api/users/dropdowns error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/users/create ───────────────────────────────────────
// Called by: createUser(data, actor)
// Body: { actorId, employeeId, fullName, role, designation, division,
//         group, baseOffice, sectionType, sectionRole, supervisorId, email, defaultPass }
router.post('/create', async (req, res) => {
  try {
    const {
      actorId, employeeId, fullName, defaultPass,
      role, designation, division, group, baseOffice,
      sectionType, sectionRole, supervisorId, email
    } = req.body;

    if (!employeeId || !fullName)
      return res.json({ success: false, message: 'Employee ID and name are required.' });

    // Check for duplicate
    const [[existing]] = await db.query(
      'SELECT employee_id FROM users WHERE employee_id = ?',
      [employeeId]
    );
    if (existing)
      return res.json({ success: false, message: 'Employee ID already exists.' });

    await db.query(
      `INSERT INTO users
         (employee_id, full_name, password, role, designation, division,
          group_name, base_office, section_type, section_role, supervisor_id, email,
          password_changed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        employeeId, fullName, defaultPass || '1234',
        role || 'staff', designation || null, division || null,
        group || null, baseOffice || null, sectionType || null,
        sectionRole || null, supervisorId || null, email || null,
      ]
    );

    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['CREATE_USER', employeeId, actorId]
    );

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/users/create error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── PUT /api/users/update ────────────────────────────────────────
// Called by: updateUser(empId, data, actor)
// Body: { actorId, employeeId, fullName, role, designation, division,
//         group, baseOffice, sectionType, sectionRole, supervisorId, email }
router.put('/update', async (req, res) => {
  try {
    const {
      actorId, employeeId, fullName, role, designation, division,
      group, baseOffice, sectionType, sectionRole, supervisorId, email
    } = req.body;

    if (!employeeId)
      return res.json({ success: false, message: 'Missing employeeId.' });

    await db.query(
      `UPDATE users SET
         full_name    = ?,
         role         = ?,
         designation  = ?,
         division     = ?,
         group_name   = ?,
         base_office  = ?,
         section_type = ?,
         section_role = ?,
         supervisor_id= ?,
         email        = ?
       WHERE employee_id = ?`,
      [
        fullName, role, designation, division,
        group, baseOffice, sectionType, sectionRole,
        supervisorId, email, employeeId,
      ]
    );

    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['UPDATE_USER', employeeId, actorId]
    );

    res.json({ success: true });

  } catch (e) {
    console.error('PUT /api/users/update error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── DELETE /api/users/delete ─────────────────────────────────────
// Called by: deleteUser(u.employeeId, CU.empId)
// Body: { employeeId, actorId }
router.delete('/delete', async (req, res) => {
  try {
    const { employeeId, actorId } = req.body;
    if (!employeeId)
      return res.json({ success: false, message: 'Missing employeeId.' });

    await db.query(
      'DELETE FROM users WHERE employee_id = ?',
      [employeeId]
    );

    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['DELETE_USER', employeeId, actorId]
    );

    res.json({ success: true });

  } catch (e) {
    console.error('DELETE /api/users/delete error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/users/reset-password ──────────────────────────────
// Called by: resetUserPassword(empId, pw, actor)
// Body: { employeeId, newPassword, actorId }
router.post('/reset-password', async (req, res) => {
  try {
    const { employeeId, newPassword, actorId } = req.body;
    if (!employeeId || !newPassword)
      return res.json({ success: false, message: 'Missing fields.' });
    if (newPassword.length < 4)
      return res.json({ success: false, message: 'Minimum 4 characters required.' });

    await db.query(
      'UPDATE users SET password = ? WHERE employee_id = ?',
      [newPassword, employeeId]
    );

    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['RESET_PASSWORD', employeeId, actorId]
    );

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/users/reset-password error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/users/avatar ───────────────────────────────────────
// Called by: profSaveAvatar() in the frontend
// Body: { empId, avatarJson }
// Persists the avatar JSON to the users table so it survives re-login.
// The column `avatar_json` should be TEXT/LONGTEXT in the users table.
router.post('/avatar', async (req, res) => {
  try {
    const { empId, avatarJson } = req.body;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    // Validate JSON before writing so the client knows if it failed
    if (avatarJson) {
      try { JSON.parse(avatarJson); } catch (e) {
        return res.json({ success: false, message: 'Invalid avatar JSON.' });
      }
      // Warn if payload is very large (base64 photos can exceed TEXT column limit)
      const byteSize = Buffer.byteLength(avatarJson, 'utf8');
      if (byteSize > 5 * 1024 * 1024) { // 5 MB hard cap
        return res.json({ success: false, message: 'Avatar data too large.' });
      }
    }

    await db.query(
      'UPDATE users SET avatar_json = ? WHERE employee_id = ?',
      [avatarJson || null, empId]
    );

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/users/avatar error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/users/preferences ─────────────────────────────────
// Saves per-user UI preferences (theme, motion, contrast) to the DB.
// Body: { empId, preferences: { theme, motion, contrast } }
// Requires a `preferences_json` TEXT column on the users table.
// Auto-creates the column if it doesn't exist yet.
router.post('/preferences', async (req, res) => {
  try {
    const { empId, preferences } = req.body;
    if (!empId || !preferences)
      return res.json({ success: false, message: 'Missing fields.' });

    // Auto-add column if absent (runs once, harmless if already present)
    await db.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences_json TEXT NULL'
    ).catch(() => {});

    await db.query(
      'UPDATE users SET preferences_json = ? WHERE employee_id = ?',
      [JSON.stringify(preferences), empId]
    );

    res.json({ success: true });
  } catch (e) {
    console.error('POST /api/users/preferences error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

module.exports = router;
