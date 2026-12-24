import { describe, expect, it } from "vitest";
import { buildOnboarding, isNewcomer } from "./onboarding";
import { currentMonthAckedIds, isRelevantGuideline } from "./relevant";

const today = "2026-07-31";

describe("新人判定", () => {
  const judge = (firstShiftDate: string | null, firstClockAt: Date | null = null, firstAckAt: Date | null = null) =>
    isNewcomer({ firstShiftDate, firstClockAt, firstAckAt }, today);

  it("完全沒有足跡算新人", () => expect(judge(null)).toBe(true));
  it("最早足跡在 30 天內算新人，31 天前不算", () => {
    expect(judge("2026-07-01")).toBe(true);
    expect(judge("2026-06-30")).toBe(false);
  });
  it("班表排在未來算新人", () => expect(judge("2026-09-01")).toBe(true));
  it("三者取最早：班表在未來，但很久以前簽過守則就不是新人", () => {
    expect(judge("2026-09-01", null, new Date("2026-01-05T02:00:00Z"))).toBe(false);
    expect(judge(null, new Date("2026-01-05T02:00:00Z"))).toBe(false);
  });
  it("打卡時間用台北日期判斷", () => {
    // UTC 6/30 17:00 是台北 7/1 01:00
    expect(judge(null, new Date("2026-06-30T17:00:00Z"))).toBe(true);
    expect(judge(null, new Date("2026-06-30T15:00:00Z"))).toBe(false);
  });
});

describe("新人報到清單", () => {
  const readings = [{ id: 1, title: "虛構流程一" }, { id: 2, title: "虛構流程二" }];
  const base = { lineId: "U1", guidelinesConfirmed: true, hasClockAttempt: true, hasClockIn: true, readings, signedIds: new Set([1, 2]) };

  it("步驟順序固定，全部完成才算 allDone", () => {
    const view = buildOnboarding(base);
    expect(view.steps.map((s) => s.key)).toEqual(["line", "guidelines", "location", "first-clock"]);
    expect(view.allDone).toBe(true);
  });

  it("任一步驟或流程沒完成就不是 allDone", () => {
    expect(buildOnboarding({ ...base, lineId: null }).allDone).toBe(false);
    expect(buildOnboarding({ ...base, hasClockIn: false }).allDone).toBe(false);
    const unread = buildOnboarding({ ...base, signedIds: new Set([1]) });
    expect(unread.readings.map((r) => r.done)).toEqual([true, false]);
    expect(unread.allDone).toBe(false);
  });
});

describe("員工守則的相關性（不含新人流程）", () => {
  const venues = [5];
  it("場館守則看當月排班場館，每月說明看月份，新人流程一律不算", () => {
    const g = (category: string, extra: object = {}) => ({ category, venueId: null, yearMonth: null, ...extra });
    expect(isRelevantGuideline(g("fixed"), venues, "2026-07")).toBe(true);
    expect(isRelevantGuideline(g("fixed", { venueId: 9 }), venues, "2026-07")).toBe(false);
    expect(isRelevantGuideline(g("monthly", { yearMonth: "2026-07" }), venues, "2026-07")).toBe(true);
    expect(isRelevantGuideline(g("confidentiality"), venues, "2026-07")).toBe(true);
    expect(isRelevantGuideline(g("onboarding"), venues, "2026-07")).toBe(false);
  });

  it("上個月簽的、或簽完又改過的不算當月已簽", () => {
    const now = new Date(2026, 6, 31);
    const acks = [
      { guidelineId: 1, acknowledgedAt: new Date("2026-07-02T02:00:00Z") },
      { guidelineId: 2, acknowledgedAt: new Date("2026-06-02T02:00:00Z") },
      { guidelineId: 3, acknowledgedAt: new Date("2026-07-02T02:00:00Z") },
    ];
    const byId = new Map([[3, { updatedAt: new Date("2026-07-10T02:00:00Z") }]]);
    expect(Array.from(currentMonthAckedIds(acks, byId, now))).toEqual([1]);
  });
});
