import { MutationCache, QueryCache, QueryClient, QueryFunction } from "@tanstack/react-query";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export function withErrorCode(message: string, error: unknown): string {
  if (!(error instanceof Error)) return message;
  const response = error.message.match(/^5\d{2}:\s*([\s\S]*)$/);
  if (!response) return message;
  try {
    const body = JSON.parse(response[1]);
    if (typeof body?.requestId === "string" && body.requestId) {
      return `${message}（錯誤代碼：${body.requestId}）`;
    }
  } catch {}
  return message;
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const res = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(queryKey.join("/") as string, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

// 很多頁面會自訂錯誤訊息，從 error 看不出是不是 401，所以只通知有請求失敗
export const REQUEST_FAILED_EVENT = "api-request-failed";
const reportFailure = () => { window.dispatchEvent(new Event(REQUEST_FAILED_EVENT)); };

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: reportFailure }),
  mutationCache: new MutationCache({ onError: reportFailure }),
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
