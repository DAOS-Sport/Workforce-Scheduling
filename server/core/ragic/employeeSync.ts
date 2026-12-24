/**
 * Decides, from one Ragic snapshot and the employees we already have, what a sync should write.
 * Pure: no database, no network. The service reads the inputs and applies the plan in one transaction.
 *
 * Status ownership: Ragic decides an employee's status only when what Ragic implies has changed since the last sync
 * (`observed`); in between, an administrator's edit stands. With no earlier observation Ragic decides, as it always did.
 */
import type { Employee, InsertEmployee } from "@shared/schema";
import { SYNC_ROLES, employeeCodeOf, firstValue, jobTitleOf, mapDepartmentToRegionCode, mapRole, mapStatus, parseRagicRecord, tidyToken, type RagicEmployee } from "./employeeParse";

export type ImpliedStatus = "active" | "inactive";

/** An employee write: the fields Ragic owns, plus `status` only when Ragic has changed its mind. */
export type SyncOp =
  | { kind: "create"; data: InsertEmployee }
  | { kind: "update"; id: number; employeeCode: string; data: Partial<InsertEmployee>; reason: "ragic" | "missing" };

/** Someone Ragic does not list as having left, who still cannot clock in, and every Ragic field that keeps them out. */
export interface NotImported {
  employeeCode: string;
  name: string;
  reasons: string[];
}

export interface EmployeeSyncPlan {
  ops: SyncOp[];
  /** Employee codes whose implied status differs from the stored observation, with the value to store. */
  observed: Array<{ employeeCode: string; status: ImpliedStatus }>;
  created: number;
  updated: number;
  skipped: number;
  deactivated: number;
  errors: string[];
  skipReasons: Record<string, number>;
  notImported: NotImported[];
  totalFetched: number;
  /** How many distinct employee codes the snapshot lists, blank-name records included. */
  listedCodeCount: number;
}

export interface EmployeeSyncInput {
  records: Record<string, unknown>;
  h02Records?: Record<string, unknown>;
  locals: Employee[];
  regionIdByCode: Map<string, number>;
  observed: Map<string, ImpliedStatus>;
  isValidLineId: (id: string) => boolean;
}

export class SnapshotRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotRejected";
  }
}

/**
 * Throws SnapshotRejected when the snapshot lists no employee code at all. A short list is not rejected: whoever it
 * leaves out is deactivated, however many that is (an administrator's decision, 2026-11-04).
 */
export function assertSnapshotComplete(plan: EmployeeSyncPlan): void {
  if (plan.totalFetched === 0 || plan.listedCodeCount === 0) throw new SnapshotRejected("Ragic 回傳 0 筆有員工編號的記錄，視為不完整的快照，本輪不寫入");
}

const impliedStatus = (parsed: RagicEmployee): ImpliedStatus =>
  SYNC_ROLES.includes(parsed.role) && parsed.status === "active" ? "active" : "inactive";

/** What HR has to change in Ragic before this person can be on the roster; empty when nothing is missing. */
function missingInRagic(parsed: RagicEmployee, regionId: number | null | undefined): string[] {
  const reasons: string[] = [];
  if (parsed.status !== "active") reasons.push(`在職狀態是「${parsed.rawStatus || "空白"}」，要改成「在職」`);
  if (!SYNC_ROLES.includes(parsed.role)) reasons.push(`應徵職務「${parsed.rawRole || "空白"}」不是打卡職務（${SYNC_ROLES.join("、")}）`);
  if (!regionId) reasons.push(`部門「${parsed.department || "空白"}」系統還不認得，新場館要請資訊人員加入`);
  if (!parsed.employmentType) reasons.push(`聘雇類別「${parsed.rawEmploymentType || "空白"}」不是正職或兼職`);
  return reasons;
}

/** Ragic owns the status when it implies something other than it did last time, or has not been seen before. */
const ragicDecides = (observed: ImpliedStatus | undefined, implied: ImpliedStatus): boolean => observed === undefined || observed !== implied;

