import { describe, expect, it } from "vitest";
import { addCalendarMonths, daysBetween, fullMonthsBetween } from "@/server/domain/dates";

describe("daysBetween", () => {
  it("counts whole calendar days", () => {
    expect(daysBetween("2026-06-17", "2026-07-01")).toBe(14);
    expect(daysBetween("2026-06-16", "2026-07-01")).toBe(15);
    expect(daysBetween("2026-07-01", "2026-07-01")).toBe(0);
  });
  it("is negative for future purchase and spans leap days", () => {
    expect(daysBetween("2026-07-02", "2026-07-01")).toBe(-1);
    expect(daysBetween("2024-02-28", "2024-03-01")).toBe(2);
  });
  it("throws on invalid dates", () => {
    expect(() => daysBetween("2026-02-30", "2026-07-01")).toThrow();
    expect(() => daysBetween("2026-07-01", "nope")).toThrow();
  });
});

describe("addCalendarMonths", () => {
  it("adds months keeping the day", () => {
    expect(addCalendarMonths("2024-07-01", 24)).toBe("2026-07-01");
    expect(addCalendarMonths("2024-11-15", 3)).toBe("2025-02-15");
    expect(addCalendarMonths("2024-01-10", 0)).toBe("2024-01-10");
  });
  it("clamps to the end of a shorter month", () => {
    expect(addCalendarMonths("2024-02-29", 24)).toBe("2026-02-28");
    expect(addCalendarMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(addCalendarMonths("2024-08-31", 1)).toBe("2024-09-30");
  });
  it("throws on invalid date", () => {
    expect(() => addCalendarMonths("2026-13-01", 1)).toThrow();
  });
});

describe("fullMonthsBetween", () => {
  it("returns the largest m with purchase + m months <= business", () => {
    expect(fullMonthsBetween("2024-07-01", "2026-07-01")).toBe(24);
    expect(fullMonthsBetween("2024-07-01", "2026-06-30")).toBe(23);
    expect(fullMonthsBetween("2026-06-16", "2026-07-01")).toBe(0);
    expect(fullMonthsBetween("2026-07-01", "2026-07-01")).toBe(0);
  });
  it("handles clamped end-of-month", () => {
    expect(fullMonthsBetween("2024-01-31", "2024-02-29")).toBe(1);
    expect(fullMonthsBetween("2024-01-31", "2024-02-28")).toBe(0);
  });
  it("is 0 when business date precedes purchase", () => {
    expect(fullMonthsBetween("2026-08-01", "2026-07-01")).toBe(0);
  });
});
