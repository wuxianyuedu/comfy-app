/** 前端集成测试的「传输层」基建：组件走**真实** tRPC React 客户端（`httpBatchStreamLink` → `/api/trpc`），
 * MSW 在网络层拦下并转给可控测试 router（`initTRPC` 现造）。避免 `vi.mock("~/trpc/vanilla")` 那种永不
 * resolve 的桩，loading→data→error、缓存失效/乐观更新走完整 QueryClient + tRPC client 管线流转、可断言；
 * 转发用 `fetchRequestHandler`，保证 batch-stream JSONL 线格式与服务端一致。@module tests/helpers/trpc-msw */
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw/http";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import type { AnyRouter } from "@trpc/server";

const ENDPOINT = "/api/trpc";

/** 把 fetchRequestHandler 的 Response 转成 MSW 的 HttpResponse（保留流式 body）。 */
async function forward(req: Request, router: AnyRouter): Promise<Response> {
  const upstream = await fetchRequestHandler({
    endpoint: ENDPOINT,
    req,
    router,
    createContext: () => ({}),
  });
  const body = await upstream.arrayBuffer();
  return new HttpResponse(body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "application/json",
      vary: upstream.headers.get("vary") ?? "",
    },
  });
}

/**
 * 把已拿到的 `Request` 转发给指定 router。用途：测试中途 `server.use()` 换一条可控 router
 * （如让某个 procedure 卡到我们显式放行），不必重建 MSW server。
 * @param req 原始请求；@param router 承接它的 tRPC router
 */
/**
 * @deprecated 新用例从 `tests/harness` 取同名导出；本文件是它的实现层，引用只减不增。
 */
export async function forwardForTest(req: Request, router: AnyRouter): Promise<Response> {
  return forward(req, router);
}

/**
 * 建立一个把 `/api/trpc/*` 请求转发给 `router` 的 MSW server。每个测试文件的用法：
 * `setupTrpcServer(mockRouter)`；`beforeAll(() => server.listen({ onUnhandledFrame: "error" }))`；
 * `afterEach(() => server.resetHandlers())`；`afterAll(() => server.close())`。
 */
/**
 * @deprecated 新用例从 `tests/harness` 取 `setupTrpcServer`（或更省事的
 * `createFeatureServer(router)`，起停 / 重置收成一个句柄）；引用只减不增。
 */
export function setupTrpcServer(router: AnyRouter) {
  return setupServer(
    // msw 的 path 不带 host 前缀时对「绝对 URL 请求」不匹配（`*` 通配段也不生效），而测试 client 的
    // httpBatchStreamLink 打的是 `testTrpcEndpoint()` 拼出的完整 URL。`*/api/trpc/*` 与 host 无关，
    // 换端口/主机名都不用改 —— 这条性质是承重的：happy-dom 的 `window.fetch` 做同源判定，客户端只能
    // 拨自己的 origin，而 handler 必须照样接得住（见 `test-trpc.ts` 的 `testTrpcEndpoint`）。
    http.all(`*${ENDPOINT}/*`, async ({ request }) => forward(request, router)),
  );
}
