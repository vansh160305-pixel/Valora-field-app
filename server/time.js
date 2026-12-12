// Asia/Kolkata (IST, UTC+05:30) date/time helpers

const IST_TZ = 'Asia/Kolkata';

export function getISTParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour,
    minute: parts.minute,
    second: parts.second,
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    timeStr: `${hour}:${parts.minute}`,
    isoIST: `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}+05:30`,
  };
}

export function todayIST() {
  return getISTParts().dateStr;
}

export function nowIST() {
  return getISTParts().isoIST;
}

export function getDayOfWeekFromDateStr(dateStr) {
  // 0 = Sun, 1 = Mon, ... 6 = Sat
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function getWeekBoundsIST(dateStr = todayIST()) {
  const dow = getDayOfWeekFromDateStr(dateStr); // 0 Sun .. 6 Sat
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const start = addDays(dateStr, diffToMon);
  const end = addDays(start, 6);
  return { start, end };
}

export function getMonthBoundsIST(dateStr = todayIST()) {
  const [y, m] = dateStr.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}

export function isPastCutoffIST(cutoffHHMM = '10:30', referenceDate = new Date()) {
  const { timeStr } = getISTParts(referenceDate);
  return timeStr > cutoffHHMM;
}

export function isScheduledWorkday(dateStr, schedule) {
  const holidays = Array.isArray(schedule?.holidays) ? schedule.holidays : [];
  if (holidays.includes(dateStr)) return false;
  const workDays = Array.isArray(schedule?.workDays) ? schedule.workDays : [1, 2, 3, 4, 5, 6];
  const dow = getDayOfWeekFromDateStr(dateStr);
  return workDays.includes(dow);
}

export function getMonthKeyIST(dateStr = todayIST()) {
  return dateStr.slice(0, 7); // YYYY-MM
}

export function getPreviousMonthKey(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 2, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function getDaysInMonth(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function getMonthRange(monthKey) {
  const days = getDaysInMonth(monthKey);
  return {
    start: `${monthKey}-01`,
    end: `${monthKey}-${String(days).padStart(2, '0')}`,
    daysInMonth: days,
  };
}

export function listDatesInMonth(monthKey) {
  const { daysInMonth } = getMonthRange(monthKey);
  const out = [];
  for (let d = 1; d <= daysInMonth; d++) {
    out.push(`${monthKey}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

export function getDaysRemainingInMonthIST(referenceDateStr = todayIST()) {
  const monthKey = getMonthKeyIST(referenceDateStr);
  const totalDays = getDaysInMonth(monthKey);
  const currentDay = Number(referenceDateStr.slice(8, 10));
  return Math.max(0, totalDays - currentDay);
}
