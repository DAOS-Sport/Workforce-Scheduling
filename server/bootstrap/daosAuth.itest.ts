import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { buildApp } from "./app";

afterEach(() => { vi.unstubAllEnvs(); });

it.each([true, false])("正式接線：環境變數設定=%s 時決定要不要掛中央登入", async (enabled) => {
  const values = { DAOS_AUTH_ISSUER: "http://127.0.0.1:1", DAOS_AUTH_CLIENT_SECRET: "fake-client-secret", DAOS_AUTH_COOKIE_SECRET: "0123456789abcdef0123456789abcdef", DAOS_AUTH_BASE_URL: "http://127.0.0.1" };
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, enabled ? value : "");
  const { app, httpServer } = await buildApp();
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  try {
    const status = await fetch(`${base}/__auth/status`);
    if (enabled) expect(await status.json()).toEqual({ loggedIn: false });
    else expect(status.status).toBe(404);
    expect((await (await fetch(`${base}/api/admin/login-options`)).json()).centralLogin).toBe(enabled);
    // 壞 cookie 會走到清舊身分那段，session 沒先掛好就會變 500。
    expect((await fetch(`${base}/api/admin/me`, { headers: { cookie: "daos_auth=broken" } })).status).toBe(401);
  } finally {
    app.locals.daosAuth?.close();
    httpServer.closeAllConnections();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
});
