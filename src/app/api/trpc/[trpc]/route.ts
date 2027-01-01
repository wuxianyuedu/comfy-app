import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import type { NextRequest } from "next/server";

import { env } from "~/env";
import { appRouter } from "~/server/api/root";
import { createTRPCContext } from "~/server/api/trpc";
import { logger } from "~/server/lib/logger";
import { rejectCrossOriginWrite, rejectDisallowedHost } from "~/server/lib/same-origin";

/**
 * 它包住 `createTRPCContext` 辅助，在处理 HTTP 请求时
 * 为 tRPC API 提供所需上下文（例如从客户端组件发请求时）。
 */
const createContext = async (req: NextRequest) => {
  return createTRPCContext({
    headers: req.headers,
  });
};

const handler = (req: NextRequest) => {
  /* 入口 Host 闸**不分方法**：tRPC 的 GET/HEAD 查询同样能读数据（项目、任务、产物路径），
   * 不因方法是只读的就跳过 —— DNS 重绑定页面正是拿查询读走数据的那一侧。 */
  const hostGate = rejectDisallowedHost(req);
  if (hostGate !== null) {
    return hostGate;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    const crossOrigin = rejectCrossOriginWrite(req);
    if (crossOrigin !== null) {
      return crossOrigin;
    }
  }
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    createContext: () => createContext(req),
    ...(env.NODE_ENV === "development"
      ? {
          onError: ({ error, path }: { error: Error; path: string | undefined }) => {
            logger.error(`❌ tRPC failed on ${path ?? "<no-path>"}: ${error.message}`);
          },
        }
      : {}),
  });
};

export { handler as GET, handler as POST };
