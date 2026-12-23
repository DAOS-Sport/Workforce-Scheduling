// @vitest-environment jsdom

/** 員工入口的 LINE 登入失敗與重新授權。 */

import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { queryClient } from "@/lib/queryClient";
import { UA_IPHONE_LINE, UA_IPHONE_LIFF, UA_DESKTOP_CHROME } from "@/lib/__fixtures__/user-agents";
import PortalPage from "./portal";

const { liffMock, reloadMock } = vi.hoisted(() => ({
  liffMock: {
    init: vi.fn(),
    isLoggedIn: vi.fn(),
    isInClient: vi.fn(),
    getProfile: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    openWindow: vi.fn(),
  },
  reloadMock: vi.fn(),
}));

vi.mock("@line/liff", () => ({ default: liffMock }));
vi.mock("@/lib/reload", () => ({ reloadTo: reloadMock }));

const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  statusText: "",
  json: () => Promise.resolve(body),
  text: () => Promise.resolve(JSON.stringify(body)),
});

const realLocation = window.location;
let visited: string[] = [];

/** 攔下整頁跳轉（授權網址）。 */
function captureNavigation() {
  visited = [];
  const fake = {
    origin: realLocation.origin,
    get pathname() { return realLocation.pathname; },
    get search() { return realLocation.search; },
    set href(v: string) { visited.push(v); },
    get href() { return realLocation.href; },
  };
  vi.stubGlobal("window", new Proxy(window, { get: (t, k) => (k === "location" ? fake : Reflect.get(t, k)) }));
}

