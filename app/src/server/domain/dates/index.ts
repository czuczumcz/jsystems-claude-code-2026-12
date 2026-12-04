// Pure ISO-date arithmetic (ADR-002 §3.2). Dates are YYYY-MM-DD strings handled as UTC calendar dates.
import { isIsoDate } from "@/shared";

const MS_PER_DAY = 86_400_000;

function parse(date: string): { y: number; m: number; d: number } {
  if (!isIsoDate(date)) throw new Error(`Invalid ISO date: ${date}`);
  return { y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)), d: Number(date.slice(8, 10)) };
}

function toUtcMs(date: string): number {
  const { y, m, d } = parse(date);
  return Date.UTC(y, m - 1, d);
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY);
}

/** Adds calendar months; a shorter target month clamps to its last day (2024-02-29 + 24 -> 2026-02-28). */
export function addCalendarMonths(date: string, months: number): string {
  const { y, m, d } = parse(date);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = total - ty * 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${String(ty).padStart(4, "0")}-${String(tm + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Largest m >= 0 such that addCalendarMonths(purchase, m) <= business. */
export function fullMonthsBetween(purchase: string, business: string): number {
  const p = parse(purchase);
  const b = parse(business);
  let m = (b.y - p.y) * 12 + (b.m - p.m);
  if (m < 0) return 0;
  if (addCalendarMonths(purchase, m) > business) m -= 1;
  return Math.max(m, 0);
}
