// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryObserver } from "@tanstack/react-query";
import App from "./App";
import { queryClient } from "./lib/queryClient";
import { CENTRAL_LOGIN_MARK } from "@/pages/admin-login";

vi.mock("@/components/ui/sidebar", () => ({
  SidebarProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SidebarTrigger: () => null,
}));
vi.mock("@/components/app-sidebar", () => ({
  AppSidebar: ({ onLogout }: { onLogout: () => void }) => <button onClick={onLogout}>測試登出</button>,
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let me: () => Promise<Response>;
let loggedIn = false;
let fetchMock: ReturnType<typeof vi.fn>;
let submitted: string[];

beforeEach(() => {
  queryClient.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  loggedIn = false;
  submitted = [];
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) {
    submitted.push(`${this.method} ${this.getAttribute("action")}`);
  });
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/admin/me") return me();
    if (url === "/api/admin/login-options") return json({ sharedPasswordEnabled: true, lineEnabled: false, legacyLogin: true });
    if (url === "/__auth/status") return json({ loggedIn });
    if (url === "/api/admin/logout") {
      me = async () => json({ message: "unauthorized" }, 401);
      return json({ success: true });
    }
    throw new Error(`Unexpected local fixture request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const legacyLogoutCalled = () => fetchMock.mock.calls.some(([url]) => url === "/api/admin/logout");

describe("admin guard", () => {
  it("shows the login page on 401", async () => {
    me = async () => json({ message: "unauthorized" }, 401);
    render(<App />);
    expect(await screen.findByTestId("input-admin-password")).toBeTruthy();
  });

  it("shows the server message on 403 without redirecting, and switches account through central logout", async () => {
    me = async () => json({ message: "此角色沒有後台權限" }, 403);
    loggedIn = true;
    render(<App />);
    expect(await screen.findByText("沒有此系統權限")).toBeTruthy();
    expect(screen.getByText("此角色沒有後台權限")).toBeTruthy();
    expect(screen.queryByTestId("admin-login-page")).toBeNull();
    fireEvent.click(screen.getByText("換帳號登入"));
    await waitFor(() => expect(submitted).toEqual(["post /__auth/logout"]));
  });

  it("switches account through the old logout when there is no central session", async () => {
    me = async () => json({ message: "此角色沒有後台權限" }, 403);
    render(<App />);
    fireEvent.click(await screen.findByText("換帳號登入"));
    expect(await screen.findByTestId("admin-login-page")).toBeTruthy();
    expect(legacyLogoutCalled()).toBe(true);
    expect(submitted).toEqual([]);
  });

  it.each([
    ["server error", async () => json({ message: "boom" }, 500)],
    ["network failure", async () => { throw new TypeError("fetch failed"); }],
  ])("offers retry instead of login on %s", async (_name, failing) => {
    me = failing;
    render(<App />);
    expect(await screen.findByText("暫時無法確認登入狀態")).toBeTruthy();
    expect(screen.queryByTestId("admin-login-page")).toBeNull();
    me = async () => json({ id: 90001, name: "測試甲", permissions: [] });
    fireEvent.click(screen.getByText("重試"));
    expect(await screen.findByText("測試登出")).toBeTruthy();
  });

  it("logs a central staff user out with a page-level form post", async () => {
    sessionStorage.setItem(CENTRAL_LOGIN_MARK, String(Date.now()));
    loggedIn = true;
    me = async () => json({ id: -2, name: "測試甲", authKind: "staff", employeeCode: "9000001", permissions: [] });
    render(<App />);
    fireEvent.click(await screen.findByText("測試登出"));
    await waitFor(() => expect(submitted).toEqual(["post /__auth/logout"]));
    expect(legacyLogoutCalled()).toBe(true);
    expect(sessionStorage.getItem(CENTRAL_LOGIN_MARK)).toBeNull();
  });

  it("shows a re-login bar and keeps the page when a later request gets 401", async () => {
    me = async () => json({ id: -2, name: "測試甲", authKind: "staff", employeeCode: "9000001", permissions: [] });
    render(<App />);
    await screen.findByText("測試登出");
    fetchMock.mockImplementation(async () => json({ message: "請先登入管理後台" }, 401));
    await queryClient.fetchQuery({ queryKey: ["custom"], queryFn: async () => { throw new Error("載入失敗"); } }).catch(() => {});
    const link = await screen.findByText("重新登入");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("測試登出")).toBeTruthy();
    fireEvent.click(link);
    expect(screen.queryByText("重新登入")).toBeNull();
  });

  it("reloads failed data when the user comes back after logging in again", async () => {
    const staff = async () => json({ id: -2, name: "測試甲", authKind: "staff", employeeCode: "9000001", permissions: [] });
    me = staff;
    render(<App />);
    await screen.findByText("測試登出");
    me = async () => json({ message: "請先登入管理後台" }, 401);
    const load = vi.fn(async () => { if (me !== staff) throw new Error("載入失敗"); return "資料"; });
    const observer = new QueryObserver(queryClient, { queryKey: ["custom"], queryFn: load });
    const stop = observer.subscribe(() => {});
    fireEvent.click(await screen.findByText("重新登入"));
    me = staff;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(observer.getCurrentResult().data).toBe("資料"));
    expect(screen.queryByText("重新登入")).toBeNull();
    stop();
  });

  it("shows no re-login bar when a request fails but the login is still valid", async () => {
    me = async () => json({ id: -2, name: "測試甲", authKind: "staff", employeeCode: "9000001", permissions: [] });
    render(<App />);
    await screen.findByText("測試登出");
    const before = fetchMock.mock.calls.length;
    await queryClient.fetchQuery({ queryKey: ["custom"], queryFn: async () => { throw new Error("載入失敗"); } }).catch(() => {});
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText("重新登入")).toBeNull();
  });

  it("keeps the old logout for old logins", async () => {
    me = async () => json({ id: -1, name: "測試甲", authKind: "shared_password", permissions: [] });
    render(<App />);
    fireEvent.click(await screen.findByText("測試登出"));
    expect(await screen.findByTestId("admin-login-page")).toBeTruthy();
    expect(submitted).toEqual([]);
  });
});
