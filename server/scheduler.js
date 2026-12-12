import cron from 'node-cron';
import { getAllSettings, getSetting } from './db.js';
import { generateExcelReportBuffer, resolvePeriodRange, saveReportBackup, sendScheduledReportEmail } from './reports.js';
import { getISTParts, isPastCutoffIST, isScheduledWorkday, nowIST, todayIST } from './time.js';

export async function enforceAttendanceCutoff(db, targetDate = todayIST()) {
  const schedule = await getSetting(db, 'schedule');
  if (!isScheduledWorkday(targetDate, schedule)) {
    return { markedAbsent: 0, skippedReason: 'non_working_or_holiday' };
  }

  const today = todayIST();
  if (targetDate === today && !isPastCutoffIST(schedule?.cutoffTime || '10:30')) {
    return { markedAbsent: 0, skippedReason: 'before_cutoff' };
  }

  const { rows: employees } = await db.query(
    "SELECT id, work_days FROM users WHERE role = 'employee' AND active = 1",
    []
  );

  const now = nowIST();
  let markedAbsent = 0;

  for (const emp of employees) {
    const empSchedule = emp.work_days ? { ...schedule, workDays: JSON.parse(emp.work_days) } : schedule;
    if (!isScheduledWorkday(targetDate, empSchedule)) continue;

    const existing = await db.get(
      'SELECT id FROM attendance_logs WHERE user_id = ? AND work_date = ?',
      [emp.id, targetDate]
    );
    if (!existing) {
      await db.insert(
        `INSERT INTO attendance_logs (user_id, work_date, status, notes, created_at, updated_at)
         VALUES (?, ?, 'ABSENT', ?, ?, ?)`,
        [emp.id, targetDate, `Auto-marked ABSENT after ${schedule?.cutoffTime || '10:30'} IST cutoff`, now, now]
      );
      markedAbsent += 1;
    }
  }

  return { markedAbsent };
}

export function startScheduler(db) {
  let lastReportRunKey = '';

  // Check every 5 minutes in Asia/Kolkata context
  const task = cron.schedule('*/5 * * * *', async () => {
    try {
      await enforceAttendanceCutoff(db, todayIST());

      const settings = await getAllSettings(db);
      const reports = settings.reports || {};
      const ist = getISTParts();
      const sendTime = reports.sendTime || '20:30';

      if (ist.timeStr >= sendTime) {
        const freq = reports.frequency || 'daily';
        let shouldRun = false;
        if (freq === 'daily') shouldRun = true;
        else if (freq === 'weekly' && new Date().getDay() === 0) shouldRun = true;
        else if (freq === 'monthly' && ist.day === '01') shouldRun = true;

        const runKey = `${freq}:${ist.dateStr}`;
        if (shouldRun && lastReportRunKey !== runKey && (reports.autoEmailEnabled || reports.localBackupEnabled)) {
          lastReportRunKey = runKey;
          const range = resolvePeriodRange(freq);
          const filename = `valora-report-${freq}-${range.start}-to-${range.end}.xlsx`;
          const { buffer, data } = await generateExcelReportBuffer(db, range.start, range.end, freq);

          let backupPath = null;
          if (reports.localBackupEnabled) {
            backupPath = saveReportBackup(buffer, filename, reports.backupDir || './backups');
          }

          let emailStatus = 'disabled';
          if (reports.autoEmailEnabled) {
            const res = await sendScheduledReportEmail(db, buffer, filename, data.range, data.totals);
            emailStatus = res.status;
          }

          await db.insert(
            `INSERT INTO report_runs (period, start_date, end_date, trigger_type, email_status, backup_path, created_at)
             VALUES (?, ?, ?, 'scheduled_email', ?, ?, ?)`,
            [freq, range.start, range.end, emailStatus, backupPath, nowIST()]
          );
        }
      }
    } catch (err) {
      console.error('[Scheduler] Error:', err.message);
    }
  });

  return () => task.stop();
}
