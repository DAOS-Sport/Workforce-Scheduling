/** 新人報到清單：員工自己的清單與後台的新人進度，步驟判斷共用 core 的同一套。 */
import { buildOnboarding, hasFootprint, isNewcomer, ONBOARDING_CATEGORY } from "../../core/guideline/onboarding";
import { currentMonthAckedIds, isRelevantGuideline } from "../../core/guideline/relevant";
import { taipeiClock } from "../../core/time/taipei";
import { guidelineRepository } from "./guideline.repository";
import { onboardingRepository } from "./onboarding.repository";

async function activeReadings() {
  const all = await guidelineRepository.getGuidelines();
  const active = all.filter((g) => g.isActive);
  const readings = active
    .filter((g) => g.category === ONBOARDING_CATEGORY)
    .map(({ imageUrl, imageUrls, ...g }) => g);
  return { active, readings };
}

export const onboardingService = {
  async forEmployee(employeeId: number, guidelinesConfirmed: boolean) {
    const [[person], acks, { readings }] = await Promise.all([
      onboardingRepository.footprints(employeeId),
      onboardingRepository.acksOf([employeeId]),
      activeReadings(),
    ]);
    const view = buildOnboarding({
      ...person,
      guidelinesConfirmed,
      readings,
      signedIds: new Set(acks.map((a) => a.guidelineId)),
    });
    return { isNewcomer: isNewcomer(person, taipeiClock(new Date()).date), ...view };
  },

  /** 查詢次數固定，不隨人數增加。 */
  async progress() {
    const today = taipeiClock(new Date()).date;
    const people = await onboardingRepository.footprints();
    const newcomers = people.filter((p) => hasFootprint(p) && isNewcomer(p, today));
    const ids = newcomers.map((p) => p.employeeId);

    const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
    const yearMonth = today.slice(0, 7);
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const [{ active, readings }, acks, venues] = await Promise.all([
      activeReadings(),
      onboardingRepository.acksOf(ids),
      onboardingRepository.shiftVenuesOf(ids, `${yearMonth}-01`, `${yearMonth}-${String(lastDay).padStart(2, "0")}`),
    ]);
    const byId = new Map(active.map((g) => [g.id, g]));

    const items = newcomers.map((p) => {
      const mine = acks.filter((a) => a.employeeId === p.employeeId);
      const venueIds = venues.filter((v) => v.employeeId === p.employeeId).map((v) => v.venueId);
      const signedThisMonth = currentMonthAckedIds(mine, byId, now);
      const view = buildOnboarding({
        ...p,
        guidelinesConfirmed: active.every((g) => !isRelevantGuideline(g, venueIds, yearMonth) || signedThisMonth.has(g.id)),
        readings,
        signedIds: new Set(mine.map((a) => a.guidelineId)),
      });
      const all = [...view.steps.map((s) => ({ name: s.label, done: s.done })), ...view.readings.map((r) => ({ name: r.title, done: r.done }))];
      return {
        employeeId: p.employeeId,
        name: p.name,
        employeeCode: p.employeeCode,
        done: all.filter((x) => x.done).length,
        total: all.length,
        missing: all.filter((x) => !x.done).map((x) => x.name),
      };
    });
    return { items, noFootprintCount: people.filter((p) => !hasFootprint(p)).length };
  },
};
