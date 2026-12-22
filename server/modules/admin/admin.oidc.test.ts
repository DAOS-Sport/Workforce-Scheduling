import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import session from "express-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditActorLabel, currentAuditActor } from "../../shared/audit/actor";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(), permissions: vi.fn(), weekly: vi.fn(),
}));
vi.mock("./admin.repository", () => ({ adminRepository: { sharedPasswordEnabled: mocks.enabled, rolePermissions: mocks.permissions, recordPersonalLogin: vi.fn() } }));
vi.mock("../employee/employee.service", () => ({ employeeService: { getEmployee: vi.fn(), getEmployeesByLineId: vi.fn() } }));
vi.mock("../../adapters/line", () => ({ exchangeLoginCode: vi.fn(), fetchLoginProfile: vi.fn() }));
vi.mock("../sync/sync.service", () => ({ syncService: { weeklySchedule: mocks.weekly, weeklyLateReport: vi.fn(), shiftReminders: vi.fn() } }));

import { installDaosAuth } from "../../bootstrap/daosAuth";
import { mountAdminAuthRoutes } from "./admin.routes";
import { mountSyncRoutes } from "../sync/sync.routes";
import { gateAdminApi, requireAdmin } from "../../shared/middleware/requireAdmin";
import { currentAdmin } from "../../shared/middleware/adminIdentity";

const COOKIE_SECRET = "0123456789abcdef0123456789abcdef";
const SUMMER = "/admin/summer-schedule-v40.html";
const STAFF = { code: "9000001", name: "測試甲" };
const closers: Array<() => unknown> = [];

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** 本機假中央：discovery、JWKS、token、撤銷清單。 */
async function startCentral() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const state = { roles: ["行政專員"], revokedSids: [] as string[], polls: 0 };
  let issuer = "";
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const server = http.createServer((req, res) => {
    const json = (body: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const path = req.url!.split("?")[0];
    if (path === "/.well-known/openid-configuration") return json({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, id_token_signing_alg_values_supported: ["ES256"] });
    if (path === "/jwks") return json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "ES256", use: "sig" }] });
    if (path === "/token") {
      const now = Math.floor(Date.now() / 1000);
      const input = `${b64({ alg: "ES256", typ: "JWT", kid: "k1" })}.${b64({ iss: issuer, aud: "scheduling", sub: STAFF.code, name: STAFF.name, roles: state.roles, venues: [], profile: { employmentStatus: "在職" }, sid: "sid-1", session_exp: now + 36_000, iat: now, exp: now + 600 })}`;
      const signature = cryptoSign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
      return json({ access_token: "fake-access-token", token_type: "Bearer", expires_in: 600, id_token: `${input}.${signature}` });
    }
    if (path === "/api/revocations") { state.polls += 1; return json({ cursor: state.polls, sessions: state.revokedSids, employees: [], full: true }); }
    if (path === "/api/events") return json({ ok: true });
    res.writeHead(404); res.end();
  });
  issuer = await listen(server);
  const stop = () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return { issuer, state, stop };
}

type App = Awaited<ReturnType<typeof startApp>>;
type Reply = { status: number; location?: string; body: any };

