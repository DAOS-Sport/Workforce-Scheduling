// @vitest-environment jsdom

/** LINE 授權點錯、登入失敗後的補救流程（打卡頁）。 */

import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import LiffClockInPage from "./liff-clock-in";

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

const PROFILE = { userId: "U-test", displayName: "測試員工" };
const DENIED_URL = "/liff/clock-in?error=access_denied&error_description=denied&state=abc&liffOAuth2Error=1&keep=1";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VITE_LIFF_ID", "test-liff");
  liffMock.init.mockResolvedValue(undefined);
  liffMock.isLoggedIn.mockReturnValue(true);
  liffMock.isInClient.mockReturnValue(false);
  liffMock.getProfile.mockResolvedValue(PROFILE);
  vi.stubGlobal("fetch", vi.fn());
  window.history.replaceState({}, "", "/liff/clock-in");
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const noClockButton = () => expect(screen.queryByTestId("button-clock-in")).toBeNull();

describe("A 重新登入真的從頭走一次", () => {
  it("取得身分失敗 → 不顯示打卡按鈕；重新登入會清掉失效登入並重新載入", async () => {
    liffMock.getProfile.mockRejectedValue(new Error("The access token expired"));
    render(<LiffClockInPage />);

    const restart = await screen.findByTestId("button-restart-login");
    expect(restart.textContent).toContain("重新登入");
    noClockButton();
    fireEvent.click(restart);

    await waitFor(() => expect(reloadMock).toHaveBeenCalledWith("/liff/clock-in"));
    expect(liffMock.logout).toHaveBeenCalled();
    noClockButton();
  });

  const returnWithCode = () => {
    window.history.replaceState({}, "", "/liff/clock-in?code=abc&state=xyz&keep=1");
    return render(<LiffClockInPage />);
  };

  it("授權回來仍未登入（例如換了瀏覽器）只自動重試一次，之後停在說明畫面", async () => {
    liffMock.isLoggedIn.mockReturnValue(false);
    const first = returnWithCode();
    await waitFor(() => expect(liffMock.login).toHaveBeenCalledTimes(1));
    // 舊授權碼不能跟著帶進下一次的回跳網址
    expect(window.location.search).toBe("?keep=1");
    first.unmount();

    returnWithCode();
    expect(await screen.findByTestId("button-restart-login")).toBeTruthy();
    expect(liffMock.login).toHaveBeenCalledTimes(1);
  });

  it("登入成功後清掉重試記號，下次仍可自動重試", async () => {
    liffMock.isLoggedIn.mockReturnValue(false);
    const first = returnWithCode();
    await waitFor(() => expect(liffMock.login).toHaveBeenCalledTimes(1));
    first.unmount();

    liffMock.isLoggedIn.mockReturnValue(true);
    const ok = returnWithCode();
    await screen.findByTestId("button-clock-in");
    ok.unmount();

    liffMock.isLoggedIn.mockReturnValue(false);
    returnWithCode();
    await waitFor(() => expect(liffMock.login).toHaveBeenCalledTimes(2));
  });

  it("登入成功後清掉網址上的授權碼，之後過期重載才會自動重新登入", async () => {
    window.history.replaceState({}, "", "/liff/clock-in?code=ok&state=s&liffClientId=123&keep=1");
    render(<LiffClockInPage />);

    await screen.findByTestId("button-clock-in");
    expect(window.location.search).toBe("?keep=1");
  });

  it("LINE 內建 LIFF 瀏覽器裡沒登入時不呼叫 login()，顯示說明", async () => {
    liffMock.isInClient.mockReturnValue(true);
    liffMock.isLoggedIn.mockReturnValue(false);
    render(<LiffClockInPage />);

    expect(await screen.findByTestId("card-login-issue")).toBeTruthy();
    expect(liffMock.login).not.toHaveBeenCalled();
  });
});

