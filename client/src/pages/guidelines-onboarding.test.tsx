// @vitest-environment jsdom

/** 後台的「新人流程」分頁與簽署紀錄的類別。 */

import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { queryClient } from "@/lib/queryClient";
import GuidelinesPage from "./guidelines";
import GuidelineAcksPage from "./guideline-acks";

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, statusText: "", json: async () => body, text: async () => "" });
const flow = { id: 1, category: "onboarding", title: "虛構流程", content: "內容", contentType: "text", isActive: true, sortOrder: 0, imageCount: 0, venueId: null, yearMonth: null };
let progress: () => ReturnType<typeof json>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  queryClient.clear();
  progress = () => json({ items: [{ employeeId: 3, name: "虛構新人", employeeCode: "T003", done: 2, total: 5, missing: ["允許定位", "虛構流程"] }], noFootprintCount: 4 });
  fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/guidelines/onboarding-progress") return progress();
    if (url === "/api/guidelines" && init?.method === "POST") return json({});
    if (url === "/api/guidelines") return json([flow]);
    if (url === "/api/guidelines/1") return json(flow);
    if (url === "/api/guidelines/all-acknowledgments") {
      return json([{ id: 1, guidelineId: 1, employeeId: 3, acknowledgedAt: "2026-07-01T02:00:00Z", guidelineTitle: "虛構流程", guidelineCategory: "onboarding", employeeName: "虛構新人", employeeCode: "T003" }]);
    }
    return json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (page: JSX.Element) => render(<QueryClientProvider client={queryClient}>{page}</QueryClientProvider>);
// Radix 的分頁在 mousedown 時切換。
const openTab = () => fireEvent.mouseDown(screen.getByTestId("tab-onboarding"), { button: 0 });

describe("後台「新人流程」分頁", () => {
  it("列出新人進度，新增的項目存成新人流程類別", async () => {
    show(<GuidelinesPage />);
    openTab();

    const row = await screen.findByTestId("row-onboarding-progress-3");
    expect(row.textContent).toContain("虛構新人");
    expect(row.textContent).toContain("2／5");
    expect(row.textContent).toContain("允許定位、虛構流程");
    expect(screen.getByTestId("card-onboarding-progress").textContent).toContain("另有 4 位在職者沒有任何班表、打卡或簽收紀錄");

    fireEvent.click(screen.getByTestId("button-add-guideline"));
    expect(screen.getByTestId("button-add-guideline").textContent).toContain("新增新人流程");
    fireEvent.change(screen.getByTestId("input-guideline-title"), { target: { value: "第二步" } });
    fireEvent.click(screen.getByTestId("button-save-guideline"));

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const [, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(init!.body as string)).toMatchObject({ category: "onboarding", title: "第二步", venueId: null, yearMonth: null });
  });

  it.each([
    ["新增", "POST", () => {
      fireEvent.click(screen.getByTestId("button-add-guideline"));
      fireEvent.change(screen.getByTestId("input-guideline-title"), { target: { value: "第二步" } });
      fireEvent.click(screen.getByTestId("button-save-guideline"));
    }],
    ["更新", "PATCH", async () => {
      fireEvent.click(screen.getByTestId("button-edit-guideline-1"));
      fireEvent.click(await screen.findByTestId("button-save-guideline"));
    }],
    ["刪除", "DELETE", () => {
      vi.stubGlobal("confirm", () => true);
      fireEvent.click(screen.getByTestId("button-delete-guideline-1"));
    }],
  ])("%s後重查新人進度", async (_name, method, act) => {
    show(<GuidelinesPage />);
    openTab();
    await screen.findByTestId("row-onboarding-progress-3");
    await screen.findByTestId("button-edit-guideline-1");
    const progressCalls = () => fetchMock.mock.calls.filter(([url]) => url === "/api/guidelines/onboarding-progress").length;
    expect(progressCalls()).toBe(1);

    await act();

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === method)).toBe(true));
    await vi.waitFor(() => expect(progressCalls()).toBe(2));
  });

  it("進度載入失敗只顯示一句話，仍可編輯", async () => {
    progress = () => json({}, 500);
    show(<GuidelinesPage />);
    openTab();

    expect(await screen.findByText("新人進度載入失敗")).toBeTruthy();
    expect(await screen.findByTestId("button-edit-guideline-1")).toBeTruthy();
  });
});

describe("簽署紀錄", () => {
  it("新人流程顯示中文類別", async () => {
    show(<GuidelineAcksPage />);
    const row = await screen.findByTestId("row-ack-1");
    expect(within(row).getByText("新人流程")).toBeTruthy();
  });
});
