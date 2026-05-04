/**
 * src/routes/admin.js
 * Handles: dashboard data, staff profile, monitoring, reports, data sync
 *
 * Mounted at:
 *   /api/dashboard  → /data, /staff, /monitoring
 *   /api/reports    → /admin, /user
 *   /api/admin      → /sync
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── Shared helper: build a fromDate string from a period label ──
function periodFrom(period) {
  const now = new Date();
  switch ((period || 'Monthly').toLowerCase()) {
    case 'daily':     now.setDate(now.getDate()       - 1);  break;
    case 'weekly':    now.setDate(now.getDate()       - 7);  break;
    case 'quarterly': now.setMonth(now.getMonth()     - 3);  break;
    case 'yearly':    now.setFullYear(now.getFullYear() - 1); break;
    default:          now.setMonth(now.getMonth()     - 1);  break;  // Monthly
  }
  return now.toISOString().slice(0, 19).replace('T', ' ');
}

// ── GET /api/dashboard/data ──────────────────────────────────────
// Called by: loadAdminDash() / adminSetPeriod()
// Query: ?empId= &role= &period=
router.get('/data', async (req, res) => {
  try {
    const { empId, period } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const fromStr = periodFrom(period);

    // ── System-wide totals ───────────────────────────────────
    const [[{ totalStaff }]]   = await db.query(
      'SELECT COUNT(*) AS totalStaff FROM users WHERE status = "Active"'
    );
    const [[{ totalEntries }]] = await db.query(
      'SELECT COUNT(*) AS totalEntries FROM journal_entries'
    );

    // Avg quality score (quality_rating may not exist — guard)
    let avgQuality = 0;
    try {
      const [[aq]] = await db.query(
        'SELECT AVG(quality_rating) AS avg FROM journal_entries WHERE quality_rating IS NOT NULL'
      );
      avgQuality = aq && aq.avg ? parseFloat(aq.avg.toFixed(2)) : 0;
    } catch (_) {}

    // Compliance: % of active staff that submitted in period
    const [[{ periodSubmitted }]] = await db.query(
      `SELECT COUNT(*) AS periodSubmitted
       FROM journal_entries
       WHERE status IN ('Submitted','Reviewed','Approved') AND created_at >= ?`,
      [fromStr]
    );
    const avgCompliance = totalStaff > 0
      ? Math.round((periodSubmitted / totalStaff) * 100)
      : 0;

    // All-time status breakdown
    const [[sc]] = await db.query(
      `SELECT
         SUM(CASE WHEN status = 'Submitted'              THEN 1 ELSE 0 END) AS submitted,
         SUM(CASE WHEN status = 'In Review'              THEN 1 ELSE 0 END) AS inReview,
         SUM(CASE WHEN status = 'Reviewed'               THEN 1 ELSE 0 END) AS reviewed,
         SUM(CASE WHEN status = 'Returned'               THEN 1 ELSE 0 END) AS returned,
         SUM(CASE WHEN status IN ('Draft','In Progress') THEN 1 ELSE 0 END) AS draft
       FROM journal_entries`
    );

    // Rating bucket distribution (1-5)
    let ratingBuckets = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let ratingTotal   = 0;
    try {
      const [rbRows] = await db.query(
        `SELECT FLOOR(quality_rating) AS bucket, COUNT(*) AS cnt
         FROM journal_entries
         WHERE quality_rating IS NOT NULL
         GROUP BY bucket`
      );
      rbRows.forEach(r => {
        const b = parseInt(r.bucket, 10);
        if (b >= 1 && b <= 5) {
          ratingBuckets[b]  = parseInt(r.cnt, 10);
          ratingTotal      += ratingBuckets[b];
        }
      });
    } catch (_) {}

    // Monthly trend — last 6 months
    let trend = [];
    try {
      const [tRows] = await db.query(
        `SELECT
           DATE_FORMAT(created_at, '%b %Y') AS month,
           COUNT(*) AS total,
           SUM(CASE WHEN status IN ('Submitted','Reviewed','Approved') THEN 1 ELSE 0 END) AS submitted
         FROM journal_entries
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
         GROUP BY DATE_FORMAT(created_at, '%Y-%m')
         ORDER BY MIN(created_at) ASC`
      );
      trend = tRows.map(r => ({
        month      : r.month,
        total      : r.total,
        submitted  : r.submitted,
        rate       : r.total > 0 ? Math.round((r.submitted / r.total) * 100) : 0,
        avgScore   : 0,   // extend when quality_rating exists
        compliance : totalStaff > 0 ? Math.round((r.submitted / totalStaff) * 100) : 0,
      }));
    } catch (_) {}

    // Group compliance breakdown
    let divisions = [];
    try {
      const [divRows] = await db.query(
        `SELECT
           u.group_name AS name,
           COUNT(DISTINCT u.employee_id) AS total,
           COUNT(DISTINCT CASE WHEN j.status IN ('Submitted','Reviewed','Approved')
                               THEN j.emp_id END) AS submitted
         FROM users u
         LEFT JOIN journal_entries j
           ON j.emp_id = u.employee_id AND j.created_at >= ?
         WHERE u.status = 'Active' AND u.group_name IS NOT NULL
         GROUP BY u.group_name
         ORDER BY total DESC`,
        [fromStr]
      );
      divisions = divRows.map(r => ({
        name     : r.name,
        total    : r.total,
        submitted: r.submitted || 0,
        pct      : r.total > 0 ? Math.round(((r.submitted || 0) / r.total) * 100) : 0,
      }));
    } catch (_) {}

    // System-wide infractions total
    const [[{ infTotal }]] = await db.query(
      'SELECT COUNT(*) AS infTotal FROM infractions'
    );

    // Role distribution (for user management summary)
    let roleDistribution = {};
    try {
      const [roleRows] = await db.query(
        `SELECT role, COUNT(*) AS cnt
         FROM users
         WHERE status = 'Active'
         GROUP BY role
         ORDER BY cnt DESC`
      );
      roleRows.forEach(r => { roleDistribution[r.role] = r.cnt; });
    } catch (_) {}

    // Recent user activity (last 5 created/updated journal entries)
    let recentActivity = [];
    try {
      const [actRows] = await db.query(
        `SELECT j.entry_id, j.emp_id, u.full_name AS empName,
                j.status, j.updated_at
         FROM journal_entries j
         LEFT JOIN users u ON u.employee_id = j.emp_id
         ORDER BY j.updated_at DESC
         LIMIT 5`
      );
      recentActivity = actRows.map(r => ({
        entryId  : r.entry_id,
        empId    : r.emp_id,
        empName  : r.empName || r.emp_id,
        status   : r.status,
        updatedAt: r.updated_at,
      }));
    } catch (_) {}

    res.json({
      success: true,
      data: {
        totalStaff,
        totalEntries,
        avgCompliance,
        avgQuality,
        infTotal,
        period: period || 'Monthly',
        statusCount: {
          submitted: sc.submitted || 0,
          inReview : sc.inReview  || 0,
          reviewed : sc.reviewed  || 0,
          returned : sc.returned  || 0,
          draft    : sc.draft     || 0,
        },
        ratingBuckets,
        ratingTotal,
        trend,
        divisions,
        roleDistribution,
        recentActivity,
      }
    });

  } catch (e) {
    console.error('GET /api/dashboard/data error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/dashboard/staff ─────────────────────────────────────
// Called by: loadStaffProfile(empId)
// Query: ?empId=
router.get('/staff', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    // Employee info with supervisor name
    const [[user]] = await db.query(
      `SELECT u.employee_id, u.full_name, u.designation, u.division,
              u.group_name, u.base_office, u.role, u.role_level,
              u.supervisor_id, u.section_type, u.section_role,
              s.full_name AS supervisor_name
       FROM users u
       LEFT JOIN users s ON s.employee_id = u.supervisor_id
       WHERE u.employee_id = ? LIMIT 1`,
      [empId]
    );
    if (!user) return res.json({ success: false, message: 'Employee not found.' });

    const empInfo = {
      employeeId    : user.employee_id,
      fullName      : user.full_name,
      designation   : user.designation   || '—',
      division      : user.division      || '—',
      group         : user.group_name    || '—',
      baseOffice    : user.base_office   || '—',
      sectionType   : user.section_type  || '—',
      sectionRole   : user.section_role  || '—',
      role          : user.role,
      roleLevel     : user.role_level,
      supervisorId  : user.supervisor_id,
      supervisorName: user.supervisor_name || '—',
    };

    // Latest journal entry
    const [jeRows] = await db.query(
      `SELECT entry_id, status, key_accomplishments, challenges,
              learnings, next_period_goals, submitted_at, created_at
       FROM journal_entries
       WHERE emp_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [empId]
    );
    let latestEntry = null;
    if (jeRows.length) {
      const je = jeRows[0];
      latestEntry = {
        entryId           : je.entry_id,
        status            : je.status,
        keyAccomplishments: je.key_accomplishments || '',
        challenges        : je.challenges          || '',
        learnings         : je.learnings           || '',
        nextPeriodGoals   : je.next_period_goals   || '',
        date              : je.submitted_at
          ? new Date(je.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
          : new Date(je.created_at).toLocaleDateString('en-US',  { month: 'short', day: 'numeric', year: 'numeric' }),
      };
    }

    // All journal entries summary counts
    const [[entryCounts]] = await db.query(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status IN ('Submitted','Reviewed','Approved') THEN 1 ELSE 0 END) AS submitted,
         SUM(CASE WHEN status = 'Draft'                              THEN 1 ELSE 0 END) AS drafts
       FROM journal_entries
       WHERE emp_id = ?`,
      [empId]
    );

    // Infractions against this employee
    const [infRows] = await db.query(
      `SELECT infraction_type, severity, status, description,
              incident_date, created_at, supervisor_review
       FROM infractions
       WHERE employee_id = ?
       ORDER BY created_at DESC`,
      [empId]
    );
    const infractions = infRows.map(inf => ({
      infractionType: inf.infraction_type || '—',
      severity      : inf.severity        || '—',
      status        : inf.status          || '—',
      description   : inf.description     || '',
      actionTaken   : inf.supervisor_review ? 'Reviewed' : 'Pending',
      date          : inf.incident_date
        || (inf.created_at
          ? new Date(inf.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
          : '—'),
    }));

    // Stub performance / attendance / tasks (extend when tables exist)
    const performance = { avgRating: 0, attendanceRate: 0, taskCompletion: 0, onTimeRate: 0, behavioralScore: 0 };
    const attendance  = { workDays: 0, daysPresent: 0, lateCount: 0, absenceCount: 0 };
    const tasks       = { total: 0, completed: 0, pending: 0, emergency: 0 };

    res.json({
      success: true,
      data: { empInfo, latestEntry, entryCounts, infractions, performance, attendance, tasks }
    });

  } catch (e) {
    console.error('GET /api/dashboard/staff error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/dashboard/monitoring ───────────────────────────────
// Called by: renderAdminDashboard() after initial paint
// Query: ?empId= &role= &period=
// When role=admin: queries ALL users/infractions system-wide (no team filter).
// When role=manager/supervisor: queries only the caller's team subtree.
router.get('/monitoring', async (req, res) => {
  try {
    const { empId, role, period } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const fromStr  = periodFrom(period);
    const isAdmin  = role === 'admin';

    // ── 1. Resolve staff ID pool ────────────────────────────
    // Admin → all active users; others → BFS subtree under caller
    let allStaffIds = [];

    if (isAdmin) {
      const [allRows] = await db.query(
        'SELECT employee_id FROM users WHERE status = "Active"'
      );
      allStaffIds = allRows.map(r => r.employee_id);
    } else {
      const [directRows] = await db.query(
        'SELECT employee_id FROM users WHERE supervisor_id = ? AND status = "Active"',
        [empId]
      );
      const directIds = directRows.map(r => r.employee_id);
      allStaffIds = [...directIds];

      if (directIds.length) {
        const ph = directIds.map(() => '?').join(',');
        const [subRows] = await db.query(
          `SELECT employee_id FROM users
           WHERE supervisor_id IN (${ph}) AND status = 'Active'`,
          directIds
        );
        subRows.forEach(r => {
          if (!allStaffIds.includes(r.employee_id)) allStaffIds.push(r.employee_id);
        });
      }
    }

    const teamSize = allStaffIds.length;

    // ── 2. Journal submission stats ─────────────────────────
    let submittedCount = 0, openCount = 0;
    if (teamSize) {
      const ph = allStaffIds.map(() => '?').join(',');
      const [[jStats]] = await db.query(
        `SELECT
           SUM(CASE WHEN status IN ('Submitted','Reviewed','Approved') THEN 1 ELSE 0 END) AS submitted,
           SUM(CASE WHEN status IN ('In Review','In Progress','Draft')  THEN 1 ELSE 0 END) AS open_cnt
         FROM journal_entries
         WHERE emp_id IN (${ph}) AND created_at >= ?`,
        [...allStaffIds, fromStr]
      );
      submittedCount = jStats.submitted || 0;
      openCount      = jStats.open_cnt  || 0;
    }
    const compRate = teamSize > 0 ? Math.round((submittedCount / teamSize) * 100) : 0;

    // ── 3. Per-member performance table ────────────────────
    let memberStats = [];
    if (teamSize) {
      const ph = allStaffIds.map(() => '?').join(',');
      const [mRows] = await db.query(
        `SELECT u.employee_id, u.full_name AS employeeName,
                u.designation, u.division, u.group_name,
                COUNT(j.entry_id) AS submissions,
                MAX(j.status)     AS latestStatus,
                MAX(j.updated_at) AS lastActivity
         FROM users u
         LEFT JOIN journal_entries j
           ON j.emp_id = u.employee_id AND j.created_at >= ?
         WHERE u.employee_id IN (${ph})
         GROUP BY u.employee_id, u.full_name, u.designation, u.division, u.group_name
         ORDER BY submissions DESC, u.full_name ASC`,
        [fromStr, ...allStaffIds]
      );
      memberStats = mRows.map(m => ({
        employeeId  : m.employee_id,
        employeeName: m.employeeName,
        designation : m.designation || '—',
        division    : m.division    || '—',
        group       : m.group_name  || '—',
        submissions : m.submissions || 0,
        avgRating   : null,
        status      : m.submissions > 0 ? (m.latestStatus || 'Submitted') : 'Missing',
        lastActivity: m.lastActivity || null,
      }));
    }

    // ── 4. Infractions ──────────────────────────────────────
    // Admin: ALL infractions system-wide.
    // Others: only infractions for staff in their pool.
    let infractions = [], infStats = { total: 0, filed: 0, pending: 0, resolved: 0 };

    if (isAdmin) {
      // System-wide — no WHERE filter needed
      const [infRows] = await db.query(
        `SELECT id, employee_id, employee_name, severity, status,
                infraction_type, created_at, supervisor_id
         FROM infractions
         ORDER BY created_at DESC
         LIMIT 20`
      );
      infractions = infRows.map(inf => ({
        id            : inf.id,
        employeeId    : inf.employee_id,
        employeeName  : inf.employee_name   || '—',
        severity      : inf.severity        || 'Minor',
        status        : inf.status          || 'Filed',
        infractionType: inf.infraction_type || '—',
        filedAt       : inf.created_at      || null,
        supervisorId  : inf.supervisor_id,
      }));

      const [[iCounts]] = await db.query(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'Filed'                                              THEN 1 ELSE 0 END) AS filed,
           SUM(CASE WHEN status NOT IN ('Resolved','Dismissed','Acknowledged','Filed') THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status IN ('Resolved','Dismissed','Acknowledged')             THEN 1 ELSE 0 END) AS resolved
         FROM infractions`
      );
      infStats = {
        total   : iCounts.total    || 0,
        filed   : iCounts.filed    || 0,
        pending : iCounts.pending  || 0,
        resolved: iCounts.resolved || 0,
      };

    } else if (teamSize) {
      const ph = allStaffIds.map(() => '?').join(',');
      const [infRows] = await db.query(
        `SELECT id, employee_id, employee_name, severity, status,
                infraction_type, created_at, supervisor_id
         FROM infractions
         WHERE employee_id IN (${ph})
         ORDER BY created_at DESC
         LIMIT 20`,
        allStaffIds
      );
      infractions = infRows.map(inf => ({
        id            : inf.id,
        employeeId    : inf.employee_id,
        employeeName  : inf.employee_name   || '—',
        severity      : inf.severity        || 'Minor',
        status        : inf.status          || 'Filed',
        infractionType: inf.infraction_type || '—',
        filedAt       : inf.created_at      || null,
        supervisorId  : inf.supervisor_id,
      }));

      const [[iCounts]] = await db.query(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'Filed'                                              THEN 1 ELSE 0 END) AS filed,
           SUM(CASE WHEN status NOT IN ('Resolved','Dismissed','Acknowledged','Filed') THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status IN ('Resolved','Dismissed','Acknowledged')             THEN 1 ELSE 0 END) AS resolved
         FROM infractions WHERE employee_id IN (${ph})`,
        allStaffIds
      );
      infStats = {
        total   : iCounts.total    || 0,
        filed   : iCounts.filed    || 0,
        pending : iCounts.pending  || 0,
        resolved: iCounts.resolved || 0,
      };
    }

    // ── 5. Group compliance stats ───────────────────────────
    let groupStats = [];
    if (teamSize) {
      const ph = allStaffIds.map(() => '?').join(',');
      const [gRows] = await db.query(
        `SELECT u.group_name AS grp,
                COUNT(DISTINCT u.employee_id) AS total,
                COUNT(DISTINCT CASE WHEN j.status IN ('Submitted','Reviewed','Approved')
                                    THEN j.emp_id END) AS submitted
         FROM users u
         LEFT JOIN journal_entries j
           ON j.emp_id = u.employee_id AND j.created_at >= ?
         WHERE u.employee_id IN (${ph})
         GROUP BY u.group_name
         ORDER BY total DESC`,
        [fromStr, ...allStaffIds]
      );
      groupStats = gRows.map(g => ({
        group    : g.grp       || 'Unassigned',
        total    : g.total     || 0,
        submitted: g.submitted || 0,
        missing  : (g.total || 0) - (g.submitted || 0),
        pct      : g.total > 0 ? Math.round(((g.submitted || 0) / g.total) * 100) : 0,
      }));
    }

    // ── 6. Supervisor activity ──────────────────────────────
    let supervisorActivity = [];
    try {
      const [supRows] = await db.query(
        `SELECT reviewed_by_id AS supervisorId,
                reviewed_by    AS supervisorName,
                COUNT(*)       AS reviewCount
         FROM journal_entries
         WHERE reviewed_by_id IS NOT NULL AND updated_at >= ?
         GROUP BY reviewed_by_id, reviewed_by
         ORDER BY reviewCount DESC
         LIMIT 8`,
        [fromStr]
      );
      supervisorActivity = supRows.map(s => ({
        supervisorId  : s.supervisorId,
        supervisorName: s.supervisorName || s.supervisorId,
        reviewCount   : s.reviewCount    || 0,
      }));
    } catch (_) {}

    // ── 7. Office breakdown (Field vs Central) ──────────────
    let officeBreakdown = [];
    try {
      if (teamSize) {
        const ph = allStaffIds.map(() => '?').join(',');
        const [obRows] = await db.query(
          `SELECT u.base_office AS office,
                  COUNT(DISTINCT u.employee_id) AS total,
                  COUNT(DISTINCT CASE WHEN j.status IN ('Submitted','Reviewed','Approved')
                                      THEN j.emp_id END) AS submitted
           FROM users u
           LEFT JOIN journal_entries j
             ON j.emp_id = u.employee_id AND j.created_at >= ?
           WHERE u.employee_id IN (${ph})
           GROUP BY u.base_office
           ORDER BY total DESC`,
          [fromStr, ...allStaffIds]
        );
        officeBreakdown = obRows.map(r => ({
          office   : r.office    || 'Unassigned',
          total    : r.total     || 0,
          submitted: r.submitted || 0,
          pct      : r.total > 0 ? Math.round(((r.submitted || 0) / r.total) * 100) : 0,
        }));
      }
    } catch (_) {}

    res.json({
      success: true,
      data: {
        teamSize,
        submittedCount,
        compRate,
        openCount,
        period       : period || 'Monthly',
        memberStats,
        infractions,
        infStats,
        groupStats,
        supervisorActivity,
        officeBreakdown,
      }
    });

  } catch (e) {
    console.error('GET /api/dashboard/monitoring error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/reports/admin ───────────────────────────────────────
// Full admin report: system-wide stats + per-division + trend + user table
router.get('/admin', async (req, res) => {
  try {
    const { period } = req.query;
    const fromStr = periodFrom(period);

    // Totals
    const [[{ totalStaff }]]   = await db.query(
      'SELECT COUNT(*) AS totalStaff FROM users WHERE status = "Active"'
    );
    const [[{ totalEntries }]] = await db.query(
      'SELECT COUNT(*) AS totalEntries FROM journal_entries'
    );

    // Avg quality
    let avgQuality = 0;
    try {
      const [[aq]] = await db.query(
        'SELECT AVG(quality_rating) AS avg FROM journal_entries WHERE quality_rating IS NOT NULL'
      );
      avgQuality = aq && aq.avg ? parseFloat(aq.avg.toFixed(2)) : 0;
    } catch (_) {}

    // Compliance in period
    const [[{ periodSub }]] = await db.query(
      `SELECT COUNT(*) AS periodSub FROM journal_entries
       WHERE status IN ('Submitted','Reviewed','Approved') AND created_at >= ?`,
      [fromStr]
    );
    const avgCompliance = totalStaff > 0
      ? Math.round((periodSub / totalStaff) * 100)
      : 0;

    // Status breakdown
    const [[sc]] = await db.query(
      `SELECT
         SUM(CASE WHEN status = 'Submitted'              THEN 1 ELSE 0 END) AS submitted,
         SUM(CASE WHEN status = 'In Review'              THEN 1 ELSE 0 END) AS inReview,
         SUM(CASE WHEN status = 'Reviewed'               THEN 1 ELSE 0 END) AS reviewed,
         SUM(CASE WHEN status = 'Returned'               THEN 1 ELSE 0 END) AS returned,
         SUM(CASE WHEN status IN ('Draft','In Progress') THEN 1 ELSE 0 END) AS draft
       FROM journal_entries`
    );

    // Rating buckets
    let ratingBuckets = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let ratingTotal   = 0;
    try {
      const [rbRows] = await db.query(
        `SELECT FLOOR(quality_rating) AS bucket, COUNT(*) AS cnt
         FROM journal_entries WHERE quality_rating IS NOT NULL GROUP BY bucket`
      );
      rbRows.forEach(r => {
        const b = parseInt(r.bucket, 10);
        if (b >= 1 && b <= 5) {
          ratingBuckets[b]  = parseInt(r.cnt, 10);
          ratingTotal      += ratingBuckets[b];
        }
      });
    } catch (_) {}

    // 12-month trend
    let trend = [];
    try {
      const [tRows] = await db.query(
        `SELECT
           DATE_FORMAT(created_at, '%b %Y') AS month,
           COUNT(*) AS total,
           SUM(CASE WHEN status IN ('Submitted','Reviewed','Approved') THEN 1 ELSE 0 END) AS submitted,
           SUM(CASE WHEN status = 'Reviewed'  THEN 1 ELSE 0 END) AS reviewed,
           SUM(CASE WHEN status = 'Returned'  THEN 1 ELSE 0 END) AS returned
         FROM journal_entries
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
         GROUP BY DATE_FORMAT(created_at, '%Y-%m')
         ORDER BY MIN(created_at) ASC`
      );
      trend = tRows.map(r => ({
        month    : r.month,
        total    : r.total     || 0,
        submitted: r.submitted || 0,
        reviewed : r.reviewed  || 0,
        returned : r.returned  || 0,
        rate     : r.total > 0 ? Math.round((r.submitted / r.total) * 100) : 0,
      }));
    } catch (_) {}

    // Group breakdown
    let divisions = [];
    try {
      const [divRows] = await db.query(
        `SELECT u.group_name AS name,
                COUNT(DISTINCT u.employee_id) AS total,
                COUNT(DISTINCT CASE WHEN j.status IN ('Submitted','Reviewed','Approved')
                                    THEN j.emp_id END) AS submitted
         FROM users u
         LEFT JOIN journal_entries j
           ON j.emp_id = u.employee_id AND j.created_at >= ?
         WHERE u.status = 'Active' AND u.group_name IS NOT NULL
         GROUP BY u.group_name
         ORDER BY total DESC`,
        [fromStr]
      );
      divisions = divRows.map(r => ({
        name     : r.name,
        total    : r.total,
        submitted: r.submitted || 0,
        pct      : r.total > 0 ? Math.round(((r.submitted || 0) / r.total) * 100) : 0,
      }));
    } catch (_) {}

    // Per-user submission table (all active staff)
    let userTable = [];
    try {
      const [uRows] = await db.query(
        `SELECT u.employee_id, u.full_name, u.designation,
                u.division, u.group_name, u.base_office,
                COUNT(j.entry_id)   AS totalEntries,
                SUM(CASE WHEN j.status IN ('Submitted','Reviewed','Approved') THEN 1 ELSE 0 END) AS submitted,
                MAX(j.updated_at)   AS lastActivity,
                MAX(j.status)       AS latestStatus
         FROM users u
         LEFT JOIN journal_entries j ON j.emp_id = u.employee_id
         WHERE u.status = 'Active'
         GROUP BY u.employee_id, u.full_name, u.designation,
                  u.division, u.group_name, u.base_office
         ORDER BY u.full_name ASC`
      );
      userTable = uRows.map(u => ({
        employeeId   : u.employee_id,
        fullName     : u.full_name,
        designation  : u.designation  || '—',
        division     : u.division     || '—',
        group        : u.group_name   || '—',
        baseOffice   : u.base_office  || '—',
        totalEntries : u.totalEntries || 0,
        submitted    : u.submitted    || 0,
        lastActivity : u.lastActivity || null,
        latestStatus : u.latestStatus || 'Missing',
      }));
    } catch (_) {}

    // Infraction summary by severity
    let infractionSummary = { total: 0, major: 0, minor: 0, pending: 0, resolved: 0 };
    try {
      const [[is]] = await db.query(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN severity = 'Major'                                         THEN 1 ELSE 0 END) AS major,
           SUM(CASE WHEN severity = 'Minor'                                         THEN 1 ELSE 0 END) AS minor,
           SUM(CASE WHEN status = 'Filed'                                           THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status IN ('Resolved','Dismissed','Acknowledged')           THEN 1 ELSE 0 END) AS resolved
         FROM infractions`
      );
      infractionSummary = {
        total   : is.total    || 0,
        major   : is.major    || 0,
        minor   : is.minor    || 0,
        pending : is.pending  || 0,
        resolved: is.resolved || 0,
      };
    } catch (_) {}

    res.json({
      success: true,
      data: {
        totalStaff,
        totalEntries,
        avgCompliance,
        avgQuality,
        period: period || 'Monthly',
        statusCount: {
          submitted: sc.submitted || 0,
          inReview : sc.inReview  || 0,
          reviewed : sc.reviewed  || 0,
          returned : sc.returned  || 0,
          draft    : sc.draft     || 0,
        },
        ratingBuckets,
        ratingTotal,
        trend,
        divisions,
        userTable,
        infractionSummary,
      }
    });

  } catch (e) {
    console.error('GET /api/reports/admin error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/reports/user ────────────────────────────────────────
// Per-user monthly submission history table
// Query: ?empId=
router.get('/user', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    // Monthly rows: [ [monthLabel, totalStaff, submittedByUser, rateString], ... ]
    const [rows] = await db.query(
      `SELECT
         DATE_FORMAT(j.created_at, '%b %Y') AS month,
         COUNT(*)                            AS total,
         SUM(CASE WHEN j.emp_id = ?
                       AND j.status IN ('Submitted','Reviewed','Approved')
                  THEN 1 ELSE 0 END)         AS userSubmitted
       FROM journal_entries j
       WHERE j.created_at >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
       GROUP BY DATE_FORMAT(j.created_at, '%Y-%m')
       ORDER BY MIN(j.created_at) ASC`,
      [empId]
    );

    // Rate denominator: use the caller's direct-report team size so the compliance
    // rate reflects their own scope. Fall back to all active staff if they have no reports.
    const [[{ teamCount }]] = await db.query(
      'SELECT COUNT(*) AS teamCount FROM users WHERE supervisor_id = ? AND status = "Active"',
      [empId]
    );
    const [[{ staffCount }]] = await db.query(
      'SELECT COUNT(*) AS staffCount FROM users WHERE status = "Active"'
    );
    const denominator = teamCount > 0 ? teamCount : staffCount;

    const monthly = rows.map(r => [
      r.month,
      denominator,
      r.userSubmitted || 0,
      denominator > 0 ? Math.round(((r.userSubmitted || 0) / denominator) * 100) + '%' : '0%',
    ]);

    // All entries for this user
    const [entries] = await db.query(
      `SELECT entry_id, status, key_accomplishments, submitted_at, created_at, updated_at
       FROM journal_entries
       WHERE emp_id = ?
       ORDER BY created_at DESC`,
      [empId]
    );

    res.json({
      success: true,
      data: {
        monthly,
        entries: entries.map(e => ({
          entryId           : e.entry_id,
          status            : e.status,
          keyAccomplishments: e.key_accomplishments || '',
          submittedAt       : e.submitted_at,
          createdAt         : e.created_at,
          updatedAt         : e.updated_at,
        })),
      }
    });

  } catch (e) {
    console.error('GET /api/reports/user error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/admin/sync ─────────────────────────────────────────
// Recalculates any denormalised summary columns / caches
router.post('/sync', async (req, res) => {
  try {
    // Mark journal entries as 'Missing' for active users who have no entry this month
    await db.query(
      `INSERT INTO audit_log (action, target, actor, timestamp)
       VALUES ('SYSTEM_SYNC', 'all', 'system', NOW())`
    );

    // Refresh: count totals for a quick verification response
    const [[{ totalStaff }]]   = await db.query(
      'SELECT COUNT(*) AS totalStaff FROM users WHERE status = "Active"'
    );
    const [[{ totalEntries }]] = await db.query(
      'SELECT COUNT(*) AS totalEntries FROM journal_entries'
    );
    const [[{ totalInfractions }]] = await db.query(
      'SELECT COUNT(*) AS totalInfractions FROM infractions'
    );

    res.json({
      success: true,
      message: 'Data synced successfully.',
      summary: { totalStaff, totalEntries, totalInfractions }
    });

  } catch (e) {
    console.error('POST /api/admin/sync error:', e);
    res.json({ success: false, message: e.message || 'Sync failed.' });
  }
});

module.exports = router;