async function startApp(env?: (issuer: string, baseUrl: string) => Record<string, string>) {
  const central = await startCentral();
  const app = express();
  const baseUrl = await listen(http.createServer(app));
  const clock = { offset: 0 };
  app.use(session({ secret: "test-only", resave: false, saveUninitialized: false }));
  const auth = installDaosAuth(app, (env ?? ((issuer, base) => ({ DAOS_AUTH_ISSUER: issuer, DAOS_AUTH_CLIENT_SECRET: "fake-client-secret", DAOS_AUTH_COOKIE_SECRET: COOKIE_SECRET, DAOS_AUTH_BASE_URL: base })))(central.issuer, baseUrl), { now: () => Date.now() + clock.offset, revocationPollMs: 20 });
  if (auth) closers.push(() => auth.close());
  app.use(express.json());
  const server = http.createServer();
  mountAdminAuthRoutes(server, app);
  app.use(gateAdminApi);
  const echo: express.RequestHandler = (req, res) => { res.json({ actor: currentAuditActor(), label: auditActorLabel(), admin: currentAdmin(req) }); };
  app.get("/api/employees/manage/:region", echo);
  app.patch("/api/employees/:id", echo);
  app.get("/api/leave-requests", requireAdmin, echo);
  mountSyncRoutes(server, app);
  for (const path of [SUMMER, "/api/portal/ping", "/api/ragic/webhook/ping", "/api/internal/ping", "/api/health/ping", "/mcp"]) app.get(path, (_req, res) => { res.json({ reached: true }); });

  const jar = new Map<string, string>();
  // 用 node:http：fetch 會自己加 Sec-Fetch-Mode: cors，中央登入元件會因此改回 401 而不是導向。
  const request = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => new Promise<Reply>((resolve, reject) => {
    const req = http.request(baseUrl + path, { method, headers: { "content-type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...headers } }, (res) => {
      for (const raw of res.headers["set-cookie"] ?? []) {
        const [pair] = raw.split(";");
        const name = pair.slice(0, pair.indexOf("="));
        if (/Max-Age=0(;|$)/.test(raw)) jar.delete(name); else jar.set(name, pair.slice(name.length + 1));
      }
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed: unknown = text;
        try { parsed = JSON.parse(text); } catch { /* 非 JSON 回應 */ }
        resolve({ status: res.statusCode!, location: res.headers.location, body: parsed });
      });
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });

  const centralLogin = async (returnTo = "/") => {
    const start = await request(`/__auth/login?return_to=${encodeURIComponent(returnTo)}`);
    expect(start.status).toBe(302);
    const state = new URL(start.location!).searchParams.get("state");
    return request(`/__auth/callback?code=fake-code&state=${state}`);
  };
  const sharedLogin = () => request("/api/admin/login", "POST", { password: "test-password" });
  const waitForRevocationPoll = async () => {
    const before = central.state.polls;
    await vi.waitFor(() => expect(central.state.polls).toBeGreaterThan(before + 1));
  };
  return { central, baseUrl, jar, clock, request, centralLogin, sharedLogin, waitForRevocationPoll };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  mocks.enabled.mockResolvedValue(true);
  mocks.permissions.mockResolvedValue(undefined);
  mocks.weekly.mockResolvedValue({ sent: 0 });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  while (closers.length) await closers.pop()!();
});

