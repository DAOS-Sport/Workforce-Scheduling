// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminLoginPage, { CENTRAL_LOGIN_MARK } from "./admin-login";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("admin login choices", () => {
  it("offers personal LINE login and removes shared password and dev-login when the server disables them", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ lineEnabled: true, sharedPasswordEnabled: false, legacyLogin: true }) }));
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    await waitFor(() => expect((screen.getByTestId("button-admin-line-login") as HTMLButtonElement).disabled).toBe(false));
    expect(document.body.contains(screen.queryByTestId("input-admin-password"))).toBe(false);
    expect(document.body.contains(screen.queryByTestId("button-dev-login"))).toBe(false);
    expect(screen.queryByText("使用 Google 登入")).toBeNull();
    expect(document.body.contains(screen.getByText("共用密碼登入已停用，請使用個人 LINE 登入。"))).toBe(true);
  });

  it("keeps password login when enabled and sends only the entered password", async () => {
    const onLogin = vi.fn();
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => ({ ok: true, json: async () => init?.method === "POST" ? { id: -1 } : { lineEnabled: true, sharedPasswordEnabled: true, legacyLogin: true } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminLoginPage onLoginSuccess={onLogin} />);
    const input = await screen.findByTestId("input-admin-password");
    fireEvent.change(input, { target: { value: "test-password" } });
    fireEvent.click(screen.getByTestId("button-admin-login"));
    await waitFor(() => expect(onLogin).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/login", expect.objectContaining({ body: JSON.stringify({ password: "test-password" }), credentials: "include" }));
  });
});

function stubOptions(centralLogin: boolean, legacyLogin = true) {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async (_url, init) => ({ ok: true, json: async () => init?.method === "POST" ? { id: -1 } : { lineEnabled: true, sharedPasswordEnabled: true, centralLogin, legacyLogin } })));
}
function stubLocation(pathname: string, search = "", hash = "") {
  const replace = vi.fn();
  vi.stubGlobal("location", { pathname, search, hash, replace });
  return replace;
}
const redirectUrl = "/__auth/login?return_to=" + encodeURIComponent("/schedule?week=1#top");

