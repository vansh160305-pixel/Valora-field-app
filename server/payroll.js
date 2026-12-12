import { safeJsonParse } from './auth.js';
import { getAllSettings } from './db.js';
import {
  getDayOfWeekFromDateStr,
  getDaysRemainingInMonthIST,
  getMonthKeyIST,
  getMonthRange,
  getPreviousMonthKey,
  isScheduledWorkday,
  listDatesInMonth,
  nowIST,
  todayIST,
} from './time.js';

export function computeDealerRanking({ rank_turnover, rank_experience, rank_payment_term, rank_behaviour }) {
  const scores = [rank_turnover, rank_experience, rank_payment_term, rank_behaviour]
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v >= 1 && v <= 5);
  if (scores.length === 0) {
    return { overall_rank_score: null, dealer_tier: null };
  }
  const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100;
  let tier = 'Tier C';
  if (avg >= 4.0) tier = 'Tier A';
  else if (avg >= 2.8) tier = 'Tier B';
  return { overall_rank_score: avg, dealer_tier: tier };
}

async function computeAchievedSalesForMonth(db, userId, monthKey, manualAchieved) {
  if (manualAchieved != null && Number(manualAchieved) > 0) {
    return Number(manualAchieved);
  }
  const { start, end } = getMonthRange(monthKey);
  const { rows: visits } = await db.query(
    'SELECT order_value_inr FROM dealer_visits WHERE user_id = ? AND visit_date >= ? AND visit_date <= ?',
    [userId, start, end]
  );
  const visitSales = visits.reduce((s, v) => s + Number(v.order_value_inr || 0), 0);

  const { rows: mats } = await db.query(
    'SELECT agreed_value_inr FROM weekly_lead_maturity WHERE user_id = ? AND week_start_date >= ? AND week_start_date <= ?',
    [userId, start, end]
  );
  const matSales = mats.reduce((s, m) => s + Number(m.agreed_value_inr || 0), 0);
  return Math.max(visitSales, matSales, Number(manualAchieved || 0));
}

export async function getMonthlyTargetState(db, userId, monthKey = getMonthKeyIST(), _depth = 0) {
  const settings = await getAllSettings(db);
  const pt = settings.payroll_targets || {};
  const multiplier = Number(pt.targetSalaryMultiplier ?? 120);
  const reminderDays = Number(pt.monthEndReminderDays ?? 7);

  const emp = await db.get('SELECT id, monthly_salary FROM users WHERE id = ?', [userId]);
  const salary = Number(emp?.monthly_salary || 0);
  const salaryDerivedTarget = Math.round(salary * multiplier);

  const row = await db.get('SELECT * FROM monthly_sales_targets WHERE user_id = ? AND month_key = ?', [
    userId,
    monthKey,
  ]);

  let carryoverAdjustment = Number(row?.carryover_adjustment_inr ?? 0);
  // Compute dynamic carryover from previous month when not explicitly overridden by admin
  if (_depth < 3) {
    const prevKey = getPreviousMonthKey(monthKey);
    const prevRow = await db.get('SELECT * FROM monthly_sales_targets WHERE user_id = ? AND month_key = ?', [
      userId,
      prevKey,
    ]);
    if (prevRow || salaryDerivedTarget > 0) {
      const prevState = prevRow ? await getMonthlyTargetState(db, userId, prevKey, _depth + 1) : null;
      if (prevState && prevState.effectiveTarget > 0) {
        const prevVariance = prevState.achievedSales - prevState.effectiveTarget;
        // Above target -> surplus deducted from next month's target (negative adjustment)
        // Below target -> shortfall added to next month's target (positive adjustment)
        carryoverAdjustment = Math.round(-prevVariance);
      }
    }
  }

  const baseTarget =
    row?.admin_override_target_inr != null
      ? Number(row.admin_override_target_inr)
      : row?.employee_custom_target_inr != null
        ? Number(row.employee_custom_target_inr)
        : row?.base_target_inr != null && Number(row.base_target_inr) > 0
          ? Number(row.base_target_inr)
          : salaryDerivedTarget;

  const effectiveTarget = Math.max(0, Math.round(baseTarget + carryoverAdjustment));
  const achievedSales = await computeAchievedSalesForMonth(db, userId, monthKey, row?.achieved_sales_inr);
  const remainingToTarget = Math.max(0, Math.round(effectiveTarget - achievedSales));
  const achievementPct = effectiveTarget > 0 ? Math.round((achievedSales / effectiveTarget) * 1000) / 10 : 0;

  const currentMonthKey = getMonthKeyIST();
  const daysRemainingInMonth = monthKey === currentMonthKey ? getDaysRemainingInMonthIST() : 0;
  const showReminderPopup =
    monthKey === currentMonthKey &&
    daysRemainingInMonth <= reminderDays &&
    effectiveTarget > 0 &&
    achievedSales < effectiveTarget;

  return {
    monthKey,
    baseTarget,
    carryoverAdjustment,
    effectiveTarget,
    achievedSales,
    remainingToTarget,
    achievementPct,
    employeeCustomTarget: row?.employee_custom_target_inr ?? null,
    adminOverrideTarget: row?.admin_override_target_inr ?? null,
    notes: row?.notes || '',
    daysRemainingInMonth,
    reminderWindowDays: reminderDays,
    showReminderPopup,
  };
}

