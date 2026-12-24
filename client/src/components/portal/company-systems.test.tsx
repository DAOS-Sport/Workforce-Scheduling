// @vitest-environment jsdom

/** 員工入口選單的「公司系統」：外開成功、開不成時的補救。 */

import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { queryClient } from "@/lib/queryClient";
import {
  UA_ANDROID_CHROME, UA_ANDROID_LIFF, UA_DESKTOP_CHROME, UA_IPHONE_LIFF, UA_IPHONE_LINE,
} from "@/lib/__fixtures__/user-agents";
import PortalPage from "@/pages/portal";

const liffMock = vi.hoisted(() => ({
  id: "",
  ready: Promise.resolve(),
  init: vi.fn(),
  isInClient: vi.fn(),
  getOS: vi.fn(),
  openWindow: vi.fn(),
}));

vi.mock("@line/liff", () => ({ default: liffMock }));

const URL_ = "https://daos-central-auth.replit.app/";
const PAGE = "https://app.example.com/portal";
const originalLocation = window.location;
const originalUa = window.navigator.userAgent;
let loc: { href: string; origin: string; search: string; pathname: string; hash: string; reload: () => void };
let writeText: ReturnType<typeof vi.fn>;
let windowOpen: ReturnType<typeof vi.spyOn>;

function setUserAgent(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: ua });
}

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  localStorage.setItem("portal_employee", JSON.stringify({ id: 7, name: "測試員工", employeeCode: "7001", role: "教練" }));
  loc = { href: PAGE, origin: "https://app.example.com", search: "", pathname: "/portal", hash: "", reload: vi.fn() };
  Object.defineProperty(window, "location", { configurable: true, value: loc });
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
  windowOpen = vi.spyOn(window, "open").mockReturnValue(null);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (String(url).includes("guidelines-check") ? { items: [], allAcknowledged: true } : []),
    text: async () => "",
  })));
  liffMock.init.mockReset();
  liffMock.isInClient.mockReset().mockReturnValue(true);
  liffMock.getOS.mockReset().mockReturnValue("ios");
  liffMock.openWindow.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setUserAgent(originalUa);
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

async function clickCompanySystems(ua: string) {
  setUserAgent(ua);
  render(
    <QueryClientProvider client={queryClient}>
      <PortalPage />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByTestId("button-open-menu"));
  const item = screen.getByTestId("menu-item-company-systems");
  expect(item.textContent).toBe("公司系統");
  fireEvent.click(item);
}

const notice = () => screen.queryByTestId("company-systems-open-help");

describe("選單「公司系統」", () => {
  it("LIFF 內：用手機瀏覽器打開，選單關上，不跳頁、不出現提示", async () => {
    await clickCompanySystems(UA_IPHONE_LIFF);

    await waitFor(() => expect(liffMock.openWindow).toHaveBeenCalledWith({ url: URL_, external: true }));
    expect(screen.queryByTestId("drawer-side-menu")).toBeNull();
    expect(loc.href).toBe(PAGE);
    expect(notice()).toBeNull();
  });

  it("LIFF 內打不開：選單關了提示仍在，可複製公司系統網址，也能關掉", async () => {
    liffMock.openWindow.mockImplementation(() => { throw new Error("INVALID_CONFIG"); });
    liffMock.init.mockRejectedValue(new Error("init failed"));
    liffMock.getOS.mockReturnValue("android");
    await clickCompanySystems(UA_ANDROID_LIFF);

    await waitFor(() => expect(notice()).not.toBeNull());
    expect(screen.queryByTestId("drawer-side-menu")).toBeNull();
    const help = within(notice()!);
    expect(help.getByRole("alert").textContent).toContain("沒辦法直接打開公司系統");
    expect(help.getByText(URL_)).toBeTruthy();
    fireEvent.click(help.getByTestId("button-copy-portal-url"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(URL_));
    expect(loc.href).toBe(PAGE);

    // 換到別的畫面，提示還在。
    fireEvent.click(screen.getByTestId("button-open-menu"));
    fireEvent.click(screen.getByTestId("menu-item-guidelines"));
    expect(notice()).not.toBeNull();

    fireEvent.click(screen.getByTestId("button-close-company-systems-help"));
    expect(notice()).toBeNull();
  });

  it("LIFF 內 openWindow 沒丟錯但頁面還在前景：一秒後提示", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    await clickCompanySystems(UA_IPHONE_LIFF);

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(notice()).not.toBeNull();
  });

  it("LINE 內建瀏覽器：網址帶 openExternalBrowser=1", async () => {
    liffMock.isInClient.mockReturnValue(false);
    await clickCompanySystems(UA_IPHONE_LINE);

    await waitFor(() => expect(loc.href).toBe(`${URL_}?openExternalBrowser=1`));
    expect(liffMock.openWindow).not.toHaveBeenCalled();
  });

  it.each([
    ["Android Chrome", UA_ANDROID_CHROME],
    ["電腦 Chrome", UA_DESKTOP_CHROME],
  ])("一般瀏覽器（%s）：點下去立刻開新分頁，切斷 opener", async (_name, ua) => {
    const tab = { opener: window as unknown, location: { href: "" } };
    windowOpen.mockReturnValue(tab as unknown as Window);
    await clickCompanySystems(ua);

    expect(windowOpen).toHaveBeenCalledWith("", "_blank");
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe(URL_);
    expect(loc.href).toBe(PAGE);
    expect(notice()).toBeNull();
  });

  it("新分頁被擋：同一頁前往", async () => {
    await clickCompanySystems(UA_DESKTOP_CHROME);

    expect(loc.href).toBe(URL_);
  });

  it("開啟時出錯：只出現提示，打卡首頁與選單照常", async () => {
    windowOpen.mockImplementation(() => { throw new Error("blocked"); });
    await clickCompanySystems(UA_DESKTOP_CHROME);

    expect(notice()).not.toBeNull();
    expect(screen.getByTestId("button-clock-in")).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-open-menu"));
    expect(screen.getByTestId("menu-item-home")).toBeTruthy();
  });
});
