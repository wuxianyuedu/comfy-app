/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/**
 * /api/custom-nodes 路由：GET 返回设置（paths）、清单摘要与上次解析报告；POST
 * { action: "parse" } 跑只读 AST 解析器（saveSettings 已废弃，路径从 ComfyUI 安装根自动推导）。
 * 解析器绝不改动 custom_nodes 路径下的东西——只读源码文本，只写生成的 manifest 与报告。
 */
import { type NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import { safeSpawnArg } from "./python-child";
import { readManifestSummary } from "./manifest-summary";
import { requireRequestUser } from "~/server/auth/request-user";
import { AppError } from "~/lib/core/errors";
import { isParseReport } from "./parse-guards";
import { isErrorResponse, readJsonRecord } from "~/server/lib/request-body";
import { apiErrorDetail } from "~/lib/api-error";
import { errorResponse, unauthorizedResponse } from "~/server/lib/error-response";
import { rejectUnguardedWrite } from "~/server/lib/rest-write-guard";
import { rejectUnguardedSideEffectRead } from "~/server/lib/read-side-effect-guard";

import { buildPathMap, REPORT, getLocalWorkflowPaths, getPaths } from "./custom-nodes-paths";
import { discoverCache, runDiscover, runDiscoverStreaming } from "./custom-nodes-discover";
import { streamParse } from "./custom-nodes-stream-parse";
import type { ParseReport, SettingsStreamEvent } from "~/lib/comfyui/custom-nodes-stream";

export async function GET(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 重副作用读端点的闸（跨站 / 非回环 → 限流）：这条 GET 在缓存冷或超过 5s 时会
   * 流式分支对每个扫描根起 Python 子进程扫 AST（`runDiscoverStreaming`）。无 Origin 的
   * `<img>` / 导航形态绕得过写端点那套同源判据，所以这里另走一份闸（10s / 10 次：
   * 界面一次打开 1~2 个请求，预算只挡压测）。 */
  const blocked = rejectUnguardedSideEffectRead(req, "custom-nodes-get", 10);
  if (blocked !== null) {
    return blocked;
  }

  /* 整个只读探测包进 try/catch：此前任何一处抛错（如目录状态读取失败）会让
   * Next 返回不带 settings 的错误体，前端直接崩在
   * 前端会崩在「读取 undefined 的 paths 属性」这类报错上，
   * 真实原因反而看不到。现在错误以 { error } JSON 返回，前端可读展示。 */
  try {
    return buildGetResponse(req.signal);
  } catch (error) {
    return errorResponse(
      new AppError(apiErrorDetail(error, "读取配置失败"), "custom_nodes.read_failed", 500),
    );
  }
}

function buildGetResponse(signal?: AbortSignal): Response {
  const paths = getPaths();
  const localWorkflowPaths = getLocalWorkflowPaths();
  const summary = readManifestSummary();
  let lastReport: ParseReport | null = null;
  if (fs.existsSync(REPORT)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(REPORT, "utf8"));
      lastReport = isParseReport(parsed) ? parsed : null;
    } catch {
      lastReport = null;
    }
  }
  const byPath = buildPathMap(summary);

  // 每个父目录都命中缓存 → 直接返回 JSON（无需进度）。
  // 否则改为流式推 ndjson，让界面渲染实时进度条。
  const allCached =
    paths.length > 0 &&
    paths.every((path) => {
      const c = discoverCache.get(path);
      return c !== undefined && Date.now() - c.at < 5000;
    });
  // 两条分支都带上 localWorkflowPaths，
  // 好让设置对话框在没配 CUSTOM_NODES_PATH 时（冷路径）
  // 也能填充那个伴随字段。
  const settings = { paths, localWorkflowPaths };
  if (allCached) {
    const discoveredByParent: Record<string, Array<unknown>> = {};
    /* `allCached` 已逐个查过缓存，这里的 `?? []` 只是让类型与判据同一处
     * 落地（真出现空说明 `allCached` 那次判定与本次读取之间缓存被清了）。 */
    for (const p of paths) {
      discoveredByParent[p] = discoverCache.get(p)?.result ?? [];
    }
    return NextResponse.json({
      settings,
      summary,
      lastReport,
      discoveredByParent,
      byPath,
    });
  }

  // 冷路径（或一个路径都没有 → 没东西可探测）：流式推 ndjson 事件。
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (ev: SettingsStreamEvent) => {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`));
        } catch {
          closed = true;
        }
      };
      try {
        send({ type: "discover_start", parents: paths, total: paths.length });
        const discoveredByParent: Record<string, Array<unknown>> = {};
        /* 遍历本身就是「取元素 + 收窄类型」：写 `paths[idx]` 就得多一次
         * `!` 把 `noUncheckedIndexedAccess` 加上的 `undefined` 抹掉。 */
        let idx = 0;
        for (const parent of paths) {
          idx += 1;
          send({
            type: "progress",
            parent,
            phase: "queue",
            msg: `📂 [${idx}/${paths.length}] ${parent}`,
          });
          discoveredByParent[parent] = await runDiscoverStreaming(parent, send, signal);
        }
        // 把伴随的本地工作流目录（ComfyUI workflows）列表沿同一条流送下去，
        // 让对话框在同一次注水时就能渲染本地工作流的扫描结果。
        send({
          type: "summary",
          summary,
          lastReport,
          byPath,
          settings: { paths, localWorkflowPaths },
        });
        send({ type: "done" });
      } catch (error) {
        send({ type: "error", message: apiErrorDetail(error, String(error)) });
      } finally {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* catch-ignore: 流已被关闭或取消，帧写不出去属正常路径 */
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

/**
 * 客户端字符串 → 可进 spawn argv 的清单（台账 A6 的闸在 `safeSpawnArg` 这里，
 * 拒绝必须发生在 spawn 之前）。parse 的包名与 discover 的父目录两路共用一份，
 * 只在报错文案上分档。返回 `ok:false` 时 `error` 就是可直接透传的 400。
 */
function sanitizeSpawnArgs(
  values: unknown,
  label: string,
):
  | { args: Array<string>; error?: undefined; ok: true }
  | { args?: undefined; error: Response; ok: false } {
  const list: Array<string> = [];
  for (const value of Array.isArray(values) ? values : []) {
    const safe = safeSpawnArg(value);
    if (safe === null) {
      return { error: invalidArgsResponse(label), ok: false };
    }
    list.push(safe);
  }
  return { args: list, ok: true };
}

function invalidArgsResponse(label: string): Response {
  return NextResponse.json({ error: `invalid ${label}`, ok: false }, { status: 400 });
}

export async function POST(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 写端点两道闸（同源 + 限流，写端点统一挂载）：安装自定义节点包（外联 + 写盘 + 装依赖）（10 次 / 10s 滑动窗口）。 */
  const blocked = rejectUnguardedWrite(req, "custom-nodes-install", 10);
  if (blocked !== null) {
    return blocked;
  }

  /* 入参收窄走唯一出口（规范 16 §16.2.4.44）：此前这里是
   * `await req.json().catch(() => ({}))` —— **畸形 JSON 被静默当成空对象**，
   * 于是同一个坏请求在这里走到「action 不认识」分支、在别的路由回一句
   * 「请求格式错误」，用户看到的原因完全不同。 */
  const rec = await readJsonRecord(req);
  if (isErrorResponse(rec)) {
    return rec;
  }
  const action: unknown = rec["action"];

  if (action === "saveSettings") {
    /* ⚠ 已废弃：自定义节点 / 本地工作流目录改由设置的 ComfyUI 路径自动推导
     *  （<comfyuiPath>/custom_nodes 与 <comfyuiPath>/workflows，见 getPaths /
     *  getLocalWorkflowPaths）。旧客户端仍可能 PUT 这两个字段 —— 这里显式
     *  拒绝写入 .env，防止残留配置重新挂上已从 UI 移除的输入框。 */
    return NextResponse.json({
      ok: true,
      paths: getPaths(),
      localWorkflowPaths: getLocalWorkflowPaths(),
    });
  }

  if (action === "parse") {
    const paths = getPaths();
    const packages = sanitizeSpawnArgs(rec["packages"], "package entry");
    if (!packages.ok) {
      return packages.error;
    }
    const onlyPkgs = packages.args.length > 0 ? packages.args : undefined;
    if (onlyPkgs !== undefined) {
      // 子集解析 —— 不必先设置 CUSTOM_NODES_PATH
      return streamParse(paths, onlyPkgs, req.signal);
    }
    if (paths.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "CUSTOM_NODES_PATH 未配置（请先填写自定义节点目录）",
        },
        { status: 400 },
      );
    }
    // 先流式推实时进度日志，再推最终报告，整体用 NDJSON。
    return streamParse(paths, undefined, req.signal);
  }

  if (action === "discover") {
    const parents = sanitizeSpawnArgs(rec["parents"], "parent path");
    if (!parents.ok) {
      return parents.error;
    }
    /* 空批不去起解释器：避免空目录/畸形入参白跑三轮 Python 退避。 */
    if (parents.args.length === 0) {
      return NextResponse.json({ ok: true, packages: [] });
    }
    const result = await runDiscover(parents.args);
    return NextResponse.json({ ok: true, packages: result });
  }

  return NextResponse.json({ ok: false, error: "unknown action" }, { status: 400 });
}