describe("中央員工登入", () => {
  it("走完登入流程後，/api/admin/me 回員工身分並記錄員工編號", async () => {
    const app = await startApp();
    expect((await app.request("/api/admin/login-options")).body.centralLogin).toBe(true);
    const callback = await app.centralLogin("/employees?tab=1");
    expect([callback.status, callback.location]).toEqual([303, "/employees?tab=1"]);
    const me = await app.request("/api/admin/me");
    expect(me.body).toEqual({ id: -2, name: STAFF.name, authKind: "staff", employeeCode: STAFF.code, permissions: expect.arrayContaining(["employees:write"]) });
    for (const path of ["/api/employees/manage/A", "/api/leave-requests"]) {
      expect((await app.request(path)).body).toEqual({
        actor: { kind: "staff", employeeCode: STAFF.code, name: STAFF.name },
        label: `staff:${STAFF.code}|${STAFF.name}`,
        admin: { id: -2, name: `${STAFF.name}（${STAFF.code}）` },
      });
    }
    expect((await app.request("/api/admin/trigger-weekly-schedule", "POST")).status).toBe(200);
    expect(mocks.weekly).toHaveBeenCalledOnce();
    expect((await app.request(SUMMER)).status).toBe(200);
  });

  it("權限取各角色聯集，沒有寫入權限的操作回 403", async () => {
    const app = await startApp();
    app.central.state.roles = ["櫃台甲", "櫃台乙"];
    mocks.permissions.mockImplementation(async (role: string) => ({ permissions: role === "櫃台甲" ? ["employees:read"] : ["employees:read", "leave-requests:read"] }));
    await app.centralLogin();
    expect((await app.request("/api/admin/me")).body.permissions).toEqual(["employees:read", "leave-requests:read"]);
    expect((await app.request("/api/employees/manage/A")).status).toBe(200);
    expect((await app.request("/api/leave-requests")).status).toBe(200);
    expect((await app.request("/api/employees/7", "PATCH", { name: "測試乙" })).status).toBe(403);
    expect((await app.request("/api/admin/trigger-weekly-schedule", "POST")).status).toBe(403);
  });

  it("中央角色沒有任何後台讀取權限時回 403", async () => {
    const app = await startApp();
    app.central.state.roles = ["救生"];
    await app.centralLogin();
    const me = await app.request("/api/admin/me");
    expect([me.status, me.body.message]).toEqual([403, "此角色沒有後台權限"]);
    expect((await app.request("/api/employees/manage/A")).status).toBe(403);
  });

  it("未登入：薪資班表頁導向登入，API 維持 401", async () => {
    const app = await startApp();
    const page = await app.request(SUMMER, "GET", undefined, { accept: "text/html" });
    expect([page.status, page.location]).toEqual([303, `/__auth/login?return_to=${encodeURIComponent(SUMMER)}`]);
    const login = await app.request(page.location!);
    expect(login.status).toBe(302);
    expect(login.location).toContain(`${app.central.issuer}/auth?`);
    expect((await app.request("/api/admin/me")).status).toBe(401);
    const api = await app.request("/api/employees/manage/A");
    expect([api.status, api.body.message]).toEqual([401, "請先登入管理後台"]);
  });

  it("登入中央時清掉舊後台身分，cookie 消失後不會落回舊身分", async () => {
    const app = await startApp();
    expect((await app.sharedLogin()).status).toBe(200);
    await app.centralLogin();
    app.jar.delete("daos_auth");
    expect((await app.request("/api/admin/me")).status).toBe(401);
  });

  it("撤銷後下一個請求 401，同一瀏覽器的共用密碼 session 也失效", async () => {
    const app = await startApp();
    await app.centralLogin();
    expect((await app.sharedLogin()).status).toBe(200);
    expect((await app.request("/api/admin/me")).body.authKind).toBe("staff");
    app.central.state.revokedSids = ["sid-1"];
    await app.waitForRevocationPoll();
    expect((await app.request("/api/employees/manage/A")).status).toBe(401);
    expect((await app.request("/api/admin/me")).status).toBe(401);
  });

  it.each([
    ["cookie 還在", (_app: App) => {}],
    ["瀏覽器已丟掉 cookie", (app: App) => { app.jar.delete("daos_auth"); }],
  ])("超過 session_exp 後 401，舊 session 不接手（%s）", async (_name, atExpiry) => {
    const app = await startApp();
    await app.centralLogin();
    expect((await app.sharedLogin()).status).toBe(200);
    expect((await app.request("/api/admin/me")).body.authKind).toBe("staff");
    app.clock.offset = 36_001_000;
    atExpiry(app);
    expect((await app.request("/api/admin/me")).status).toBe(401);
    expect((await app.request("/api/employees/manage/A")).status).toBe(401);
  });

  it("中央登出後不會落回登入期間另外建立的共用密碼身分", async () => {
    const app = await startApp();
    await app.centralLogin();
    expect((await app.sharedLogin()).status).toBe(200);
    expect((await app.request("/__auth/logout", "POST", undefined, { origin: app.baseUrl })).status).toBe(303);
    expect((await app.request("/api/admin/me")).status).toBe(401);
  });

  it("沒有薪資班表權限時導回首頁，API 維持 403", async () => {
    const app = await startApp();
    app.central.state.roles = ["救生"];
    await app.centralLogin();
    const page = await app.request(SUMMER);
    expect([page.status, page.location]).toEqual([303, "/"]);
    mocks.permissions.mockResolvedValue({ permissions: ["leave-requests:read"] });
    const other = await app.request(SUMMER);
    expect([other.status, other.location]).toEqual([303, "/"]);
    expect((await app.request("/api/venues")).status).toBe(403);
  });

  it("中央連不上時導回登入頁，那裡能用舊登入", async () => {
    const app = await startApp((_issuer, base) => ({ DAOS_AUTH_ISSUER: "http://127.0.0.1:1", DAOS_AUTH_CLIENT_SECRET: "fake-client-secret", DAOS_AUTH_COOKIE_SECRET: COOKIE_SECRET, DAOS_AUTH_BASE_URL: base }));
    const reply = await app.request("/__auth/login");
    expect([reply.status, reply.location]).toEqual([303, "/?central=down"]);
    expect((await app.sharedLogin()).status).toBe(200);
  });

  it("有人登入過之後中央才斷線，也導回登入頁", async () => {
    const app = await startApp();
    await app.centralLogin();
    app.jar.clear();
    const start = await app.request("/__auth/login");
    await app.central.stop();
    const login = await app.request("/__auth/login");
    expect([login.status, login.location]).toEqual([303, "/?central=down"]);
    const state = new URL(start.location!).searchParams.get("state");
    const callback = await app.request(`/__auth/callback?code=fake-code&state=${state}`);
    expect([callback.status, callback.location]).toEqual([303, "/?central=down"]);
  });

  it("登入逾時回登入頁重來，中央拒絕時回無權限畫面", async () => {
    const app = await startApp();
    const expired = await app.request("/__auth/callback?code=fake-code&state=old");
    expect([expired.status, expired.location]).toEqual([303, "/"]);
    const start = await app.request("/__auth/login");
    const state = new URL(start.location!).searchParams.get("state");
    const denied = await app.request(`/__auth/callback?error=access_denied&state=${state}`);
    expect([denied.status, denied.location]).toEqual([303, "/?central=denied"]);
  });

  it("舊 session 失效時，薪資班表頁導向登入", async () => {
    const app = await startApp();
    expect((await app.sharedLogin()).status).toBe(200);
    mocks.enabled.mockResolvedValue(false);
    const page = await app.request(SUMMER);
    expect([page.status, page.location]).toEqual([303, `/__auth/login?return_to=${encodeURIComponent(SUMMER)}`]);
    expect((await app.request("/api/venues")).status).toBe(401);
  });

  it("路徑編碼錯誤維持 400", async () => {
    const app = await startApp();
    expect((await app.request("/foo%2Fbar")).status).toBe(400);
  });

  it("開放路徑與 /mcp 不受中央登入影響，壞掉的 cookie 也一樣", async () => {
    const app = await startApp();
    for (const cookie of [false, true]) {
      if (cookie) app.jar.set("daos_auth", "broken");
      for (const path of ["/api/portal/ping", "/api/ragic/webhook/ping", "/api/internal/ping", "/api/health/ping", "/mcp"]) {
        expect([path, (await app.request(path)).status]).toEqual([path, 200]);
      }
    }
  });
});

