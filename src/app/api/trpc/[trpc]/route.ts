import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import type { NextRequest } from "next/server";

import { env } from "~/env";
import { appRouter } from "~/server/api/root";
import { createTRPCContext } from "~/server/api/trpc";
import { logger } from "~/server/lib/logger";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";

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
