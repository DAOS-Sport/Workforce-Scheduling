import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employees, ragicSyncEvents } from "@shared/schema";
import { db } from "../../infra/db";
import { concurrently, createEmployee, createRegion, resetDatabase, warmPool } from "../../test/itest";
import { lineUserId } from "../../test/clock";
import { employeeRepository } from "../employee/employee.repository";
import { employeeService } from "../employee/employee.service";
import { LOCK_NS, withSessionLock } from "../../infra/db/tx";
import { cancelScheduledDrain, runRagicSync } from "../ragic/ragic.service";
import { employeeCodeIn, handleLineWebhook } from "./lineWebhook.service";

// Nothing may leave this machine; keep what the bot would have said to each sender instead.
const line = vi.hoisted(() => ({ said: new Map<string, string[]>(), pushed: [] as string[] }));
const ragic = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../../adapters/ragic", () => ({ fetchAllRagicRecords: ragic.fetch, fetchH02RagicRecords: async () => ({}) }));
vi.mock("../../adapters/line", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../adapters/line")>()),
  replyMessages: vi.fn(async (replyToken: string, messages: { text?: string }[]) => {
    line.said.set(replyToken, [...(line.said.get(replyToken) ?? []), ...messages.map((m) => m.text ?? "")]);
    return "ok" as const;
  }),
  pushMessages: vi.fn(async (_to: string, messages: object[]) => {
    line.pushed.push(JSON.stringify(messages));
    return true;
  }),
}));

const textEvent = (from: string, text: string) => ({
  type: "message",
  webhookEventId: `01BIND-${from.slice(-4)}-${text}`,
  timestamp: Date.now(),
  replyToken: `reply-${from.slice(-4)}`,
  source: { type: "user", userId: from },
  message: { type: "text", id: "1", text },
});
const send = (from: string, text: string) => handleLineWebhook({ events: [textEvent(from, text)] });
const saidTo = (from: string) => (line.said.get(`reply-${from.slice(-4)}`) ?? []).join("\n");
const lineIdOf = async (id: number) => (await db.select().from(employees).where(eq(employees.id, id)))[0].lineId;

/** Make the read-then-write gap wide, wherever the code reads the employee code, so a missing lock shows every run. */
function widenBindingWindow(ms = 80) {
  const pause = () => new Promise((resolve) => setTimeout(resolve, ms));
  const byCodeOnService = employeeService.getEmployeeByCode;
  vi.spyOn(employeeService, "getEmployeeByCode").mockImplementation(async (...args) => {
    const found = await byCodeOnService(...args);
    await pause();
    return found;
  });
  const byCodeOnRepository = employeeRepository.getEmployeeByCode;
  vi.spyOn(employeeRepository, "getEmployeeByCode").mockImplementation(async (...args) => {
    const found = await byCodeOnRepository(...args);
    await pause();
    return found;
  });
}

const A = lineUserId(0xa);
const B = lineUserId(0xb);