function mount(ua: string, url = "/portal") {
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: ua });
  window.history.replaceState({}, "", url);
  return render(
    <QueryClientProvider client={queryClient}>
      <PortalPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.stubEnv("VITE_LIFF_ID", "test-liff");
  vi.stubEnv("VITE_LINE_CHANNEL_ID", "test-channel");
  liffMock.init.mockResolvedValue(undefined);
  liffMock.isLoggedIn.mockReturnValue(true);
  liffMock.isInClient.mockReturnValue(false);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(200, [])));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("D 員工入口登入失敗", () => {
  it("一般登入的授權網址不帶 prompt", async () => {
    mount(UA_DESKTOP_CHROME);
    const button = await screen.findByTestId("button-line-login");
    expect(button.textContent).toContain("LINE 登入");
    expect(screen.queryByTestId("text-login-error")).toBeNull();
    captureNavigation();
    fireEvent.click(button);

    expect(visited[0]).toContain("https://access.line.me/oauth2/v2.1/authorize");
    expect(visited[0]).not.toContain("prompt=");
  });

  it("access_denied：清掉參數、原因常駐、重新授權帶 prompt=consent", async () => {
    mount(UA_IPHONE_LINE, "/portal/callback?error=access_denied&error_description=denied&state=s");

    expect((await screen.findByTestId("text-login-error")).textContent).toContain("剛才沒有同意授權");
    expect(window.location.pathname + window.location.search).toBe("/portal");
    expect(liffMock.init).not.toHaveBeenCalled();
    const button = screen.getByTestId("button-line-login");
    expect(button.textContent).toContain("重新授權");
    captureNavigation();
    fireEvent.click(button);

    expect(visited[0]).toContain("&prompt=consent");
  });

  it("授權碼換身分失敗 → 原因留在畫面上", async () => {
    vi.mocked(fetch).mockImplementation((async (url: string) =>
      String(url).includes("line-callback") ? reply(401, { message: "LINE 驗證失敗" }) : reply(200, [])) as any);
    mount(UA_DESKTOP_CHROME, "/portal/callback?code=abc&state=s");

    expect((await screen.findByTestId("text-login-error")).textContent).toContain("LINE 驗證失敗");
    expect(screen.getByTestId("button-line-login").textContent).toContain("重新授權");
  });

  it("LINE 內自動登入失敗 → 原因常駐，重新登入清掉失效登入後重新載入", async () => {
    liffMock.isInClient.mockReturnValue(true);
    liffMock.getProfile.mockRejectedValue(new Error("The access token expired"));
    mount(UA_IPHONE_LIFF);

    expect((await screen.findByTestId("text-login-error")).textContent).toContain("LINE");
    expect(screen.getByTestId("button-open-portal-browser")).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-restart-login"));

    await waitFor(() => expect(reloadMock).toHaveBeenCalledWith("/portal"));
    expect(liffMock.logout).toHaveBeenCalled();
  });

  it.each([
    ["LINE 內", true, UA_IPHONE_LINE],
    ["手機瀏覽器", false, UA_DESKTOP_CHROME],
  ])("%s：LIFF 授權回來（帶 liffClientId）由 init 交換，不送 line-callback", async (_name, inClient, ua) => {
    liffMock.isInClient.mockReturnValue(inClient);
    liffMock.getProfile.mockResolvedValue({ userId: "U-test", displayName: "測試員工" });
    vi.mocked(fetch).mockImplementation((async (url: string) =>
      String(url).includes("/api/portal/verify") ? reply(401, { message: "測試用回覆" }) : reply(200, [])) as any);
    mount(ua, "/portal?liff.hback=2&code=abc&liffClientId=123&state=s");

    await waitFor(() => expect(vi.mocked(fetch).mock.calls.map((c) => String(c[0]))).toContain("/api/portal/verify"));
    expect(liffMock.init).toHaveBeenCalledWith({ liffId: "test-liff" });
    expect(vi.mocked(fetch).mock.calls.map((c) => String(c[0]))).not.toContain("/api/portal/line-callback");
    expect(window.location.search).not.toMatch(/code=|liffClientId=/);
  });

  it.each([
    ["授權網址帶 error", "/portal/callback?error=access_denied&state=s"],
    ["授權碼換身分失敗", "/portal/callback?code=abc&state=s"],
  ])("LIFF 內%s → 顯示重新登入與改用手機瀏覽器", async (_name, url) => {
    vi.mocked(fetch).mockImplementation((async (u: string) =>
      String(u).includes("line-callback") ? reply(401, { message: "LINE 驗證失敗" }) : reply(200, [])) as any);
    mount(UA_IPHONE_LIFF, url);

    expect(await screen.findByTestId("button-restart-login")).toBeTruthy();
    expect(screen.getByTestId("button-open-portal-browser")).toBeTruthy();
  });

  it.each([
    ["授權網址帶 error", "/portal/callback?error=access_denied&state=s"],
    ["授權碼換身分失敗", "/portal/callback?code=abc&state=s"],
  ])("LINE 一般瀏覽器%s → 只有改用手機瀏覽器，沒有「重新登入」", async (_name, url) => {
    vi.mocked(fetch).mockImplementation((async (u: string) =>
      String(u).includes("line-callback") ? reply(401, { message: "LINE 驗證失敗" }) : reply(200, [])) as any);
    mount(UA_IPHONE_LINE, url);

    expect(await screen.findByTestId("button-open-portal-browser")).toBeTruthy();
    expect(screen.queryByTestId("button-restart-login")).toBeNull();
    expect(screen.getByTestId("button-line-login").textContent).toContain("重新授權");
  });

  it.each([
    ["授權網址帶 error", "/portal/callback?error=access_denied&state=s"],
    ["授權碼換身分失敗", "/portal/callback?code=abc&state=s"],
  ])("外部瀏覽器%s → 不多顯示補救按鈕", async (_name, url) => {
    vi.mocked(fetch).mockImplementation((async (u: string) =>
      String(u).includes("line-callback") ? reply(401, { message: "LINE 驗證失敗" }) : reply(200, [])) as any);
    mount(UA_DESKTOP_CHROME, url);

    await screen.findByTestId("text-login-error");
    expect(screen.queryByTestId("button-restart-login")).toBeNull();
  });

  const generic = "連線或系統暫時有問題，請稍後再試。";
  const failures: [string, () => Promise<unknown>, string][] = [
    ["JSON 帶 message", async () => reply(403, { message: "此帳號已停用" }), "此帳號已停用"],
    ["502 HTML", async () => ({ ...reply(502, ""), text: async () => "<html>Bad Gateway</html>" }), generic],
    ["500 帶 JSON message", async () => reply(500, { message: "relation does not exist" }), generic],
    ["網路中斷", async () => { throw new TypeError("Failed to fetch"); }, generic],
  ];

  it.each(failures)("line-callback %s → 只顯示可讀原因", async (_name, respond, reason) => {
    vi.mocked(fetch).mockImplementation((async (u: string) =>
      String(u).includes("line-callback") ? respond() : reply(200, [])) as any);
    mount(UA_DESKTOP_CHROME, "/portal/callback?code=abc&state=s");

    expect((await screen.findByTestId("text-login-error")).textContent).toBe(`LINE 登入失敗：${reason}`);
  });

  it.each(failures)("verify %s → 只顯示可讀原因", async (_name, respond, reason) => {
    liffMock.isInClient.mockReturnValue(true);
    liffMock.getProfile.mockResolvedValue({ userId: "U-test", displayName: "測試員工" });
    vi.mocked(fetch).mockImplementation((async (u: string) =>
      String(u).includes("/api/portal/verify") ? respond() : reply(200, [])) as any);
    mount(UA_IPHONE_LINE);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(`驗證失敗：${reason}`);
  });

  it("LINE 內自動登入一直不回應 → 停止轉圈並提供重新登入", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    liffMock.init.mockReturnValue(new Promise(() => {}));
    mount(UA_IPHONE_LIFF);
    await act(() => vi.advanceTimersByTimeAsync(15_000));

    expect(screen.getByTestId("text-login-error").textContent).toContain("等太久");
    expect(screen.getByTestId("button-restart-login")).toBeTruthy();
    expect(screen.getByTestId("button-line-login")).toBeTruthy();
  });
});