describe("B 拒絕授權", () => {
  it("清掉錯誤參數、顯示白話說明與重新授權，不自動登入", async () => {
    window.history.replaceState({}, "", DENIED_URL);
    render(<LiffClockInPage />);

    const card = await screen.findByTestId("card-login-issue");
    expect(card.textContent).toContain("剛才沒有同意授權");
    expect(card.textContent).toContain("要同意授權才能打卡");
    expect(screen.getByTestId("button-restart-login").textContent).toContain("重新授權");
    expect(window.location.search).toBe("?keep=1");
    expect(liffMock.init).not.toHaveBeenCalled();
    expect(liffMock.login).not.toHaveBeenCalled();
    noClockButton();
  });

  it("LIFF 瀏覽器內拒絕後改用手機瀏覽器 → 不呼叫 init，直接外開員工入口", async () => {
    window.history.replaceState({}, "", DENIED_URL);
    liffMock.isInClient.mockReturnValue(true);
    render(<LiffClockInPage />);
    fireEvent.click(await screen.findByTestId("button-open-portal-browser"));

    await waitFor(() =>
      expect(liffMock.openWindow).toHaveBeenCalledWith({ url: `${window.location.origin}/portal`, external: true }),
    );
    expect(liffMock.init).not.toHaveBeenCalled();
  });

  it("第一次拒絕、第二次同意後能打卡", async () => {
    window.history.replaceState({}, "", DENIED_URL);
    liffMock.isLoggedIn.mockReturnValue(false);
    const denied = render(<LiffClockInPage />);
    fireEvent.click(await screen.findByTestId("button-restart-login"));
    await waitFor(() => expect(reloadMock).toHaveBeenCalledWith("/liff/clock-in?keep=1"));
    denied.unmount();

    // 重新載入：還沒登入 → 再送一次授權
    window.history.replaceState({}, "", reloadMock.mock.calls[0][0]);
    const second = render(<LiffClockInPage />);
    await waitFor(() => expect(liffMock.login).toHaveBeenCalledTimes(1));
    second.unmount();

    // 這次按了同意
    window.history.replaceState({}, "", "/liff/clock-in?code=ok&state=s");
    liffMock.isLoggedIn.mockReturnValue(true);
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 25, longitude: 121, accuracy: 10 } } as GeolocationPosition),
      },
    });
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({
        status: "success", clockType: "in", venueName: "測試場館", distance: 5, time: "08:00",
        date: "2026-01-01", shiftInfo: null, failReason: null, employeeName: "測試員工", radius: 300,
      }),
    } as Response);
    render(<LiffClockInPage />);
    fireEvent.click(await screen.findByTestId("button-clock-in"));
    expect((await screen.findByTestId("card-clock-result")).textContent).toContain("上班打卡成功");
  });
});

describe("C 逾時、載入失敗、設定缺漏", () => {
  it.each([
    ["初始化一直不回應", () => liffMock.init.mockReturnValue(new Promise(() => {}))],
    ["取得身分一直不回應", () => liffMock.getProfile.mockReturnValue(new Promise(() => {}))],
  ])("%s → 逾時後顯示說明與兩個按鈕", async (_name, arrange) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    arrange();
    render(<LiffClockInPage />);
    await act(() => vi.advanceTimersByTimeAsync(15_000));

    expect(screen.getByTestId("card-login-issue").textContent).toContain("等太久");
    expect(screen.getByTestId("button-restart-login").textContent).toContain("重新登入");
    expect(screen.getByTestId("button-open-portal-browser").textContent).toContain("改用手機瀏覽器打開員工入口");
    noClockButton();
  });

  it("逾時後身分才回來 → 直接可以打卡", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let resolve!: (p: typeof PROFILE) => void;
    liffMock.getProfile.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<LiffClockInPage />);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await act(async () => resolve(PROFILE));

    expect(screen.getByTestId("button-clock-in")).toBeTruthy();
    expect(screen.queryByTestId("card-login-issue")).toBeNull();
  });

  it("SDK／初始化失敗 → 說明＋兩個按鈕＋員工入口網址", async () => {
    liffMock.init.mockRejectedValue(new Error("Failed to fetch"));
    render(<LiffClockInPage />);

    expect((await screen.findByTestId("card-login-issue")).textContent).toContain("LINE 登入失敗");
    expect(screen.getByTestId("button-restart-login")).toBeTruthy();
    expect(screen.getByTestId("button-open-portal-browser")).toBeTruthy();
    expect(screen.getByTestId("text-portal-url").textContent).toContain("/portal");
  });

  it("沒有 LIFF ID → 顯示設定缺漏，不呼叫 init", async () => {
    vi.stubEnv("VITE_LIFF_ID", "");
    render(<LiffClockInPage />);

    expect((await screen.findByTestId("card-login-issue")).textContent).toContain("設定缺漏");
    expect(screen.getByTestId("button-open-portal-browser")).toBeTruthy();
    expect(liffMock.init).not.toHaveBeenCalled();
  });

  it("LIFF 瀏覽器內按改用手機瀏覽器 → 用外部瀏覽器開員工入口", async () => {
    liffMock.isInClient.mockReturnValue(true);
    liffMock.getProfile.mockRejectedValue(new Error("no permission"));
    render(<LiffClockInPage />);
    fireEvent.click(await screen.findByTestId("button-open-portal-browser"));

    await waitFor(() =>
      expect(liffMock.openWindow).toHaveBeenCalledWith({ url: `${window.location.origin}/portal`, external: true }),
    );
  });
});
