import { toNextJsHandler } from "better-auth/next-js";

import { auth } from "~/server/better-auth";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";

const handlers = toNextJsHandler(auth.handler);

export const GET = handlers.GET;
export const POST = (req: Parameters<typeof handlers.POST>[0]) => {
  const crossOrigin = rejectCrossOriginWrite(req);
  if (crossOrigin !== null) {
    return crossOrigin;
  }
  return handlers.POST(req);
};
