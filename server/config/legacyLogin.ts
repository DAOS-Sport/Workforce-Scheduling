/**
 * 舊登入（共用密碼、個人 LINE、開發快速登入）現在能不能用。正式環境只有緊急入口開著才可以，
 * 中央停機時設 DAOS_AUTH_BREAK_GLASS=1。每次呼叫才讀環境變數。
 */
export function legacyLoginEnabled(): boolean {
  return process.env.DAOS_AUTH_BREAK_GLASS === "1" || process.env.NODE_ENV !== "production";
}
