/**
 * `GET /api/codefilm/renders/[id]/stream` —— 鉴权 / 归属两道拒绝路径 + 放行后的 state 帧。
 *
 * 与 task 流同一纪律：越权与不存在同形（404），事件源只有 DB 轮询。
 */
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

const { requireRequestUser, findByIdForUser } = vi.hoisted(() => ({
  requireRequestUser: vi.fn<() => Promise<{ id: string } | null>>(),
  findByIdForUser: vi.fn<(userId: string, id: string) => Promise<Record<string, unknown> | null>>(),
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../../../tests/helpers/vi-mock-factories")).mockFactory18(
    requireRequestUser,
  ),
);
vi.mock("~/lib/core/repository-codefilm", () => ({
  codeFilmRenderRepository: {
    findByIdForUser: (userId: string, id: string) => findByIdForUser(userId, id),
  },
}));

type Frame = Record<string, unknown>;

function req(id: string): NextRequest {
  return new NextRequest(`http://127.0.0.1:3000/api/codefilm/renders/${id}/stream`);
}

async function call(id: string): Promise<Response> {
  const { GET } = await import("./route");
  return GET(req(id), { params: Promise.resolve({ id }) });
}

/** 读 SSE 到出现终态 state 为止（心跳行 `: hb` 跳过）。 */
async function collectState(res: Response): Promise<Array<Frame>> {
  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("响应没有可读流");
  }
  const decoder = new TextDecoder();
  let buffer = "";
  const frames: Array<Frame> = [];

  /** 递归读下一段：流式读取天然串行，`for(;;) await` 会被 no-await-in-loop 判红。 */
  const drain = async (): Promise<void> => {
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const chunk = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (chunk.startsWith("data: ")) {
        const parsed: unknown = JSON.parse(chunk.slice(6));
        if (isRecord(parsed)) {
          frames.push(parsed);
        }
      }
      boundary = buffer.indexOf("\n\n");
    }
    if (frames.some((frame) => frame["status"] === "DONE")) {
      return;
    }
    await drain();
  };
  await drain();
  return frames;
}

describe("GET /api/codefilm/renders/[id]/stream", () => {
  it("未登录 401；不是自己的（或不存在）404，不建流", async () => {
    requireRequestUser.mockResolvedValue(null);
    const unauth = await call("r1");
    expect(unauth.status).toBe(401);

    requireRequestUser.mockResolvedValue({ id: "user-a" });
    findByIdForUser.mockResolvedValue(null);
    const missing = await call("r1");
    expect(missing.status).toBe(404);
    expect(findByIdForUser).toHaveBeenCalledWith("user-a", "r1");
  });

  it("放行：首帧 state 带 status/progress/outputUrl，终态后流关闭", async () => {
    requireRequestUser.mockResolvedValue({ id: "user-a" });
    findByIdForUser.mockResolvedValue({
      id: "r1",
      outputUrl: "/api/generated/films/r1.mp4",
      progress: 100,
      shotId: "s1",
      status: "DONE",
    });
    const res = await call("r1");
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const frames = await collectState(res);
    expect(frames[0]).toMatchObject({
      type: "state",
      status: "DONE",
      progress: 100,
      outputUrl: "/api/generated/films/r1.mp4",
    });
  });
});
