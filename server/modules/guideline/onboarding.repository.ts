import { and, eq, getTableColumns, gte, inArray, lte, min, sql } from "drizzle-orm";
import { clockRecords, employees, guidelineAcknowledgments, guidelines, shifts } from "@shared/schema";
import { db } from "../../infra/db";

export const onboardingRepository = {
  /** 一次查出每人的最早足跡與打卡情形；不給 employeeId 就查全部在職者。 */
  async footprints(employeeId?: number) {
    const only = <T>(column: T) => (employeeId === undefined ? undefined : eq(column as typeof shifts.employeeId, employeeId));
    const s = db.select({ employeeId: shifts.employeeId, first: min(shifts.date).as("first_shift") })
      .from(shifts).where(only(shifts.employeeId)).groupBy(shifts.employeeId).as("s");
    // 補打卡核准新增的列與後台補登固定寫 0,0，不是本人打卡。不能看 amendmentId：
    // 補打卡改時間時也會寫在本人的原始紀錄上。
    const own = sql`not (${clockRecords.latitude} = 0 and ${clockRecords.longitude} = 0)`;
    const c = db.select({
      employeeId: clockRecords.employeeId,
      first: min(clockRecords.clockTime).as("first_clock"),
      attempted: sql<boolean>`bool_or(${own})`.as("attempted"),
      clockedIn: sql<boolean>`bool_or(${own} and ${clockRecords.clockType} = 'in' and ${clockRecords.status} in ('success', 'warning'))`.as("clocked_in"),
    }).from(clockRecords).where(only(clockRecords.employeeId)).groupBy(clockRecords.employeeId).as("c");
    const a = db.select({ employeeId: guidelineAcknowledgments.employeeId, first: min(guidelineAcknowledgments.acknowledgedAt).as("first_ack") })
      .from(guidelineAcknowledgments).where(only(guidelineAcknowledgments.employeeId)).groupBy(guidelineAcknowledgments.employeeId).as("a");

    const rows = await db.select({
      employeeId: employees.id,
      name: employees.name,
      employeeCode: employees.employeeCode,
      lineId: employees.lineId,
      firstShiftDate: s.first,
      firstClockAt: c.first,
      firstAckAt: a.first,
      attempted: c.attempted,
      clockedIn: c.clockedIn,
    })
      .from(employees)
      .leftJoin(s, eq(s.employeeId, employees.id))
      .leftJoin(c, eq(c.employeeId, employees.id))
      .leftJoin(a, eq(a.employeeId, employees.id))
      .where(employeeId === undefined ? eq(employees.status, "active") : eq(employees.id, employeeId))
      .orderBy(employees.id);
    return rows.map(({ attempted, clockedIn, ...row }) => ({ ...row, hasClockAttempt: !!attempted, hasClockIn: !!clockedIn }));
  },

  /** 啟用中的守則；不讀圖片欄位（base64 很大，清單用不到）。 */
  async activeGuidelines() {
    const { imageUrl, imageUrls, ...columns } = getTableColumns(guidelines);
    return db.select(columns).from(guidelines).where(eq(guidelines.isActive, true)).orderBy(guidelines.sortOrder);
  },

  async acksOf(employeeIds: number[]) {
    return db.select().from(guidelineAcknowledgments).where(inArray(guidelineAcknowledgments.employeeId, employeeIds));
  },

  /** 與守則檢查相同：只看區間內有效的班。 */
  async shiftVenuesOf(employeeIds: number[], startDate: string, endDate: string) {
    return db.selectDistinct({ employeeId: shifts.employeeId, venueId: shifts.venueId }).from(shifts)
      .where(and(inArray(shifts.employeeId, employeeIds), gte(shifts.date, startDate), lte(shifts.date, endDate), eq(shifts.status, "active")));
  },
};
