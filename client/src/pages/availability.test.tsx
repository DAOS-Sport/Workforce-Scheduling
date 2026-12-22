// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { addMonths, format } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "@/lib/queryClient";
import { RegionProvider } from "@/lib/region-context";
import AvailabilityPage from "./availability";

const HOLIDAYS = "/api/system-config/monthly_holidays";
const WINDOW = "/api/system-config/availability_window";
const month = format(addMonths(new Date(), 1), "yyyy-MM");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => { queryClient.clear(); vi.unstubAllGlobals(); });

function setup(stored: Record<string, unknown>, loggedIn = true) {
  const server = { loggedIn };
  const posts: { url: string; body: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!server.loggedIn) return json({ message: "請先登入管理後台" }, 401);
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return json({});
    }
    if (url === HOLIDAYS || url === WINDOW) return json(stored[url] ?? { key: url, value: null });
    return json([]);
  }));
  render(<QueryClientProvider client={queryClient}><RegionProvider><AvailabilityPage /></RegionProvider></QueryClientProvider>);
  return { server, posts };
}

const button = (id: string) => screen.getByTestId(id) as HTMLButtonElement;

describe("availability settings", () => {
  it("cannot save settings it failed to load, and keeps other months after reloading", async () => {
    const { server, posts } = setup({
      [HOLIDAYS]: { key: "monthly_holidays", value: JSON.stringify({ "2020-05": ["2020-05-01"] }), updatedAt: "2026-12-01T00:00:00.000Z" },
    }, false);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(button("button-save-holidays").disabled).toBe(true);
    expect(button("button-save-window").disabled).toBe(true);

    server.loggedIn = true;
    await queryClient.refetchQueries({ predicate: (query) => query.state.status === "error" });
    await waitFor(() => expect(button("button-save-holidays").disabled).toBe(false));
    fireEvent.click(screen.getByTestId(`button-holiday-${month}-01`));
    fireEvent.click(button("button-save-holidays"));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(JSON.parse(posts[0].body.value)).toEqual({ "2020-05": ["2020-05-01"], [month]: [`${month}-01`] });
    expect(posts[0].body.expectedUpdatedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("can save when nothing has been stored yet", async () => {
    setup({});
    await waitFor(() => expect(button("button-save-holidays").disabled).toBe(false));
    expect(button("button-save-window").disabled).toBe(false);
  });
});
