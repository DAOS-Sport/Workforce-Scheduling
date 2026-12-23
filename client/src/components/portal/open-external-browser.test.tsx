// @vitest-environment jsdom

/** 兩顆「改用手機瀏覽器」按鈕在 SDK 慢、init 失敗、iPad 桌面 UA 時的行為。 */

import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LocationPermissionHelp } from "./location-permission-help";
import { LineLoginRecovery } from "./line-login-recovery";
import { UA_ANDROID_LIFF, UA_IPAD_LIFF, UA_IPHONE_LIFF } from "@/lib/__fixtures__/user-agents";

const ORIGIN = "https://app.example.com";
const originalLocation = window.location;

let loc: { href: string; origin: string };
let inited: boolean;
let markReady: () => void;
const liffMock = {
  id: "",
  ready: Promise.resolve() as Promise<void>,
  init: vi.fn(),
  isInClient: vi.fn(),
  getOS: vi.fn(),
  openWindow: vi.fn(),
};

/** 模擬 SDK 分段下載中：呼叫回傳的函式才下載完。 */
function holdSdkDownload() {
  let finish!: () => void;
  const downloaded = new Promise<void>((r) => { finish = r; });
  vi.resetModules();
  vi.doMock("@line/liff", async () => {
    await downloaded;
    return { default: liffMock };
  });
  return finish;
}

function succeedInit() {
  inited = true;
  markReady();
  return Promise.resolve();
}

beforeEach(() => {
  loc = { href: `${ORIGIN}/portal`, origin: ORIGIN };
  Object.defineProperty(window, "location", { configurable: true, value: loc });
  vi.stubEnv("VITE_LIFF_ID", "1234-abcd");
  inited = false;
  liffMock.id = "";
  liffMock.ready = new Promise<void>((r) => { markReady = r; });
  liffMock.init.mockReset().mockImplementation(succeedInit);
  liffMock.isInClient.mockReset().mockReturnValue(true);
  liffMock.getOS.mockReset().mockReturnValue("android");
  // 真實 SDK：走原生橋接時，沒 init 成功過就打不開。
  liffMock.openWindow.mockReset().mockImplementation(() => {
    if (liffMock.getOS() !== "ios" && !inited) throw new Error("INVALID_CONFIG");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("@line/liff");
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

function useUa(userAgent: string) {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 5 });
}

const buttons = [
  ["定位說明", "button-open-external-browser", () => <LocationPermissionHelp origin={ORIGIN} />],
  ["登入失敗", "button-open-portal-browser", () => <LineLoginRecovery />],
] as const;

describe.each(buttons)("%s的外開按鈕：LIFF 內 SDK 下載慢", (_name, testId, view) => {
  it.each([
    ["超過 3 秒但下載得完：照樣外開", 3_500, 1],
    ["超過登入逾時：留在原頁提示", 16_000, 0],
  ])("%s", async (_case, elapsed, opened) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    useUa(UA_IPHONE_LIFF);
    liffMock.getOS.mockReturnValue("ios");
    const finishDownload = holdSdkDownload();
    render(view());

    fireEvent.click(screen.getByTestId(testId));
    await act(() => vi.advanceTimersByTimeAsync(elapsed));
    expect(loc.href).toBe(`${ORIGIN}/portal`);
    finishDownload();
    await act(async () => { await import("@line/liff"); });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(loc.href).toBe(`${ORIGIN}/portal`);
    expect(liffMock.openWindow).toHaveBeenCalledTimes(opened);
    expect(screen.getByRole("alert").textContent).toContain("沒辦法直接打開");
  });
});

describe("定位說明外開前的 init", () => {
  const open = () => fireEvent.click(screen.getByTestId("button-open-external-browser"));

  beforeEach(() => { holdSdkDownload()(); });

  it("第一次 init 失敗、第二次成功後能外開", async () => {
    useUa(UA_ANDROID_LIFF);
    liffMock.init.mockImplementationOnce(() => {
      liffMock.id = "1234-abcd"; // 真實 SDK：init 失敗後 liff.id 還是留著。
      return Promise.reject(new Error("init failed"));
    });
    render(<LocationPermissionHelp origin={ORIGIN} />);

    open();
    expect(await screen.findByRole("alert")).toBeTruthy();
    open();
    await waitFor(() => expect(liffMock.init).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(liffMock.openWindow.mock.results.at(-1)?.type).toBe("return"));
    expect(loc.href).toBe(`${ORIGIN}/portal`);
  });

  it("init 成功過就不再 init", async () => {
    useUa(UA_ANDROID_LIFF);
    succeedInit();
    render(<LocationPermissionHelp origin={ORIGIN} />);

    open();
    await waitFor(() => expect(liffMock.openWindow).toHaveBeenCalledTimes(1));
    expect(liffMock.init).not.toHaveBeenCalled();
  });

  it("iPad 桌面版 UA 的 LIFF 會先 init", async () => {
    useUa(UA_IPAD_LIFF);
    liffMock.getOS.mockReturnValue("web");
    render(<LocationPermissionHelp origin={ORIGIN} />);

    open();
    await waitFor(() => expect(liffMock.openWindow).toHaveBeenCalledTimes(1));
    expect(liffMock.init).toHaveBeenCalledWith({ liffId: "1234-abcd" });
    expect(liffMock.openWindow.mock.results[0].type).toBe("return");
  });

  it("網址帶授權錯誤參數：init 前先清掉，保留其他參數與 hash", async () => {
    useUa(UA_ANDROID_LIFF);
    loc.href = `${ORIGIN}/portal?error=access_denied&liffOAuth2Error=true&state=s&keep=1#access_token=T`;
    const replace = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    render(<LocationPermissionHelp origin={ORIGIN} />);

    open();
    await waitFor(() => expect(liffMock.init).toHaveBeenCalled());
    expect(replace).toHaveBeenCalledWith(null, "", "/portal?keep=1#access_token=T");
    expect(replace.mock.invocationCallOrder[0]).toBeLessThan(liffMock.init.mock.invocationCallOrder[0]);
  });
});
