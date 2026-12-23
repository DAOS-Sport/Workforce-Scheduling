// @vitest-environment jsdom

/** 登入失敗後「改用手機瀏覽器打開員工入口」。 */

import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LineLoginRecovery } from "./line-login-recovery";

const liffMock = vi.hoisted(() => ({
  id: "",
  init: vi.fn(),
  isInClient: vi.fn(),
  openWindow: vi.fn(),
}));

vi.mock("@line/liff", () => ({ default: liffMock }));

const originalLocation = window.location;
const ORIGIN = "https://app.example.com";
let loc: { href: string; origin: string };

beforeEach(() => {
  loc = { href: `${ORIGIN}/liff`, origin: ORIGIN };
  Object.defineProperty(window, "location", { configurable: true, value: loc });
  vi.stubEnv("VITE_LIFF_ID", "test-liff");
  liffMock.init.mockReset();
  liffMock.isInClient.mockReset().mockReturnValue(true);
  liffMock.openWindow.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

const openPortal = () => fireEvent.click(screen.getByTestId("button-open-portal-browser"));

/** 真實 SDK：Android 沒 init 過，openWindow 同步丟 INVALID_CONFIG。 */
function androidWithoutInit() {
  liffMock.openWindow.mockImplementation(() => { throw new Error("INVALID_CONFIG"); });
}

describe("改用手機瀏覽器打開員工入口", () => {
  it("LIFF 內：直接 openWindow external，不呼叫 init、不跳頁", async () => {
    render(<LineLoginRecovery />);
    openPortal();

    await waitFor(() =>
      expect(liffMock.openWindow).toHaveBeenCalledWith({ url: `${ORIGIN}/portal`, external: true }));
    expect(liffMock.init).not.toHaveBeenCalled();
    expect(loc.href).toBe(`${ORIGIN}/liff`);
    expect(screen.queryByTestId("button-copy-portal-url")).toBeNull();
  });

  it("LIFF 內打不開：留在原畫面，提示並可複製網址", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    androidWithoutInit();
    render(<LineLoginRecovery />);
    openPortal();

    expect((await screen.findByRole("alert")).textContent)
      .toBe("這支手機沒辦法直接打開，請複製網址，貼到 Chrome／Safari 開啟");
    expect(loc.href).toBe(`${ORIGIN}/liff`);
    expect(liffMock.init).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-copy-portal-url"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${ORIGIN}/portal`));
    expect(await screen.findByText("已複製")).toBeTruthy();
  });

  it.each([
    ["visible", true],
    ["hidden", false],
  ])("openWindow 沒丟錯、1 秒後頁面 %s", async (state, shown) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state as DocumentVisibilityState);
    render(<LineLoginRecovery />);
    openPortal();

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(liffMock.openWindow).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert") !== null).toBe(shown);
    expect(screen.queryByTestId("button-copy-portal-url") !== null).toBe(shown);
  });

  it("複製失敗：請使用者長按網址", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    androidWithoutInit();
    render(<LineLoginRecovery />);
    openPortal();

    fireEvent.click(await screen.findByTestId("button-copy-portal-url"));
    expect(await screen.findByText("無法自動複製，請長按網址手動複製。")).toBeTruthy();
  });

  it("不在 LIFF 內：走 openExternalBrowser=1", async () => {
    liffMock.isInClient.mockReturnValue(false);
    render(<LineLoginRecovery />);
    openPortal();

    await waitFor(() => expect(loc.href).toBe(`${ORIGIN}/portal?openExternalBrowser=1`));
    expect(liffMock.openWindow).not.toHaveBeenCalled();
    expect(liffMock.init).not.toHaveBeenCalled();
  });
});