describe("central staff login", () => {
  it("redirects with the current path and never shows the old form", async () => {
    stubOptions(true);
    const replace = stubLocation("/schedule", "?week=1", "#top");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(screen.queryByTestId("button-admin-line-login")).toBeNull();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(redirectUrl));
    expect(screen.getByText("正在前往員工登入…")).toBeTruthy();
    expect(screen.getByText("使用 Google 登入")).toBeTruthy();
    expect(screen.queryByTestId("input-admin-password")).toBeNull();
    expect(Number(sessionStorage.getItem(CENTRAL_LOGIN_MARK))).toBeGreaterThan(0);
  });

  it("stops the loop when it comes back within 15 seconds, and can retry or use the old login", async () => {
    sessionStorage.setItem(CENTRAL_LOGIN_MARK, String(Date.now() - 5000));
    stubOptions(true);
    const replace = stubLocation("/schedule", "?week=1", "#top");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(await screen.findByText("登入沒有完成")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText("使用舊登入").getAttribute("href")).toBe("/schedule?week=1&legacy=1#top");
    fireEvent.click(screen.getByText("使用 Google 登入"));
    expect(replace).toHaveBeenCalledWith(redirectUrl);
  });

  it("offers retry and the old login when the login center is down", async () => {
    stubOptions(true);
    const replace = stubLocation("/", "?central=down");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(await screen.findByText("登入中心暫時無法連線")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText("使用舊登入").getAttribute("href")).toBe("/?legacy=1");
    fireEvent.click(screen.getByText("使用 Google 登入"));
    expect(replace).toHaveBeenCalledWith("/__auth/login?return_to=%2F");
  });

  it("lets a rejected account switch account, and drops the message from the address", async () => {
    window.history.replaceState({}, "", "/?central=denied");
    stubOptions(true);
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(await screen.findByText("此帳號沒有排班後台權限")).toBeTruthy();
    const form = screen.getByText("換 Google 帳號登入").closest("form")!;
    expect([form.method, form.getAttribute("action")]).toEqual(["post", "/__auth/logout"]);
    expect(window.location.search).toBe("");
  });

  it("never links to another site when the path starts with two slashes", async () => {
    stubOptions(true);
    stubLocation("//evil.example/", "?central=down");
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect((await screen.findByText("使用舊登入")).getAttribute("href")).toBe("/evil.example/?legacy=1");
  });

  it("redirects again after the 15 second window", async () => {
    sessionStorage.setItem(CENTRAL_LOGIN_MARK, String(Date.now() - 16000));
    stubOptions(true);
    const replace = stubLocation("/");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  });

  it("still redirects when sessionStorage is unusable", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    stubOptions(true);
    const replace = stubLocation("/");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  });

  it("does not redirect the LINE callback page", async () => {
    stubOptions(true);
    const replace = stubLocation("/admin/line-callback", "?error=access_denied");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(await screen.findByTestId("input-admin-password")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("使用 Google 登入"));
    expect(replace).toHaveBeenCalledWith("/__auth/login?return_to=%2F");
  });

  it("offers Google login on the old form and returns to the same page", async () => {
    stubOptions(true);
    const replace = stubLocation("/schedule", "?week=1&legacy=1", "#top");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    fireEvent.click(await screen.findByText("使用 Google 登入"));
    expect(screen.getByTestId("input-admin-password")).toBeTruthy();
    expect(replace).toHaveBeenCalledWith(redirectUrl);
  });

  it("keeps the old form with legacy=1 and drops the parameter after login", async () => {
    window.history.replaceState({}, "", "/schedule?week=1&legacy=1#top");
    stubOptions(true);
    const onLogin = vi.fn();
    render(<AdminLoginPage onLoginSuccess={onLogin} />);
    fireEvent.change(await screen.findByTestId("input-admin-password"), { target: { value: "test-password" } });
    expect(window.location.search).toBe("?week=1&legacy=1");
    fireEvent.click(screen.getByTestId("button-admin-login"));
    await waitFor(() => expect(onLogin).toHaveBeenCalledOnce());
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/schedule?week=1#top");
  });
});

describe("舊登入不可用", () => {
  const oldChoices = () => [screen.queryByTestId("input-admin-password"), screen.queryByTestId("button-admin-line-login"), screen.queryByTestId("button-dev-login"), screen.queryByText("使用舊登入")];

  it.each(["/schedule?legacy=1", "/admin/line-callback?code=c&state=s"])("%s 照沒登入處理，直接去中央登入", async (url) => {
    const [pathname, search] = url.split("?");
    stubOptions(true, false);
    const replace = stubLocation(pathname, "?" + search);
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    await waitFor(() => expect(replace).toHaveBeenCalledOnce());
    expect(replace.mock.calls[0][0]).toBe("/__auth/login?return_to=" + encodeURIComponent(pathname === "/schedule" ? "/schedule" : "/"));
    expect(oldChoices()).toEqual([null, null, null, null]);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it("中央連不上時只剩 Google 按鈕", async () => {
    stubOptions(true, false);
    stubLocation("/", "?central=down");
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(await screen.findByText("登入中心暫時無法連線")).toBeTruthy();
    expect(screen.getByText("使用 Google 登入")).toBeTruthy();
    expect(oldChoices()).toEqual([null, null, null, null]);
  });

  it("中央沒掛上時說明尚未設定，仍有 Google 按鈕", async () => {
    stubOptions(false, false);
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(await screen.findByText("登入服務尚未設定")).toBeTruthy();
    expect(screen.getByText("使用 Google 登入")).toBeTruthy();
    expect(oldChoices()).toEqual([null, null, null, null]);
  });

  it("狀態接口讀取失敗時仍有 Google 按鈕", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    render(<AdminLoginPage onLoginSuccess={() => {}} />);
    expect(await screen.findByText("無法讀取登入設定")).toBeTruthy();
    expect(screen.getByText("使用 Google 登入")).toBeTruthy();
    expect(oldChoices()).toEqual([null, null, null, null]);
  });
});
