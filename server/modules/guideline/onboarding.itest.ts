import express from "express";
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clockRecords, guidelineAcknowledgments, guidelines } from "@shared/schema";
import { addDays, taipeiClock } from "../../core/time/taipei";
import { db, pool } from "../../infra/db";
import { createEmployee, createRegion, createShift, createVenue, resetDatabase } from "../../test/itest";
import { portalService } from "../portal/portal.service";
import { mountGuidelineRoutes } from "./guideline.routes";
import { onboardingService } from "./onboarding.service";

let server: Server;
let base: string;
let regionId: number;
let venueId: number;
const today = () => taipeiClock(new Date()).date;

beforeAll(async () => {
  const app = express();
  server = createServer(app);
  mountGuidelineRoutes(server, app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(async () => {
  await resetDatabase();
  regionId = (await createRegion()).id;
  venueId = (await createVenue({ regionId })).id;
});
afterEach(() => vi.restoreAllMocks());

const person = (extra: { lineId?: string; status?: string } = {}) => createEmployee({ regionId, ...extra });
const shiftOn = (employeeId: number, date: string) => createShift({ employeeId, venueId, date, startTime: "09:00", endTime: "18:00" });
const clock = (employeeId: number, status: string, clockTime = new Date()) =>
  db.insert(clockRecords).values({ employeeId, latitude: 25, longitude: 121.5, status, clockType: "in", clockTime });
const reading = async (title: string, category = "onboarding", extra: object = {}) =>
  (await db.insert(guidelines).values({ category, title, ...extra }).returning())[0];

describe("新人判定查詢", () => {
  it("取班表、打卡、簽收三者最早的一筆", async () => {
    const fresh = await person();
    const nobody = await person();
    const veteranByShift = await person();
    const veteranByClock = await person();
    const veteranByAck = await person();
    const g = await reading("虛構守則", "confidentiality");
    await shiftOn(fresh.id, addDays(today(), 3));
    await shiftOn(veteranByShift.id, addDays(today(), -60));
    await shiftOn(veteranByShift.id, today());
    await clock(veteranByClock.id, "fail", new Date(Date.now() - 60 * 86_400_000));
    await db.insert(guidelineAcknowledgments).values({ guidelineId: g.id, employeeId: veteranByAck.id, acknowledgedAt: new Date("2020-01-15T02:00:00Z") });

    const judged = await Promise.all([fresh, nobody, veteranByShift, veteranByClock, veteranByAck]
      .map(async (e) => (await onboardingService.forEmployee(e.id, true)).isNewcomer));
    expect(judged).toEqual([true, true, false, false, false]);
  });

  it("步驟與流程依資料判斷，不帶圖片欄位", async () => {
    const e = await person({ lineId: "Utest-newcomer" });
    await reading("第二步", "onboarding", { sortOrder: 2 });
    const first = await reading("第一步", "onboarding", { sortOrder: 1, imageUrls: ["data:image/png;base64,AAAA"] });
    await reading("停用的", "onboarding", { isActive: false });
    await clock(e.id, "fail");
    await db.insert(guidelineAcknowledgments).values({ guidelineId: first.id, employeeId: e.id, acknowledgedAt: new Date("2020-01-15T02:00:00Z") });

    const view = await portalService.onboarding(e.id);
    expect(view.steps.map((s) => [s.key, s.done])).toEqual([["line", true], ["guidelines", true], ["location", true], ["first-clock", false]]);
    expect(view.readings.map((r) => [r.title, r.done])).toEqual([["第一步", true], ["第二步", false]]);
    expect(view.readings[0]).not.toHaveProperty("imageUrls");
    expect(view.allDone).toBe(false);

    await clock(e.id, "warning");
    expect((await portalService.onboarding(e.id)).steps[3].done).toBe(true);
  });
});

describe("GET /api/guidelines/onboarding-progress", () => {
  const progress = async () => (await fetch(`${base}/api/guidelines/onboarding-progress`)).json();

  it("只列在職且有足跡的新人，無足跡的只給人數", async () => {
    const newcomer = await person({ lineId: "Utest-a" });
    const veteran = await person();
    await person(); // 在職、沒有任何足跡
    const left = await person({ status: "inactive" });
    await shiftOn(newcomer.id, today());
    await shiftOn(veteran.id, addDays(today(), -90));
    await shiftOn(left.id, today());
    await reading("虛構流程");
    await reading("虛構場館守則", "fixed", { venueId });

    const body = await progress();
    expect(body.noFootprintCount).toBe(1);
    expect(body.items).toEqual([expect.objectContaining({
      employeeId: newcomer.id,
      done: 1,
      total: 5,
      missing: ["確認員工守則", "允許定位", "完成第一次打卡", "虛構流程"],
    })]);
    // 與員工自己看到的一致
    const mine = await portalService.onboarding(newcomer.id);
    expect(mine.steps.filter((s) => !s.done).map((s) => s.label)).toEqual(body.items[0].missing.slice(0, 3));
  });

  it("查詢次數不隨人數增加", async () => {
    const count = async () => {
      const spy = vi.spyOn(pool, "query");
      await onboardingService.progress();
      const n = spy.mock.calls.length;
      spy.mockRestore();
      return n;
    };
    await shiftOn((await person()).id, today());
    const one = await count();
    for (let i = 0; i < 5; i++) await shiftOn((await person()).id, today());
    expect(one).toBeGreaterThan(0);
    expect(await count()).toBe(one);
  });
});
