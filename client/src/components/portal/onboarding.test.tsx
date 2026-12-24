// @vitest-environment jsdom

/** 新人報到清單：首頁小卡、「新人流程」畫面，以及它絕不擋打卡。 */

import { render, screen, fireEvent, waitFor, within, cleanup } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { queryClient } from "@/lib/queryClient";
import { UA_DESKTOP_CHROME } from "@/lib/__fixtures__/user-agents";
import PortalPage from "@/pages/portal";

const step = (key: string, label: string, done: boolean) => ({ key, label, done });
const reading = (id: number, title: string, done: boolean) => ({ id, title, done, category: "onboarding", content: `${title}的內容`, contentType: "text", videoUrl: null });

function newcomer(overrides: Record<string, unknown> = {}) {
  return {
    isNewcomer: true,
    allDone: false,
    steps: [step("line", "綁定 LINE", true), step("guidelines", "確認員工守則", true), step("location", "允許定位", false), step("first-clock", "完成第一次打卡", false)],
    readings: [reading(11, "虛構流程", false)],
    ...overrides,
  };
}

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => "" });
/** 每次回傳目前的值；函式可回傳永不結束或失敗的 Promise。 */
let onboarding: () => unknown;
/** 單則守則明細（圖片類才會查）。 */
let detail: () => unknown;
let fetchMock: ReturnType<typeof vi.fn>;
const callsTo = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(part));

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  localStorage.setItem("portal_employee", JSON.stringify({ id: 7, name: "測試員工", employeeCode: "7001", role: "教練" }));
  localStorage.setItem("portal_line_user_id", "Utest");
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: UA_DESKTOP_CHROME });
  onboarding = () => json(newcomer());
  detail = () => json({ ...reading(11, "虛構流程", false), contentType: "image", imageUrls: ["/a.png", "/b.png"] });
  fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes("/api/portal/onboarding/")) return onboarding();
    if (url.includes("/api/portal/guidelines/")) return detail();
    if (url.includes("/api/portal/verify")) return json({ id: 7, name: "測試員工", employeeCode: "7001", role: "教練", lineUserId: "Utest" });
    if (url.includes("guidelines-check")) return json({ items: [], allAcknowledged: true });
    if (url.includes("/api/liff/clock-in")) return json({ status: "success", clockType: "in", time: "09:00", date: "2026-07-01", venueName: "虛構館", distance: null, radius: null, nearbyVenues: [], userLat: null, userLng: null });
    if (url.includes("acknowledge-all")) return json({ success: true });
    return json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openHome() {
  render(
    <QueryClientProvider client={queryClient}>
      <PortalPage />
    </QueryClientProvider>,
  );
  await screen.findByTestId("button-clock-in");
}

function openMenuView() {
  fireEvent.click(screen.getByTestId("button-open-menu"));
  const item = screen.getByTestId("menu-item-onboarding");
  expect(item.textContent).toBe("新人流程");
  fireEvent.click(item);
}

const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const card = () => screen.queryByTestId("card-onboarding-home");

describe("首頁新人報到小卡", () => {
  it("未完成：在打卡下方、今日出勤上方顯示進度，打卡鈕照常可按", async () => {
    await openHome();
    const el = await screen.findByTestId("card-onboarding-home");
    expect(el.textContent).toContain("新人報到 已完成 2／5");
    const button = screen.getByTestId("button-clock-in") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(after(button, el)).toBe(true);
    expect(after(el, screen.getByTestId("card-today-attendance"))).toBe(true);

    fireEvent.click(within(el).getByRole("button", { name: "查看" }));
    expect(await screen.findByTestId("view-onboarding")).toBeTruthy();
  });

  it.each([
    ["載入中", () => new Promise(() => {})],
    ["查詢失敗", () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "boom" })],
    ["全部完成", () => json(newcomer({ allDone: true }))],
    ["不是新人", () => json(newcomer({ isNewcomer: false }))],
  ])("%s：什麼也不顯示", async (_name, respond) => {
    onboarding = respond;
    await openHome();
    await waitFor(() => expect(callsTo("/api/portal/onboarding/")).not.toHaveLength(0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(card()).toBeNull();
    expect((screen.getByTestId("button-clock-in") as HTMLButtonElement).disabled).toBe(false);
  });

  it("打卡成功後重新查清單", async () => {
    Object.defineProperty(window.navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 25, longitude: 121.5, accuracy: 10 } } as GeolocationPosition) },
    });
    await openHome();
    await screen.findByTestId("card-onboarding-home");
    onboarding = () => json(newcomer({ allDone: true }));

    fireEvent.click(screen.getByTestId("button-clock-in"));

    await waitFor(() => expect(card()).toBeNull());
  });
});

