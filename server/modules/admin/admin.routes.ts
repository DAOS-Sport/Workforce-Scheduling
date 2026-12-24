import type { Express, Request, RequestHandler } from "express";
import type { Server } from "http";
import { randomBytes } from "node:crypto";
import { adminService, type SessionAdminIdentity } from "./admin.service";
import { withAuditActor } from "../../shared/audit/actor";
import { legacyLoginEnabled } from "../../config/legacyLogin";
import { resolveIdentity } from "../../shared/middleware/requireAdmin";

/** 舊登入不可用時，這些路由當作不存在，也不比對任何帳密。 */
const legacyOnly: RequestHandler = (_req, res, next) => {
  if (legacyLoginEnabled()) return next();
  res.status(404).json({ message: "找不到此功能" });
};

/** 正式環境用到舊登入就是走了緊急入口，通知中央。 */
async function reportIfBreakGlass(req: Request, note: string) {
  if (process.env.NODE_ENV === "production") await req.app.locals.daosAuth?.reportBreakGlass(note);
}

async function saveSession(req: Request) {
  await new Promise<void>((resolve, reject) => req.session.save((err) => err ? reject(err) : resolve()));
}
async function establishSession(req: Request, identity: SessionAdminIdentity, lineId = "") {
  await new Promise<void>((resolve, reject) => req.session.regenerate((err) => err ? reject(err) : resolve()));
  req.session.adminId = identity.id;
  req.session.adminName = identity.name;
  req.session.adminLineId = lineId;
  req.session.adminAuthKind = identity.authKind;
  await saveSession(req);
}

export function mountAdminAuthRoutes(_httpServer: Server, app: Express): void {
  app.get("/api/admin/login-options", async (req, res) => {
    try { res.json({ ...await adminService.loginOptions(), centralLogin: !!req.app.locals.daosAuth, legacyLogin: legacyLoginEnabled() }); }
    catch { res.status(503).json({ message: "無法讀取登入設定" }); }
  });
  app.post("/api/admin/login", legacyOnly, async (req, res) => {
    try {
      const identity = await adminService.authenticate(req.body?.password);
      await establishSession(req, identity);
      await reportIfBreakGlass(req, "後台使用共用密碼登入");
      res.json(identity);
    } catch (err: any) { res.status(err.status || 500).json({ message: err.message }); }
  });
  app.get("/api/admin/line-login", legacyOnly, async (req, res) => {
    try {
      const state = randomBytes(32).toString("hex");
      const redirectUri = `${req.protocol}://${req.get("host")}/admin/line-callback`;
      const url = adminService.lineAuthorizationUrl(state, redirectUri);
      req.session.adminOAuthState = state;
      req.session.adminOAuthRedirectUri = redirectUri;
      await saveSession(req);
      res.json({ url });
    } catch (err: any) { res.status(err.status || 500).json({ message: err.status ? err.message : "無法建立 LINE 登入" }); }
  });
  app.post("/api/admin/line-callback", legacyOnly, async (req, res) => {
    try {
      const { code, state } = req.body ?? {};
      const expectedState = req.session.adminOAuthState;
      const redirectUri = req.session.adminOAuthRedirectUri;
      delete req.session.adminOAuthState;
      delete req.session.adminOAuthRedirectUri;
      await saveSession(req);
      if (!expectedState || state !== expectedState || !redirectUri) return res.status(400).json({ message: "LINE 登入狀態已失效，請重新登入" });
      const identity = await adminService.authenticateLine(code, redirectUri);
      await establishSession(req, identity, identity.lineId);
      try {
        await withAuditActor({ kind: "personal", employeeId: identity.id, name: identity.name }, () => adminService.recordPersonalLogin({ id: identity.id, name: identity.name, role: identity.role }));
      } catch (err) {
        await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
        throw err;
      }
      await reportIfBreakGlass(req, "後台使用個人 LINE 登入");
      res.json({ id: identity.id, name: identity.name, role: identity.role, authKind: identity.authKind, permissions: identity.permissions });
    } catch (err: any) { res.status(err.status || 500).json({ message: err.message }); }
  });
  app.get("/api/admin/me", async (req, res) => {
    try {
      const identity = await resolveIdentity(req);
      if (!identity) return res.status(401).json({ message: "請先登入管理後台" });
      res.json(identity);
    }
    catch (err: any) { res.status(err.status || 500).json({ message: err.message }); }
  });
  app.post("/api/admin/logout", (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });
  app.post("/api/admin/dev-login", legacyOnly, async (req, res) => {
    // 快速登入不驗任何東西，緊急入口開著也不能在正式環境用
    if (process.env.NODE_ENV === "production" || adminService.isProductionDeployment()) return res.status(403).json({ message: "此功能僅限開發環境使用" });
    try {
      const identity = await adminService.resolveAdminIdentity();
      await establishSession(req, identity);
      res.json(identity);
    } catch (err: any) { res.status(err.status || 500).json({ message: err.message }); }
  });
}