beforeEach(async () => {
  await resetDatabase();
  line.said.clear();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("binding a LINE account to an employee code", () => {
  it("binds an active employee and says so", async () => {
    const region = await createRegion();
    const employee = await createEmployee({ regionId: region.id, employeeCode: "1305374" });

    await send(A, "1305374");

    expect(await lineIdOf(employee.id)).toBe(A);
    expect(saidTo(A)).toContain("綁定成功");
  });

  it("refuses a code that another LINE account already holds", async () => {
    const region = await createRegion();
    const employee = await createEmployee({ regionId: region.id, employeeCode: "1305374", lineId: B });

    await send(A, "1305374");

    expect(await lineIdOf(employee.id)).toBe(B);
    expect(saidTo(A)).toContain("已綁定其他 LINE 帳號");
  });

  it("two LINE accounts sending the same code at the same moment: one binds, the other is told it is taken", async () => {
    const region = await createRegion();
    const employee = await createEmployee({ regionId: region.id, employeeCode: "1305374" });
    await warmPool(4);
    widenBindingWindow();

    await concurrently(2, (i) => send(i === 0 ? A : B, "1305374"));

    const winner = await lineIdOf(employee.id);
    const loser = winner === A ? B : A;
    expect([saidTo(winner!).includes("綁定成功"), saidTo(loser).includes("已綁定其他 LINE 帳號"), saidTo(loser).includes("綁定成功")]).toEqual([true, true, false]);
  });

  it("one LINE account sending two different codes at the same moment: only one employee ends up bound to it", async () => {
    const region = await createRegion();
    const first = await createEmployee({ regionId: region.id, employeeCode: "1305374" });
    const second = await createEmployee({ regionId: region.id, employeeCode: "1305375" });
    await warmPool(4);
    widenBindingWindow();

    await concurrently(2, (i) => send(A, i === 0 ? "1305374" : "1305375"));

    const bound = [await lineIdOf(first.id), await lineIdOf(second.id)].filter((id) => id === A);
    expect(bound).toHaveLength(1);
    expect(saidTo(A).match(/綁定成功/g)).toHaveLength(1);
    expect(saidTo(A)).toContain("已綁定為");
  });
});

describe("binding again after the old record was removed", () => {
  it("binds the new record when the account's only other record is inactive, and keeps the old one as it was", async () => {
    const region = await createRegion();
    const removed = await createEmployee({ regionId: region.id, lineId: A, status: "inactive" });
    const next = await createEmployee({ regionId: region.id, employeeCode: "1305374" });

    await send(A, "1305374");

    expect(saidTo(A)).toContain("綁定成功");
    expect(await lineIdOf(next.id)).toBe(A);
    expect(await lineIdOf(removed.id)).toBe(A);
    expect((await employeeService.getEmployeeByLineId(A))?.id).toBe(next.id);
  });

  it("still answers 'already bound' while the account's other record is active", async () => {
    const region = await createRegion();
    const holder = await createEmployee({ regionId: region.id, lineId: A });
    const next = await createEmployee({ regionId: region.id, employeeCode: "1305374" });

    await send(A, "1305374");

    expect(saidTo(A)).toContain("已綁定為");
    expect(await lineIdOf(next.id)).toBeNull();
    expect(await lineIdOf(holder.id)).toBe(A);
  });
});

describe("looking an employee up by LINE id (decision D1)", () => {
  it("returns the active record, not the older inactive one, whatever the insertion order", async () => {
    const region = await createRegion();
    await createEmployee({ regionId: region.id, lineId: A, status: "inactive" });
    const current = await createEmployee({ regionId: region.id, lineId: A });

    expect((await employeeService.getEmployeeByLineId(A))?.id).toBe(current.id);
  });

  it("returns the lowest id when several active records carry it", async () => {
    const region = await createRegion();
    const first = await createEmployee({ regionId: region.id, lineId: A });
    await createEmployee({ regionId: region.id, lineId: A });

    expect((await employeeService.getEmployeeByLineId(A))?.id).toBe(first.id);
  });
});

describe("an employee code the roster does not know yet", () => {
  const CODE = "7300001";
  const NEWCOMER = lineUserId(0xc);
  let regionId: number;
  const inRagic = (overrides: Record<string, unknown> = {}) => ({
    "1": { 姓名: "虛構新人", 員工編號: CODE, 部門: ["新北高中"], 應徵職務: ["救生員"], 聘雇類別: "兼職", 在職狀態: "在職", ...overrides },
  });
  const pushedText = () => vi.waitFor(() => { expect(line.pushed.length).toBeGreaterThan(0); return line.pushed.join("\n"); }, { timeout: 8000, interval: 25 });

  beforeEach(async () => {
    process.env.RAGIC_API_KEY = "test-key";
    line.pushed.length = 0;
    ragic.fetch.mockReset();
    regionId = (await createRegion({ code: "A", name: "A 區" })).id;
  });
  afterEach(() => cancelScheduledDrain());

  it("asks Ragic at once and binds a newcomer HR has just entered", async () => {
    ragic.fetch.mockResolvedValue(inRagic());
    await send(NEWCOMER, "員工編號：７３０ 0001");
    expect(saidTo(NEWCOMER)).toContain("正在向人事系統確認");
    expect(await pushedText()).toContain("綁定成功");
    const [row] = await db.select().from(employees).where(eq(employees.employeeCode, CODE));
    expect(row.lineId).toBe(NEWCOMER);
  });

  it("binds an employee Ragic has put back to 在職", async () => {
    await createEmployee({ regionId, employeeCode: CODE, status: "inactive" });
    ragic.fetch.mockResolvedValue(inRagic());
    await send(NEWCOMER, CODE);
    expect(await pushedText()).toContain("綁定成功");
  });

  it("tells the sender what to pass on to HR, without revealing the record", async () => {
    ragic.fetch.mockResolvedValue(inRagic({ 聘雇類別: "約聘" }));
    await send(NEWCOMER, CODE);
    const text = await pushedText();
    expect(text).toContain("轉給人資");
    expect(text).not.toMatch(/約聘|虛構新人/);
  });

  it("does not sync again for every wrong code typed within the cooldown", async () => {
    ragic.fetch.mockResolvedValue(inRagic());
    await send(NEWCOMER, "7399991");
    await pushedText();
    line.pushed.length = 0;
    line.said.clear();
    await send(NEWCOMER, "7399992");
    expect(saidTo(NEWCOMER)).toContain("還不能綁定");
    expect(line.pushed).toEqual([]);
    expect(ragic.fetch).toHaveBeenCalledTimes(1);
  });

  it("answers with the free reply, not a push, while a sync is under way", async () => {
    let release!: (records: Record<string, unknown>) => void;
    ragic.fetch.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const running = runRagicSync("manual");
    await vi.waitFor(() => expect(ragic.fetch).toHaveBeenCalled(), { timeout: 8000 });
    await send(NEWCOMER, CODE);
    expect(saidTo(NEWCOMER)).toContain("正在更新");
    expect(line.pushed).toEqual([]);
    release(inRagic());
    await running;
    await send(NEWCOMER, `員編 ${CODE}`);
    expect(saidTo(NEWCOMER)).toContain("綁定成功");
  });

  it("says to try again when another sync is running, and when Ragic is down", async () => {
    await withSessionLock(LOCK_NS.ragicSync, 0, async () => {
      await send(NEWCOMER, CODE);
      expect(await pushedText()).toContain("2 分鐘後再傳一次");
    });
    line.pushed.length = 0;
    ragic.fetch.mockRejectedValue(new Error("fixture down"));
    await send(NEWCOMER, "7399991");
    expect(await pushedText()).toContain("5 分鐘後再傳一次");
    expect(await db.select().from(ragicSyncEvents)).toEqual([]);

    // A failed sync says nothing about the record: say so for a while, then ask Ragic again.
    line.pushed.length = 0;
    line.said.clear();
    ragic.fetch.mockResolvedValue(inRagic());
    await send(NEWCOMER, "7399992");
    expect(saidTo(NEWCOMER)).toContain("暫時連不上");
    const later = Date.now() + 3 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await send(NEWCOMER, `員編 ${CODE}`);
    expect(await pushedText()).toContain("綁定成功");
  });

  it.each([["1305374", "1305374"], ["１３０５３７４", "1305374"], ["我的工號是 1305374", "1305374"], ["123", null], ["0912345678901", null], ["請問班表", null]])(
    "reads %s as %s", (text, code) => expect(employeeCodeIn(text)).toBe(code));
});