export function planEmployeeSync(input: EmployeeSyncInput): EmployeeSyncPlan {
  const { locals, regionIdByCode, observed, isValidLineId } = input;
  const plan: EmployeeSyncPlan = {
    ops: [],
    observed: [],
    created: 0,
    updated: 0,
    skipped: 0,
    deactivated: 0,
    errors: [],
    skipReasons: {},
    notImported: [],
    totalFetched: Object.keys(input.records).length,
    listedCodeCount: 0,
  };
  const addSkip = (reason: string, n = 1) => {
    plan.skipped += n;
    plan.skipReasons[reason] = (plan.skipReasons[reason] ?? 0) + n;
  };
  const byCode = new Map(locals.map((e) => [e.employeeCode, e]));
  const countedUpdates = new Set<string>();

  // A code Ragic lists protects its employee from the "missing" rule even when the record has no name.
  const listedCodes = new Set<string>();
  // Several records can share a code; the record with the highest Ragic id (the last one read) decides.
  const latestByCode = new Map<string, RagicEmployee>();
  for (const record of Object.values(input.records)) {
    const code = employeeCodeOf(record as Record<string, any>);
    if (code) listedCodes.add(code);
    const parsed = parseRagicRecord(record as Record<string, any>);
    if (!parsed) {
      addSkip("姓名或員工編號空白");
      const r = record as Record<string, any>;
      const name = firstValue(r["姓名"]);
      if ((name || code) && mapStatus(tidyToken(firstValue(r["在職狀態"]))) !== "inactive") {
        plan.notImported.push({ employeeCode: code, name, reasons: [...(name ? [] : ["姓名空白"]), ...(code ? [] : ["員工編號空白"])] });
      }
      continue;
    }
    const older = latestByCode.get(parsed.employeeCode);
    if (older) {
      addSkip("同員工編號有較新的紀錄");
      if (older.status === "active" && parsed.status === "active" && older.name !== parsed.name) {
        plan.notImported.push({ employeeCode: older.employeeCode, name: older.name, reasons: [`員工編號和「${parsed.name}」重複`] });
      }
    }
    latestByCode.set(parsed.employeeCode, parsed);
  }

  plan.listedCodeCount = listedCodes.size;

  const observe = (employeeCode: string, status: ImpliedStatus) => {
    if (observed.get(employeeCode) !== status) plan.observed.push({ employeeCode, status });
  };

  for (const parsed of latestByCode.values()) {
    const existing = byCode.get(parsed.employeeCode);
    const implied = impliedStatus(parsed);
    const decides = ragicDecides(observed.get(parsed.employeeCode), implied);
    const regionCode = mapDepartmentToRegionCode(parsed.department);
    const regionId = regionCode ? regionIdByCode.get(regionCode) : null;

    // `status` is null for a blank or unknown value; people Ragic marks as gone are not HR's problem to fix.
    if (parsed.status !== "inactive") {
      const reasons = existing
        ? implied === "active" ? (existing.status === "active" || decides ? [] : ["班表裡已被手動停用，要在員工管理把狀態改回在職"]) : existing.status === "active" && !decides ? [] : missingInRagic(parsed, regionId)
        : missingInRagic(parsed, regionId);
      if (!existing?.lineId && !/^\d{4,10}$/.test(parsed.employeeCode)) reasons.push("員工編號要是 4 到 10 位數字，才能綁定 LINE");
      if (reasons.length > 0) plan.notImported.push({ employeeCode: parsed.employeeCode, name: parsed.name, reasons });
    }

    if (implied === "inactive") {
      if (existing) {
        observe(parsed.employeeCode, "inactive");
        if (existing.status !== "inactive" && decides) {
          plan.ops.push({ kind: "update", id: existing.id, employeeCode: parsed.employeeCode, data: { status: "inactive" }, reason: "ragic" });
          plan.updated++;
          countedUpdates.add(parsed.employeeCode);
          plan.deactivated++;
        }
      } else {
        addSkip(!SYNC_ROLES.includes(parsed.role) ? `職務不在同步範圍(${parsed.rawRole || "空白"})` : `非在職狀態(${parsed.rawStatus || "空白"})`);
      }
      continue;
    }

    if (existing) {
      // Ragic fills a field only when it has a value; a blank never clears what is stored (a bound LINE id above all).
      const data: Partial<InsertEmployee> = {};
      if (parsed.name && parsed.name !== existing.name) data.name = parsed.name;
      if (parsed.phone && parsed.phone !== existing.phone) data.phone = parsed.phone;
      if (parsed.email && parsed.email !== existing.email) data.email = parsed.email;
      if (parsed.department && parsed.department !== existing.department) data.department = parsed.department;
      if (parsed.lineId) {
        const incomingValid = isValidLineId(parsed.lineId);
        const existingValid = !!existing.lineId && isValidLineId(existing.lineId);
        if ((incomingValid || !existingValid) && parsed.lineId !== existing.lineId) data.lineId = parsed.lineId;
      }
      if (parsed.employmentType && parsed.employmentType !== existing.employmentType) data.employmentType = parsed.employmentType;
      if (parsed.role && parsed.role !== existing.role) data.role = parsed.role;
      if (regionId && regionId !== existing.regionId) data.regionId = regionId;
      if (existing.status !== "active" && decides) data.status = "active";

      observe(parsed.employeeCode, "active");
      if (Object.keys(data).length > 0) plan.ops.push({ kind: "update", id: existing.id, employeeCode: parsed.employeeCode, data, reason: "ragic" });
      plan.updated++;
      countedUpdates.add(parsed.employeeCode);
    } else {
      if (!regionId) {
        plan.errors.push(`${parsed.name}(${parsed.employeeCode}): 部門「${parsed.department}」無對應區域，跳過新增`);
        addSkip("部門無對應區域");
        continue;
      }
      if (!parsed.employmentType) {
        plan.errors.push(`${parsed.name}(${parsed.employeeCode}): 聘雇類別「${parsed.rawEmploymentType}」不是正職/兼職，跳過新增`);
        addSkip(`聘雇類別未知(${parsed.rawEmploymentType || "空白"})`);
        continue;
      }
      plan.ops.push({
        kind: "create",
        data: {
          name: parsed.name,
          employeeCode: parsed.employeeCode,
          phone: parsed.phone || null,
          email: parsed.email || null,
          lineId: parsed.lineId || null,
          regionId,
          status: "active",
          role: parsed.role,
          employmentType: parsed.employmentType,
          department: parsed.department || null,
        },
      });
      observe(parsed.employeeCode, "active");
      plan.created++;
    }
  }

  // Local active employees of a synced role that Ragic no longer lists. Only a complete snapshot may do this.
  for (const local of locals) {
    if (local.status !== "active" || !SYNC_ROLES.includes(local.role) || listedCodes.has(local.employeeCode)) continue;
    if (!ragicDecides(observed.get(local.employeeCode), "inactive")) continue;
    plan.ops.push({ kind: "update", id: local.id, employeeCode: local.employeeCode, data: { status: "inactive" }, reason: "missing" });
    observe(local.employeeCode, "inactive");
    plan.deactivated++;
  }

  // H02 supplements roles only; H01 still owns the roster, status observations and all other fields.
  const h01Titles = new Map(Object.values(input.records).map((record) => {
    const r = record as Record<string, any>;
    return [employeeCodeOf(r), jobTitleOf(r)];
  }));
  const h02Titles = new Map(Object.values(input.h02Records ?? {}).map((record) => {
    const r = record as Record<string, any>;
    return [employeeCodeOf(r), jobTitleOf(r)];
  }));
  for (const [code, h02Title] of h02Titles) {
    const existing = byCode.get(code);
    const h01Title = latestByCode.get(code)?.rawRole ?? h01Titles.get(code);
    const title = h01Title || h02Title;
    if (!existing || !title) continue;
    const role = mapRole(title);
    if (role === "無職" || role === existing.role) continue;
    const op = plan.ops.find((op) => op.kind === "update" && op.id === existing.id);
    if (op?.kind === "update") op.data.role = role;
    else plan.ops.push({ kind: "update", id: existing.id, employeeCode: code, data: { role }, reason: "ragic" });
    if (!countedUpdates.has(code)) {
      plan.updated++;
      countedUpdates.add(code);
    }
  }

  return plan;
}
