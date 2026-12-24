/** 員工守則「哪些與此人相關、當月是否已簽」的純規則；守則檢查與新人進度共用。 */

export function isRelevantGuideline(
  g: { category: string; venueId: number | null; yearMonth: string | null },
  venueIds: number[],
  yearMonth: string,
): boolean {
  if (g.category === "fixed") return g.venueId ? venueIds.includes(g.venueId) : true;
  if (g.category === "monthly") return g.yearMonth === yearMonth;
  if (g.category === "confidentiality") return true;
  return false;
}

/** `now` 是台北牆上時間。簽完之後守則改過，就要重簽。 */
export function currentMonthAckedIds(
  acks: Array<{ guidelineId: number; acknowledgedAt: Date | null }>,
  guidelinesById: Map<number, { updatedAt: Date | null }>,
  now: Date,
): Set<number> {
  return new Set(
    acks.filter((a) => {
      if (!a.acknowledgedAt) return false;
      const ackDate = new Date(a.acknowledgedAt);
      if (ackDate.getFullYear() !== now.getFullYear() || ackDate.getMonth() !== now.getMonth()) return false;
      const g = guidelinesById.get(a.guidelineId);
      return !(g?.updatedAt && new Date(g.updatedAt) > ackDate);
    }).map((a) => a.guidelineId),
  );
}
