import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import session from "express-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ enabled: vi.fn(), permissions: vi.fn(), getEmployee: vi.fn(), byLine: vi.fn(), exchange: vi.fn(), profile: vi.fn() }));
vi.mock("./admin.repository", () => ({ adminRepository: { sharedPasswordEnabled: mocks.enabled, rolePermissions: mocks.permissions, recordPersonalLogin: vi.fn() } }));
vi.mock("../employee/employee.service", () => ({ employeeService: { getEmployee: mocks.getEmployee, getEmployeesByLineId: mocks.byLine } }));
vi.mock("../../adapters/line", () => ({ exchangeLoginCode: mocks.exchange, fetchLoginProfile: mocks.profile }));

import { mountAdminAuthRoutes } from "./admin.routes";
import { gateAdminApi, requireAdmin } from "../../shared/middleware/requireAdmin";
import { currentAdmin } from "../../shared/middleware/adminIdentity";

const EMPLOYEE = { id: 7, name: "個人測試", role: "行政專員", status: "active", lineId: "U7" };
const PUBLIC_PATHS = ["/api/portal/ping", "/api/liff/ping", "/api/line/ping", "/api/ragic/webhook/ping", "/api/internal/ping", "/api/health/ping", "/api/announcements/active", "/mcp"];
const closers: Array<() => unknown> = [];

/** central: 中央登入是否掛上。掛上時只需要 app.locals.daosAuth，未帶中央 cookie 的請求不會打中央。 */
async function startApp(central: boolean) {
  const reportBreakGlass = vi.fn().mockResolvedValue(undefined);
  const app = express();
  if (central) app.locals.daosAuth = { reportBreakGlass };
  app.use(session({ secret: "test-only", resave: false, saveUninitialized: false }));
  app.use(express.json());
  app.post("/_old-session/:kind", (req, res) => {
    Object.assign(req.session, { adminId: 7, adminName: EMPLOYEE.name, adminLineId: "U7", adminAuthKind: req.params.kind });
    res.json({ ok: true });
  });
  const server = http.createServer(app);
  mountAdminAuthRoutes(server, app);
  app.use(gateAdminApi);
  const echo: express.RequestHandler = (req, res) => { res.json({ admin: currentAdmin(req) }); };
  for (const path of PUBLIC_PATHS) app.get(path, echo);
  app.get("/api/employees/manage/:region", echo);
  app.get("/api/leave-requests", requireAdmin, echo);
  app.get("/admin/summer-schedule-v40.html", echo);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = "";
  const request = async (path: string, body?: unknown) => {
    const res = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie()[0];
    if (set) cookie = set.split(";")[0];
    return { status: res.status, body: await res.json().catch(() => null) as any };
  };
  const lineLogin = async () => {
    const start = await request("/api/admin/line-login");
    return request("/api/admin/line-callback", { code: "fake-code", state: new URL(start.body.url).searchParams.get("state") });
  };
  return { request, lineLogin, reportBreakGlass };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DAOS_AUTH_BREAK_GLASS", "");
  vi.stubEnv("REPLIT_DEPLOYMENT", "");
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  vi.stubEnv("LINE_CHANNEL_ID", "test-channel");
  vi.stubEnv("LINE_LOGIN_CHANNEL_SECRET", "test-secret");
  mocks.enabled.mockResolvedValue(true);
  mocks.permissions.mockResolvedValue(undefined);
  mocks.getEmployee.mockResolvedValue(EMPLOYEE);
  mocks.byLine.mockResolvedValue([EMPLOYEE]);
  mocks.exchange.mockResolvedValue({ ok: true, json: async () => ({ access_token: "fake" }) });
  mocks.profile.mockResolvedValue({ ok: true, json: async () => ({ userId: "U7" }) });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  while (closers.length) await closers.pop()!();
});

describe("正式環境停用舊登入", () => {
  it("舊登入路由回 404 且不比對密碼", async () => {
    const app = await startApp(true);
    expect((await app.request("/api/admin/login", { password: "test-password" })).status).toBe(404);
    expect((await app.request("/api/admin/line-login")).status).toBe(404);
    expect((await app.request("/api/admin/line-callback", { code: "c", state: "s" })).status).toBe(404);
    expect((await app.request("/api/admin/dev-login", {})).status).toBe(404);
    expect(mocks.enabled).not.toHaveBeenCalled();
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect((await app.request("/api/admin/login-options")).body.legacyLogin).toBe(false);
  });

  it.each(["shared_password", "personal"])("舊的 %s session 不算登入", async (kind) => {
    const app = await startApp(true);
    await app.request(`/_old-session/${kind}`, {});
    for (const path of ["/api/admin/me", "/api/employees/manage/A", "/api/leave-requests"]) {
      expect(await app.request(path)).toEqual({ status: 401, body: { message: "請先登入管理後台" } });
    }
    expect((await app.request("/api/portal/ping")).body).toEqual({ admin: null });
  });

  it("中央登入沒掛上時後台回 503，公開與服務路由照常", async () => {
    const app = await startApp(false);
    await app.request("/_old-session/shared_password", {});
    for (const path of ["/api/admin/me", "/api/employees/manage/A", "/api/leave-requests", "/admin/summer-schedule-v40.html"]) {
      expect(await app.request(path)).toEqual({ status: 503, body: { message: "登入服務尚未設定" } });
    }
    expect((await app.request("/api/admin/login", { password: "test-password" })).status).toBe(404);
    for (const path of PUBLIC_PATHS) expect((await app.request(path)).status).toBe(200);
  });

  it.each([true, false])("緊急入口開著時舊登入可用（中央掛上=%s）", async (central) => {
    vi.stubEnv("DAOS_AUTH_BREAK_GLASS", "1");
    const app = await startApp(central);
    expect((await app.request("/api/admin/login-options")).body.legacyLogin).toBe(true);
    expect((await app.request("/api/admin/login", { password: "wrong" })).status).toBe(401);
    expect(app.reportBreakGlass).not.toHaveBeenCalled();
    expect((await app.request("/api/admin/login", { password: "test-password" })).status).toBe(200);
    expect((await app.request("/api/admin/me")).body.authKind).toBe("shared_password");
    expect((await app.request("/api/leave-requests")).status).toBe(200);
    expect((await app.lineLogin()).body.authKind).toBe("personal");
    expect(app.reportBreakGlass).toHaveBeenCalledTimes(central ? 2 : 0);
    expect((await app.request("/api/admin/dev-login", {})).status).toBe(403);
  });
});