describe("中央登入停用", () => {
  it("環境變數全沒設：不出聲，舊登入照常", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = await startApp(() => ({}));
    expect((await app.request("/api/admin/login-options")).body.centralLogin).toBe(false);
    expect((await app.request("/__auth/login")).status).toBe(404);
    expect((await app.request(SUMMER)).status).toBe(401);
    app.jar.set("daos_auth", "leftover");
    expect((await app.sharedLogin()).status).toBe(200);
    expect((await app.request("/api/admin/me")).body).toMatchObject({ id: -1, authKind: "shared_password" });
    expect((await app.request("/api/employees/manage/A")).body).toMatchObject({ actor: { kind: "shared_password" }, admin: { id: -1, name: "共用管理員" } });
    expect(error).not.toHaveBeenCalled();
  });

  it("只設一部分：停用並指出缺少的變數名稱，不印值", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = await startApp((issuer) => ({ DAOS_AUTH_ISSUER: issuer, DAOS_AUTH_COOKIE_SECRET: COOKIE_SECRET }));
    expect((await app.request("/api/admin/login-options")).body.centralLogin).toBe(false);
    const output = error.mock.calls.flat().join(" ");
    expect(output).toContain("DAOS_AUTH_CLIENT_SECRET");
    expect(output).toContain("DAOS_AUTH_BASE_URL");
    expect(output).not.toContain(COOKIE_SECRET);
    expect(output).not.toContain(app.central.issuer);
  });

  it("建立時丟例外：停用但不讓開機失敗", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = await startApp((issuer, base) => ({ DAOS_AUTH_ISSUER: issuer, DAOS_AUTH_CLIENT_SECRET: "fake-client-secret", DAOS_AUTH_COOKIE_SECRET: "too-short", DAOS_AUTH_BASE_URL: base }));
    expect((await app.request("/api/admin/login-options")).body.centralLogin).toBe(false);
    expect((await app.sharedLogin()).status).toBe(200);
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls.flat().join(" ")).not.toContain("too-short");
  });
});
