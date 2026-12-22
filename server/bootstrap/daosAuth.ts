/**
 * 員工中央登入的接線。四個必填環境變數沒設時完全不掛任何 middleware。
 */
import type { Express, Request, RequestHandler } from "express";
import {
  createDaosAuth,
  parseCookies,
  STAFF_COOKIE_NAME,
  type DaosAuth,
  type DaosAuthOptions,
} from "../../vendor/daos-auth-client/daos-auth-client.mjs";
import { isCentralAuthUp } from "../adapters/centralAuth";

const REQUIRED = ["DAOS_AUTH_ISSUER", "DAOS_AUTH_CLIENT_SECRET", "DAOS_AUTH_COOKIE_SECRET", "DAOS_AUTH_BASE_URL"] as const;

/**
 * 舊後台 session 活 30 天；中央登入過期或撤銷後不能落回舊身分，所以要清掉。
 * 只刪身分欄位，不銷毀整個 session。
 */
async function clearLegacyAdmin(req: Request): Promise<void> {
  let changed = false;
  for (const key of ["adminId", "adminName", "adminLineId", "adminAuthKind"] as const) {
    if (req.session[key] === undefined) continue;
    delete req.session[key];
    changed = true;
  }
  if (changed) await new Promise<void>((resolve, reject) => req.session.save((err) => err ? reject(err) : resolve()));
}

/**
 * 帶著中央 cookie 的請求一律清舊身分，登入有效時也清：
 * 瀏覽器到期會自己丟掉 cookie，等到那時才清就來不及了。
 */
const dropLegacyUnderCentralCookie: RequestHandler = (req, _res, next) => {
  if (parseCookies(req.headers.cookie)[STAFF_COOKIE_NAME] === undefined) return next();
  clearLegacyAdmin(req).then(() => next(), next);
};

/**
 * 元件會快取中央的設定，中央之後斷線它不會發現，會把人送到打不開的網址。
 * 所以導去登入前先確認中央有回應。
 */
function checkCentralBeforeLogin(issuer: string): RequestHandler {
  return (_req, res, next) => {
    void isCentralAuthUp(issuer).then((up) => up ? next() : res.redirect(303, "/?central=down"));
  };
}

/** 元件的登入失敗頁沒有任何按鈕；改回後台登入頁，那裡能重試、換帳號或用舊登入。 */
const CALLBACK_FAILURE_PAGES: Record<number, string> = { 400: "/", 403: "/?central=denied", 503: "/?central=down" };
const returnToLoginOnFailure: RequestHandler = (_req, res, next) => {
  const send = res.send;
  res.send = function (body) {
    res.send = send;
    const page = CALLBACK_FAILURE_PAGES[res.statusCode];
    if (!page) return res.send(body);
    res.redirect(303, page);
    return res;
  };
  next();
};

/** 要掛在 session middleware 之後。 */
export function installDaosAuth(
  app: Express,
  env: Record<string, string | undefined> = process.env,
  overrides: Pick<DaosAuthOptions, "now" | "revocationPollMs"> = {},
): DaosAuth | undefined {
  const missing = REQUIRED.filter((key) => !env[key]);
  if (missing.length === REQUIRED.length) return;
  if (missing.length) {
    console.error(`[daosAuth] 中央登入停用，缺少環境變數：${missing.join(", ")}`);
    return;
  }
  let auth: DaosAuth;
  try {
    auth = createDaosAuth({
      issuer: env.DAOS_AUTH_ISSUER!,
      clientId: env.DAOS_AUTH_CLIENT_ID || "scheduling",
      clientSecret: env.DAOS_AUTH_CLIENT_SECRET!,
      cookieSecret: env.DAOS_AUTH_COOKIE_SECRET!,
      baseUrl: env.DAOS_AUTH_BASE_URL!,
      directReturn: false,
      afterLogin: (_identity, req) => clearLegacyAdmin(req),
      ...overrides,
    });
  } catch (err) {
    console.error("[daosAuth] 中央登入建立失敗，已停用：", err instanceof Error ? err.message : "未知錯誤");
    return;
  }
  app.get("/__auth/login", checkCentralBeforeLogin(env.DAOS_AUTH_ISSUER!));
  app.get("/__auth/callback", returnToLoginOnFailure);
  // 要在 router 之前：登出由 router 直接回應，排後面就清不到。
  app.use(dropLegacyUnderCentralCookie);
  app.use(auth.router);
  app.use(auth.identify);
  app.locals.daosAuth = auth;
  return auth;
}
