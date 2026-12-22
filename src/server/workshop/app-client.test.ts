/**
 * HTTP 工坊媒体执行器：提交即回 / 状态查询的 URL 与信封解包判据（ISSUE 7032）。
 * stdio transport 经这份执行器把媒体请求交给运行中的应用 —— 三条新过程
 * （workshop.submitShotImage / submitCompose / getTaskStatus）落点错一格，
 * MCP 面整条 submit/poll 链在 stdio 上就静默失效。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asRecord } from "~/lib/is-record";

const safeFetch = vi.hoisted(() =>
  vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(),
);

vi.mock("~/lib/network/outbound-url-core", () => ({ safeFetch }));

import { createHttpMediaExecutor } from "./app-client";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

describe("http media executor：提交即回三过程落点（ISSUE 7032）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    /* 每次调用造新的 Response：Body 只能读一次，复用同一对象会让第二发 POST 读不回正文。 */
    safeFetch.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({ result: { data: { json: { status: "submitted", taskId: "task-1" } } } }),
      ),
    );
  });

  it("submitShotImage / submitCompose POST 到对应 tRPC 过程并解包信封", async () => {
    const media = createHttpMediaExecutor("http://127.0.0.1:3000/");
    const img = await media.submitShotImage({ sessionId: "s1", shotId: "s1" });
    expect(img).toEqual({ status: "submitted", taskId: "task-1" });
    expect(safeFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:3000/api/trpc/workshop.submitShotImage",
      expect.objectContaining({ method: "POST" }),
    );
    const comp = await media.submitCompose({ sessionId: "s1", render: true });
    expect(comp.status).toBe("submitted");
    expect(safeFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:3000/api/trpc/workshop.submitCompose",
      expect.objectContaining({ method: "POST" }),
    );
    /* POST body 走 tRPC 的 { json: input } 形态。 */
    const lastInit = safeFetch.mock.calls.at(-1)?.[1];
    if (typeof lastInit?.body !== "string") {
      throw new Error("POST body 缺席或不是字符串");
    }
    const body = asRecord(JSON.parse(lastInit.body));
    expect(body).toEqual({ json: { sessionId: "s1", render: true } });
  });

  it("getTaskStatus GET 到 workshop.getTaskStatus（compose 账本条目也要查得到）", async () => {
    safeFetch.mockResolvedValue(
      jsonResponse({
        result: { data: { json: { status: "running", taskId: "compose:s1", progress: 40 } } },
      }),
    );
    const media = createHttpMediaExecutor("http://127.0.0.1:3000");
    const st = await media.getTaskStatus("compose:s1");
    expect(st.status).toBe("running");
    expect(st.progress).toBe(40);
    expect(safeFetch).toHaveBeenCalledWith(
      `http://127.0.0.1:3000/api/trpc/workshop.getTaskStatus?input=${encodeURIComponent(
        JSON.stringify({ json: { taskId: "compose:s1" } }),
      )}`,
      expect.objectContaining({ scenario: "llm-upstream" }),
    );
  });

  it("startRun POST 到 workshop.startRun", async () => {
    safeFetch.mockResolvedValue(
      jsonResponse({
        result: {
          data: {
            json: { engineKick: "kicked", projectId: "proj_1", run: { status: "running" } },
          },
        },
      }),
    );
    const media = createHttpMediaExecutor("http://127.0.0.1:3000");
    const started = await media.startRun({ sessionId: "s1", approvalMode: "auto" });
    expect(started.engineKick).toBe("kicked");
    expect(safeFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:3000/api/trpc/workshop.startRun",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