describe("新人流程畫面", () => {
  it("清單、流程內容與人資提醒；按「我看完了」後打勾", async () => {
    await openHome();
    openMenuView();

    const list = await screen.findByTestId("list-onboarding-checklist");
    expect(within(list).getByTestId("onboarding-item-step-line").getAttribute("data-done")).toBe("true");
    expect(within(list).getByTestId("onboarding-item-reading-11").getAttribute("data-done")).toBe("false");
    expect(screen.getByText("虛構流程的內容")).toBeTruthy();
    expect(screen.getByText("要用後台的人，請人資在 Ragic 補上你登入用的 Google 信箱")).toBeTruthy();
    expect(screen.getByTestId("button-onboarding-company-systems").textContent).toBe("公司系統");

    onboarding = () => json(newcomer({ readings: [reading(11, "虛構流程", true)] }));
    fireEvent.click(screen.getByRole("button", { name: "我看完了" }));

    await waitFor(() => expect(screen.getByTestId("onboarding-item-reading-11").getAttribute("data-done")).toBe("true"));
    expect(screen.queryByRole("button", { name: "我看完了" })).toBeNull();
    const [, init] = callsTo("acknowledge-all")[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ employeeId: 7, guidelineIds: [11] });
    expect((init.headers as Record<string, string>)["x-line-user-id"]).toBe("Utest");
  });

  it("老員工只看流程內容；沒有內容時寫明", async () => {
    onboarding = () => json(newcomer({ isNewcomer: false, readings: [] }));
    await openHome();
    openMenuView();

    expect(await screen.findByText("目前沒有流程說明")).toBeTruthy();
    expect(screen.queryByTestId("list-onboarding-checklist")).toBeNull();
  });
});

describe("看完才能按「我看完了」", () => {
  const openWith = async (extra: Record<string, unknown>) => {
    onboarding = () => json(newcomer({ readings: [{ ...reading(11, "虛構流程", false), ...extra }] }));
    await openHome();
    openMenuView();
    return (await screen.findByTestId("button-onboarding-done-11")) as HTMLButtonElement;
  };
  const reason = () => screen.queryByTestId("text-onboarding-locked-11")?.textContent ?? null;
  const image = (idx: number) => screen.findByTestId(`img-portal-guideline-11-${idx}`);

  it("圖片類：全部圖片載入完成才能按", async () => {
    const button = await openWith({ contentType: "image" });
    expect(button.disabled).toBe(true);
    expect(reason()).toBe("圖片載入中");

    fireEvent.load(await image(0));
    expect(button.disabled).toBe(true);
    fireEvent.load(await image(1));
    expect(button.disabled).toBe(false);
    expect(reason()).toBeNull();
  });

  it("圖片類：快取命中、沒有 load 事件也能判定", async () => {
    detail = () => json({ imageUrls: ["/cached.png"] });
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(100);
    try {
      const button = await openWith({ contentType: "image" });
      await image(0);
      await waitFor(() => expect(button.disabled).toBe(false));
    } finally {
      complete.mockRestore();
      width.mockRestore();
    }
  });

  it.each([
    ["其中一張壞掉", async () => { fireEvent.load(await image(0)); fireEvent.error(await image(1)); }],
    ["明細查不到", async () => {}],
  ])("圖片類：%s就停用並說明", async (name, act) => {
    if (name === "明細查不到") detail = () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "boom" });
    const button = await openWith({ contentType: "image" });
    await act();
    await waitFor(() => expect(reason()).toBe("圖片載入失敗，請重新開啟這頁"));
    expect(button.disabled).toBe(true);
  });

  it("圖片類但沒有任何圖片：不擋", async () => {
    detail = () => json({ imageUrls: [] });
    const button = await openWith({ contentType: "image" });
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("影片類：點開過「觀看影片」才能按", async () => {
    const button = await openWith({ contentType: "video", videoUrl: "https://example.test/v" });
    expect(button.disabled).toBe(true);
    expect(reason()).toBe("請先點開影片");

    fireEvent.click(screen.getByTestId("link-video-11"));
    expect(button.disabled).toBe(false);
    expect(reason()).toBeNull();
  });

  it.each([["文字類", {}], ["沒填網址的影片類", { contentType: "video", videoUrl: null }]])("%s：直接可按", async (_name, extra) => {
    const button = await openWith(extra);
    expect(button.disabled).toBe(false);
    expect(reason()).toBeNull();
  });
});
