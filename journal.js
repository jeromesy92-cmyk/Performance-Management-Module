/**
 * src/routes/journal.js
 * Handles: submit, dropdowns, history, entry by id, supervisor review
 */

const express = require('express');
const router  = express.Router();
const db      = require('../config/db');

// ── POST /api/journal/submit ─────────────────────────────────────
// Called by: submitJournalEntry(payload) — drafts, partC saves, and final submit
// Body: full journal payload. Frontend sends `employeeId`; also accept `empId`.
router.post('/submit', async (req, res) => {
  try {
    const payload = req.body;

    // Frontend sends `employeeId`, backend comment says `empId` — accept both
    const empId = payload.empId || payload.employeeId;
    if (!empId) return res.json({ success: false, message: 'Missing employee ID.' });

    const {
      entryId,
      employeeName, dateFiled, designation, division,
      baseOffice, group, sectionType, sectionRole,
      status, partCPhase,
      keyAccomplishments, challenges, learnings, nextPeriodGoals,
      supervisorReview, supervisorNotes, reviewedBy, reviewedById,
    } = payload;

    const now = new Date();

    if (entryId) {
      // ── UPDATE existing entry ──────────────────────────────────
      await db.query(
        `UPDATE journal_entries SET
           emp_name            = ?,
           status              = ?,
           part_c_phase        = ?,
           key_accomplishments = ?,
           challenges          = ?,
           learnings           = ?,
           next_period_goals   = ?,
           supervisor_review   = ?,
           supervisor_notes    = ?,
           reviewed_by         = ?,
           reviewed_by_id      = ?,
           submitted_at        = CASE WHEN ? = 'Submitted' AND submitted_at IS NULL THEN ? ELSE submitted_at END,
           updated_at          = ?
         WHERE entry_id = ?`,
        [
          employeeName || null,
          status       || 'Draft',
          partCPhase   || 0,
          keyAccomplishments || null,
          challenges         || null,
          learnings          || null,
          nextPeriodGoals    || null,
          supervisorReview   || null,
          supervisorNotes    || null,
          reviewedBy         || null,
          reviewedById       || null,
          status, now,   // for the CASE expression
          now,
          entryId,
        ]
      );
      return res.json({ success: true, entryId });
    }

    // ── INSERT new entry ─────────────────────────────────────────
    const newEntryId = 'JE-' + empId + '-' + Date.now();
    await db.query(
      `INSERT INTO journal_entries
         (entry_id, emp_id, emp_name, status, part_c_phase,
          key_accomplishments, challenges, learnings, next_period_goals,
          supervisor_review, supervisor_notes, reviewed_by, reviewed_by_id,
          submitted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newEntryId,
        empId,
        employeeName   || null,
        status         || 'Draft',
        partCPhase     || 0,
        keyAccomplishments || null,
        challenges         || null,
        learnings          || null,
        nextPeriodGoals    || null,
        supervisorReview   || null,
        supervisorNotes    || null,
        reviewedBy         || null,
        reviewedById       || null,
        status === 'Submitted' ? now : null,
        now,
        now,
      ]
    );

    res.json({ success: true, entryId: newEntryId, submissionId: newEntryId });

  } catch (e) {
    console.error('POST /api/journal/submit error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/journal/dropdowns ───────────────────────────────────
// Called by: getJournalDropdowns(CU.empId)
// Query: ?empId=
router.get('/dropdowns', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    // Get the latest journal entry for this employee to know their current phase
    const [[latestEntry]] = await db.query(
      `SELECT entry_id, part_c_phase, supervisor_review, reviewed_by_id
       FROM journal_entries
       WHERE emp_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [empId]
    );

    const partCPhase = latestEntry ? (latestEntry.part_c_phase || 0) : 0;
const supervisorPartCDone = partCPhase >= 3;

    // If phase >= 3, fetch supervisor's partC data so staff can see it
    let supervisorData = null;
    if (partCPhase >= 3 && latestEntry && latestEntry.supervisor_review) {
      try {
        supervisorData = JSON.parse(latestEntry.supervisor_review);
      } catch (e) {
        supervisorData = { raw: latestEntry.supervisor_review };
      }
    }

   res.json({
  success          : true,
  partCPhase,
  supervisorPartCDone,   // ← now driven by part_c_phase, not JSON parsing
  supervisorData,
});

  } catch (e) {
    console.error('GET /api/journal/dropdowns error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/journal/history ─────────────────────────────────────
// Called by: getMyJournalHistory(empId)
// Query: ?empId=
router.get('/history', async (req, res) => {
  try {
    const { empId } = req.query;
    if (!empId) return res.json({ success: false, message: 'Missing empId.' });

    const [entries] = await db.query(
      `SELECT entry_id, emp_id, emp_name, status, part_c_phase,
              key_accomplishments, challenges, learnings, next_period_goals,
              supervisor_review, supervisor_notes, reviewed_by, reviewed_by_id,
              submitted_at, created_at, updated_at
       FROM journal_entries
       WHERE emp_id = ?
       ORDER BY created_at DESC`,
      [empId]
    );

    // Map to the shape the frontend expects
    const mapped = entries.map(e => ({
      entryId           : e.entry_id,
      empId             : e.emp_id,
      empName           : e.emp_name,
      status            : e.status,
      partCPhase        : e.part_c_phase,
      keyAccomplishments: e.key_accomplishments || '',
      challenges        : e.challenges          || '',
      learnings         : e.learnings           || '',
      nextPeriodGoals   : e.next_period_goals   || '',
      supervisorReview  : e.supervisor_review   || '',
      supervisorNotes   : e.supervisor_notes    || '',
      reviewedBy        : e.reviewed_by         || '',
      reviewedById      : e.reviewed_by_id      || '',
      submittedAt       : e.submitted_at,
      createdAt         : e.created_at,
      updatedAt         : e.updated_at,
      // Aliases the frontend renderJHEntry() also checks
      date              : e.submitted_at || e.created_at,
      summary           : e.key_accomplishments || '',
    }));

    res.json({ success: true, data: { entries: mapped }, entries: mapped });

  } catch (e) {
    console.error('GET /api/journal/history error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── GET /api/journal/entry ───────────────────────────────────────
// Called by: getJournalEntryById(entryId)
// Query: ?entryId=
router.get('/entry', async (req, res) => {
  try {
    const { entryId } = req.query;
    if (!entryId) return res.json({ success: false, message: 'Missing entryId.' });

    const [[row]] = await db.query(
      `SELECT entry_id, emp_id, emp_name, status, part_c_phase,
              key_accomplishments, challenges, learnings, next_period_goals,
              supervisor_review, supervisor_notes, reviewed_by, reviewed_by_id,
              submitted_at, created_at, updated_at
       FROM journal_entries
       WHERE entry_id = ? LIMIT 1`,
      [entryId]
    );

    if (!row) return res.json({ success: false, message: 'Entry not found.' });

    const entry = {
      entryId           : row.entry_id,
      empId             : row.emp_id,
      employeeId        : row.emp_id,   // alias for frontend compat
      empName           : row.emp_name,
      status            : row.status,
      partCPhase        : row.part_c_phase,
      keyAccomplishments: row.key_accomplishments || '',
      challenges        : row.challenges          || '',
      learnings         : row.learnings           || '',
      nextPeriodGoals   : row.next_period_goals   || '',
      supervisorReview  : row.supervisor_review   || '',
      supervisorNotes   : row.supervisor_notes    || '',
      reviewedBy        : row.reviewed_by         || '',
      reviewedById      : row.reviewed_by_id      || '',
      submittedAt       : row.submitted_at,
      createdAt         : row.created_at,
      updatedAt         : row.updated_at,
    };

    res.json({ success: true, entry });

  } catch (e) {
    console.error('GET /api/journal/entry error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── POST /api/journal/review ─────────────────────────────────────
// Called by: saveSupervisorReview(rid, CU.empId, reviewData)
// Body: { entryId, reviewerId, reviewData }
router.post('/review', async (req, res) => {
  try {
    const { entryId, reviewerId, reviewData } = req.body;
    if (!entryId || !reviewerId)
      return res.json({ success: false, message: 'Missing required fields.' });

    // Read current phase from DB — never trust the client for phase
    const [[current]] = await db.query(
      'SELECT part_c_phase FROM journal_entries WHERE entry_id = ? LIMIT 1',
      [entryId]
    );
    if (!current) return res.json({ success: false, message: 'Entry not found.' });

    const currentPhase = current.part_c_phase || 0;

    // The supervisor calls /review only when submitting the FULL Part D review
    // (after both C1+C2 and C7-C9 are done via /submit).
    // At that point, phase should already be 3 from saveSfePhase2().
    // We force it to 3 here as the canonical "supervisor fully done" state.
    const finalPhase = 3;

    const [[reviewer]] = await db.query(
      'SELECT full_name FROM users WHERE employee_id = ? LIMIT 1',
      [reviewerId]
    );
    const reviewerName = reviewer ? reviewer.full_name : reviewerId;

    await db.query(
      `UPDATE journal_entries SET
         supervisor_review = ?,
         reviewed_by       = ?,
         reviewed_by_id    = ?,
         part_c_phase      = ?,
         status            = 'Reviewed',
         updated_at        = NOW()
       WHERE entry_id = ?`,
      [JSON.stringify(reviewData || {}), reviewerName, reviewerId, finalPhase, entryId]
    );

    res.json({ success: true, partCPhase: finalPhase });

  } catch (e) {
    console.error('POST /api/journal/review error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

// ── DELETE /api/journal/entry ────────────────────────────────
// Called by: tlDeleteEntry(entryId) and tlBulkDelete()
// Query: ?entryId=
router.delete('/entry', async (req, res) => {
  try {
    const { entryId } = req.query;
    if (!entryId) return res.json({ success: false, message: 'Missing entryId.' });

    const [[row]] = await db.query(
      'SELECT entry_id FROM journal_entries WHERE entry_id = ? LIMIT 1',
      [entryId]
    );
    if (!row) return res.json({ success: false, message: 'Entry not found.' });

    await db.query('DELETE FROM journal_entries WHERE entry_id = ?', [entryId]);
    res.json({ success: true, entryId });

  } catch (e) {
    console.error('DELETE /api/journal/entry error:', e);
    res.json({ success: false, message: e.message || 'Server error.' });
  }
});

module.exports = router;
