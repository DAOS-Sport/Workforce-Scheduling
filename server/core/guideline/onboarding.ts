/** 新人報到清單的純規則。清單只提醒，不影響打卡。 */
import { addDays, taipeiClock } from "../time/taipei";

export const ONBOARDING_CATEGORY = "onboarding";

export interface Footprint {
  /** YYYY-MM-DD */
  firstShiftDate: string | null;
  firstClockAt: Date | null;
  firstAckAt: Date | null;
}

export function hasFootprint(f: Footprint): boolean {
  return !!(f.firstShiftDate || f.firstClockAt || f.firstAckAt);
}

/** 最早的足跡在 30 天內或未來，或完全沒有足跡。`today` 是台北日期。 */
export function isNewcomer(f: Footprint, today: string): boolean {
  const dates = [
    f.firstShiftDate,
    f.firstClockAt && taipeiClock(f.firstClockAt).date,
    f.firstAckAt && taipeiClock(f.firstAckAt).date,
  ].filter((d): d is string => !!d).sort();
  return dates.length === 0 || dates[0] >= addDays(today, -30);
}

export function buildOnboarding<R extends { id: number }>(input: {
  lineId: string | null;
  guidelinesConfirmed: boolean;
  hasClockAttempt: boolean;
  hasClockIn: boolean;
  readings: R[];
  /** 簽過就算，不按月重簽。 */
  signedIds: Set<number>;
}) {
  const steps = [
    { key: "line", label: "綁定 LINE", done: !!input.lineId },
    { key: "guidelines", label: "確認員工守則", done: input.guidelinesConfirmed },
    { key: "location", label: "允許定位", done: input.hasClockAttempt },
    { key: "first-clock", label: "完成第一次打卡", done: input.hasClockIn },
  ];
  const readings = input.readings.map((r) => ({ ...r, done: input.signedIds.has(r.id) }));
  return { steps, readings, allDone: steps.every((s) => s.done) && readings.every((r) => r.done) };
}
