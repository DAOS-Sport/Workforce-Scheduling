import type { Request } from "express";
import { legacyLoginEnabled } from "../../config/legacyLogin";

/** 中央登入者在後台的固定 id。-1 是共用密碼、真員工 id 為正，三者不會混。 */
export const STAFF_ADMIN_ID = -2;

/** 目前後台操作者，寫入審核人等欄位用；沒有身分回 null。 */
export function currentAdmin(req: Request): { id: number; name: string } | null {
  if (req.staff) return { id: STAFF_ADMIN_ID, name: `${req.staff.name}（${req.staff.employeeCode}）` };
  if (legacyLoginEnabled() && req.session?.adminId) return { id: req.session.adminId, name: req.session.adminName ?? "" };
  return null;
}
