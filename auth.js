/**
 * src/routes/auth.js
 * Handles: login, logout, change-password
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── POST /api/auth/login ─────────────────────────────────────────
// Called by: validateLogin(u, p)
// Body: { empId, password }
router.post('/login', async (req, res) => {
  try {
    const { empId, password } = req.body;
    if (!empId || !password)
      return res.json({ success: false, message: 'Employee ID and password are required.' });

    const [rows] = await db.query(
      'SELECT * FROM users WHERE employee_id = ? AND password = ?',
      [empId, password]
    );
    const user = rows[0];
    if (!user) return res.json({ success: false, message: 'Invalid credentials.' });

    // Log the login event
    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['LOGIN', empId, empId]
    ).catch(() => {}); // non-fatal — audit table may not exist yet

    res.json({
      success: true,
      user: {
        empId           : user.employee_id,
        fullName        : user.full_name,
        role            : user.role,
        roleLevel       : user.role_level,
        designation     : user.designation,
        division        : user.division,
        group           : user.group_name,
        baseOffice      : user.base_office,
        sectionType     : user.section_type,
        sectionRole     : user.section_role,
        supervisorId    : user.supervisor_id,
        email           : user.email,
        avatarJson      : user.avatar_json || null,
        preferencesJson : user.preferences_json || null,
        passwordChanged : user.password_changed ? true : false,
      }
    });

  } catch (e) {
    console.error('POST /api/auth/login error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/auth/change-password ──────────────────────────────
// Called by: profileChangePassword() in the frontend
// Body: { empId, currentPassword, newPassword }
// Verifies current password before allowing change.
router.post('/change-password', async (req, res) => {
  try {
    const { empId, currentPassword, newPassword, skipCurrentCheck } = req.body;
    if (!empId || !newPassword)
      return res.json({ success: false, message: 'Missing fields.' });
    if (newPassword.length < 4)
      return res.json({ success: false, message: 'Minimum 4 characters required.' });

    const [[user]] = await db.query(
      'SELECT employee_id, password FROM users WHERE employee_id = ?', [empId]
    );
    if (!user) return res.json({ success: false, message: 'User not found.' });

    // Normal self-change: verify current password
    if (!skipCurrentCheck) {
      if (!currentPassword) return res.json({ success: false, message: 'Missing fields.' });
      if (currentPassword === newPassword)
        return res.json({ success: false, message: 'New password must be different from your current password.' });
      if (user.password !== currentPassword)
        return res.json({ success: false, message: 'Current password is incorrect.' });
    }

    await db.query(
      'UPDATE users SET password = ?, password_changed = 1 WHERE employee_id = ?',
      [newPassword, empId]
    );

    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['CHANGE_PASSWORD', empId, empId]
    ).catch(() => {});

    res.json({ success: true });

  } catch (e) {
    console.error('POST /api/auth/change-password error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/auth/reset-to-default ─────────────────────────────
// Admin-only: resets a user's password back to the system default ('1234')
// Body: { targetEmpId, actorId }
router.post('/reset-to-default', async (req, res) => {
  try {
    const { targetEmpId, actorId } = req.body;
    if (!targetEmpId || !actorId)
      return res.json({ success: false, message: 'Missing fields.' });

    // Verify actor is admin (case-insensitive)
    const [[actor]] = await db.query(
      'SELECT role, role_level FROM users WHERE employee_id = ?', [actorId]
    );
    if (!actor || (actor.role || '').toLowerCase() !== 'admin')
      return res.json({ success: false, message: 'Unauthorized. Admin role required.' });

    const [[target]] = await db.query(
      'SELECT employee_id FROM users WHERE employee_id = ?', [targetEmpId]
    );
    if (!target) return res.json({ success: false, message: 'User not found.' });

    // Use the configured default password from system_settings; fall back to '1234'
    let DEFAULT_PASSWORD = '1234';
    try {
      const [[ss]] = await db.query("SELECT settings FROM system_settings WHERE id = 1");
      if (ss && ss.settings) {
        const parsed = JSON.parse(ss.settings);
        if (parsed.defpass && parsed.defpass.length >= 4) DEFAULT_PASSWORD = parsed.defpass;
      }
    } catch (_) {}

    await db.query(
      'UPDATE users SET password = ?, password_changed = 0 WHERE employee_id = ?',
      [DEFAULT_PASSWORD, targetEmpId]
    );

    await db.query(
      'INSERT INTO audit_log (action, target, actor, timestamp) VALUES (?, ?, ?, NOW())',
      ['RESET_TO_DEFAULT', targetEmpId, actorId]
    ).catch(() => {});

    res.json({ success: true, message: 'Password reset to default (' + DEFAULT_PASSWORD + ').', defaultPassword: DEFAULT_PASSWORD });

  } catch (e) {
    console.error('POST /api/auth/reset-to-default error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

module.exports = router;