export async function saveMonthlyTarget(db, userId, monthKey, updates, actorUserId) {
  const existing = await db.get('SELECT * FROM monthly_sales_targets WHERE user_id = ? AND month_key = ?', [
    userId,
    monthKey,
  ]);
  const state = await getMonthlyTargetState(db, userId, monthKey);
  const now = nowIST();

  const employeeCustom =
    updates.employee_custom_target_inr !== undefined
      ? updates.employee_custom_target_inr != null
        ? Number(updates.employee_custom_target_inr)
        : null
      : existing?.employee_custom_target_inr ?? null;

  const adminOverride =
    updates.admin_override_target_inr !== undefined
      ? updates.admin_override_target_inr != null
        ? Number(updates.admin_override_target_inr)
        : null
      : existing?.admin_override_target_inr ?? null;

  const baseTarget =
    updates.base_target_inr !== undefined ? Number(updates.base_target_inr) : state.baseTarget;

  const achievedSales =
    updates.achieved_sales_inr !== undefined ? Number(updates.achieved_sales_inr) : state.achievedSales;

  const carryover =
    updates.carryover_adjustment_inr !== undefined
      ? Number(updates.carryover_adjustment_inr)
      : state.carryoverAdjustment;

  const effectiveTarget = Math.max(
    0,
    Math.round((adminOverride ?? employeeCustom ?? baseTarget) + carryover)
  );
  const notes = updates.notes !== undefined ? String(updates.notes) : existing?.notes || '';

  if (existing) {
    await db.run(
      `UPDATE monthly_sales_targets
       SET base_target_inr = ?, carryover_adjustment_inr = ?, effective_target_inr = ?,
           achieved_sales_inr = ?, employee_custom_target_inr = ?, admin_override_target_inr = ?,
           notes = ?, updated_by_user_id = ?, updated_at = ?
       WHERE id = ?`,
      [
        baseTarget,
        carryover,
        effectiveTarget,
        achievedSales,
        employeeCustom,
        adminOverride,
        notes,
        actorUserId,
        now,
        existing.id,
      ]
    );
  } else {
    await db.insert(
      `INSERT INTO monthly_sales_targets
       (user_id, month_key, base_target_inr, carryover_adjustment_inr, effective_target_inr,
        achieved_sales_inr, employee_custom_target_inr, admin_override_target_inr, notes, updated_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        monthKey,
        baseTarget,
        carryover,
        effectiveTarget,
        achievedSales,
        employeeCustom,
        adminOverride,
        notes,
        actorUserId,
        now,
        now,
      ]
    );
  }
  return getMonthlyTargetState(db, userId, monthKey);
}

// ADMIN-ONLY: Salary leave deduction + monthly incentive computation
export async function computeEmployeePayrollAndIncentive(db, employee, monthKey = getMonthKeyIST()) {
  const settings = await getAllSettings(db);
  const schedule = settings.schedule || {};
  const pt = settings.payroll_targets || {};
  const rules = settings.incentive_rules || {};

  const salary = Number(employee.monthly_salary || 0);
  const paidLeaveAllowance = Number(pt.paidMonthlyLeaves ?? 1);
  const { start, end, daysInMonth } = getMonthRange(monthKey);
  const today = todayIST();
  const empWorkDays = employee.work_days ? safeJsonParse(employee.work_days, null) : null;
  const empSchedule = empWorkDays ? { ...schedule, workDays: empWorkDays } : schedule;

  const allDates = listDatesInMonth(monthKey);
  const sundaysCount = allDates.filter((d) => getDayOfWeekFromDateStr(d) === 0).length;
  const scheduledWorkingDates = allDates.filter((d) => isScheduledWorkday(d, empSchedule));
  const elapsedWorkingDates = scheduledWorkingDates.filter((d) => d < today || (monthKey < getMonthKeyIST()));

  const { rows: attRows } = await db.query(
    'SELECT * FROM attendance_logs WHERE user_id = ? AND work_date >= ? AND work_date <= ?',
    [employee.id, start, end]
  );
  const attMap = new Map(attRows.map((a) => [a.work_date, a]));

  let presentDays = 0;
  let leavesOrAbsences = 0;
  for (const d of allDates) {
    const rec = attMap.get(d);
    if (rec) {
      if (['PRESENT', 'LATE', 'CORRECTED_PRESENT'].includes(rec.status)) {
        presentDays += 1;
      } else if (['ABSENT', 'LEAVE'].includes(rec.status)) {
        leavesOrAbsences += 1;
      }
    } else if (elapsedWorkingDates.includes(d)) {
      // Elapsed past scheduled working day without punch-in counts as leave/absent
      leavesOrAbsences += 1;
    }
  }

  const workingDaysBasis =
    pt.deductionBasis === '30_days' ? 30 : Math.max(1, scheduledWorkingDates.length);
  const excessLeaves = Math.max(0, leavesOrAbsences - paidLeaveAllowance);
  const perDaySalary = workingDaysBasis > 0 ? salary / workingDaysBasis : 0;
  const leaveDeductionInr = Math.round(excessLeaves * perDaySalary);
  const netSalaryInr = Math.max(0, Math.round(salary - leaveDeductionInr));

  const elapsedWorkCount = Math.max(1, elapsedWorkingDates.length + (attMap.has(today) ? 1 : 0));
  const attendancePct = Math.min(100, Math.round((presentDays / elapsedWorkCount) * 1000) / 10);

  const { rows: visits } = await db.query(
    'SELECT id FROM dealer_visits WHERE user_id = ? AND visit_date >= ? AND visit_date <= ?',
    [employee.id, start, end]
  );
  const visitsCount = visits.length;

  const targetState = await getMonthlyTargetState(db, employee.id, monthKey);

  const minTargetPct = Number(rules.minTargetPct ?? 100);
  const minAttendancePct = Number(rules.minAttendancePct ?? 85);
  const minVisitsCount = Number(rules.minVisitsCount ?? 15);
  const gstRatePct = Number(rules.gstRatePct ?? 18);
  const gstDivisor = 1 + gstRatePct / 100;
  const surplusBonusMultiplier = Number(rules.surplusBonusMultiplier ?? 0.5);
  const flatBonus = Number(rules.flatBonusInr ?? 0);

  const criteria = {
    targetMet: targetState.effectiveTarget > 0 && targetState.achievementPct >= minTargetPct,
    attendanceMet: attendancePct >= minAttendancePct,
    visitsMet: visitsCount >= minVisitsCount,
  };
  const deservesBonus = Boolean(criteria.targetMet && criteria.attendanceMet && criteria.visitsMet);

  const excessSalesInr = Math.max(0, Math.round(targetState.achievedSales - targetState.effectiveTarget));
  const excessWithoutGstInr = Math.round((excessSalesInr / gstDivisor) * 100) / 100;

  let recommendedBonusInr = 0;
  if (deservesBonus) {
    recommendedBonusInr = Math.round(excessWithoutGstInr * surplusBonusMultiplier + flatBonus);
  }

  const savedIncentive = await db.get(
    'SELECT * FROM monthly_incentives WHERE user_id = ? AND month_key = ?',
    [employee.id, monthKey]
  );

  return {
    employeeId: employee.id,
    employeeName: employee.name,
    phone: employee.phone,
    monthKey,
    daysInMonth,
    sundaysCount,
    scheduledWorkingDays: scheduledWorkingDates.length,
    presentDays,
    leavesOrAbsences,
    paidLeaveAllowance,
    excessLeaves,
    monthlySalaryInr: salary,
    perDaySalaryInr: Math.round(perDaySalary),
    leaveDeductionInr,
    netSalaryInr,
    attendancePct,
    visitsCount,
    targetState,
    incentive: {
      deservesBonus,
      criteria,
      excessSalesInr,
      gstDivisor,
      excessWithoutGstInr,
      surplusBonusMultiplier,
      recommendedBonusInr,
      approvedBonusInr: savedIncentive?.approved_bonus_inr ?? recommendedBonusInr,
      status: savedIncentive?.status || (deservesBonus ? 'PENDING' : 'INELIGIBLE'),
      adminNote: savedIncentive?.admin_note || '',
    },
  };
}
