import type { Request, Response, NextFunction } from "express";
import { OPEN_API_PATHS, OPEN_API_PREFIXES } from "../../config/openApiPrefixes";
import { canonicalAdminPath, hasPermission } from "@shared/admin-permissions";
import { allowsAdminRequest } from "../../modules/admin/admin.policy";
import { withAuditActor, type AuditActor } from "../audit/actor";
import { legacyLoginEnabled } from "../../config/legacyLogin";
import { httpError } from "../errors";
import type { AdminIdentity } from "../../modules/admin/admin.service";

/**
 * Single source of truth for the admin-cookie guard used across every
 * /api/* route except those listed in OPEN_API_PREFIXES.
 *
 * Used in two ways:
 *   1) As app-level middleware (gateAdminApi) that protects everything
 *      under /api/* except the open prefixes.
 *   2) As a per-route guard (requireAdmin) for callers that want to be
 *      defensive even when the global gate already covered them.
 */

/**
 * 中央登入優先，否則舊 session（僅舊登入可用時）；兩者都沒有回 null。
 * 舊登入不可用而中央登入又沒掛上時丟 503，不能變成不上鎖。
 */
export async function resolveIdentity(req: Request): Promise<AdminIdentity | null> {
  const legacy = legacyLoginEnabled();
  if (!legacy && !req.app?.locals.daosAuth) throw httpError(503, "登入服務尚未設定");
  if (!req.staff && !(legacy && req.session?.adminId)) return null;
  const { adminService } = await import("../../modules/admin/admin.service");
  return req.staff ? adminService.resolveStaffIdentity(req.staff) : adminService.resolveSession(req.session);
}

function auditActorOf(identity: AdminIdentity): AuditActor {
  if (identity.authKind === "staff") return { kind: "staff", employeeCode: identity.employeeCode, name: identity.name };
  if (identity.authKind === "personal") return { kind: "personal", employeeId: identity.id, name: identity.name };
  return { kind: "shared_password" };
}

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const identity = await resolveIdentity(req);
    if (!identity) return res.status(401).json({ message: "請先登入管理後台" });
    return withAuditActor(auditActorOf(identity), next);
  } catch (err: any) { return res.status(err.status || 503).json({ message: err.status ? err.message : "無法確認管理員身分" }); }
}

/**
 * Express middleware: gate every /api/* path that is NOT in
 * OPEN_API_PREFIXES behind the admin cookie.
 */
export async function gateAdminApi(req: Request, res: Response, next: NextFunction) {
  // Express 的路由比對不分大小寫，閘門也必須不分，否則 /API/... 會繞過登入（安全問題 S2）。
  let path: string;
  try { path = canonicalAdminPath(req.path); }
  catch { return res.status(400).json({ message: "路徑編碼錯誤" }); }
  const summerAsset = path === "/admin/summer-schedule-v40.html";
  if (!path.startsWith("/api/") && !summerAsset) return next();
  if (OPEN_API_PREFIXES.some((p) => path.startsWith(p))) return next();
  if (OPEN_API_PATHS.some((p) => path === p)) return next();
  // 薪資班表頁是瀏覽器直接開的，啟用中央登入時沒登入就導去登入，不回 JSON。
  const loginFirst = summerAsset && Boolean(req.app?.locals.daosAuth);
  const goToLogin = () => res.redirect(303, `/__auth/login?return_to=${encodeURIComponent(req.originalUrl)}`);
  try {
    const identity = await resolveIdentity(req);
    if (!identity) {
      if (loginFirst) return goToLogin();
      return res.status(401).json({ message: "請先登入管理後台" });
    }
    let policyBody = req.body;
    const employeePatch = /^\/api\/employees\/([0-9]+)$/.exec(path);
    const identityFields = ["role", "isAdmin", "lineId", "status"] as const;
    if (req.method === "PATCH" && employeePatch && policyBody && typeof policyBody === "object"
      && identityFields.some((key) => Object.prototype.hasOwnProperty.call(policyBody, key))
      && !hasPermission(identity.permissions, "permissions", "write")) {
      const { employeeService } = await import("../../modules/employee/employee.service");
      const current = await employeeService.getEmployee(Number(employeePatch[1]));
      if (!current) return res.status(404).json({ message: "找不到員工，無法確認身分欄位" });
      policyBody = { ...policyBody };
      for (const key of identityFields) if (Object.prototype.hasOwnProperty.call(policyBody, key) && policyBody[key] === current[key]) delete policyBody[key];
    }
    if (!allowsAdminRequest(identity.permissions, path, req.method, policyBody)) {
      if (summerAsset && req.staff) return res.redirect(303, "/");
      return res.status(403).json({ message: "沒有此頁面或操作的權限" });
    }
    return withAuditActor(auditActorOf(identity), next);
  } catch (err: any) {
    // 首頁會顯示「沒有此系統權限」並能換帳號；這一頁自己沒有出口。
    if (summerAsset && req.staff && err.status === 403) return res.redirect(303, "/");
    if (loginFirst && err.status === 401) return goToLogin();
    return res.status(err.status || 503).json({ message: err.status ? err.message : "無法確認管理員權限" });
  }
}
