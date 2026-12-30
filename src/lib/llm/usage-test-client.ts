/* ── 模型「实际使用」测试的网络客户端（第②层网络部分）────────────────
 * 设置页每个模型条目的「测试」弹窗用：按用途（chat / image / video）发起
 * 一次真实调用，验证「照实际用法能用」，而不只是连通性探测。
 * 密钥解析在服务端：浏览器只传条目名，留空的 apiKey 由服务端取已保存值。
 */

/* 与「可标注的用途」同一张词表（ISSUE #2170「并成一份」）：本文件是浏览器侧
 * 类型层、引不得 server 那份（它拉 getLLMConfig 与 node:fs），所以从双方都能
 * 引的叶子 ~/lib/llm/types 派生 —— 值与类型都只有一处定义，别名不会再漂。 */
import type { RemoteModelKind } from "~/lib/llm/types";
import { asRecord } from "~/lib/is-record";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";

export type UsageTestKind = RemoteModelKind;

export type UsageTestInput = {
  /** 留空 = 用该条目已保存密钥（再回落全局密钥） */
  apiKey?: string | undefined;
  /** 接口地址（弹窗内可改；留空回落条目已保存值 / 全局值） */
  baseUrl: string;
  /** 额外参数（JSON 对象字符串），逐键合并进请求体，可覆盖默认字段 */
  extraJson?: string | undefined;
  kind: UsageTestKind;
  /** 条目名 —— 服务端据此取该条目已保存的独立密钥（留空 apiKey 时） */
  name: string;
  /** 端点路径，如 /chat/completions、/images/generations；空串 = 就用 baseUrl */
  path: string;
  prompt: string;
  /** 图片：尺寸，如 1024x1024 */
  size?: string | undefined;
};

export type UsageTestResult = {
  /** chat：助手的回复文本 */
  chatText?: string | undefined;
  detail: string;
  /** 真实调用耗时（毫秒） */
  elapsedMs?: number | undefined;
  /** image：生成图（远程 URL 或内联 data URL，可直接放进 <img src>） */
  imageUrl?: string | undefined;
  ok: boolean;
  pending?: boolean;
  /** 产物已下载并保存到的本地 temp 子目录绝对路径（可为空 = 未落盘成功） */
  savedPath?: string | undefined;
  /** video：提交成功但仍在生成时返回任务 ID（pending=true） */
  taskId?: string | undefined;
  /** video：已完成时返回视频地址 */
  videoUrl?: string | undefined;
};

export async function testModelUsage(input: UsageTestInput): Promise<UsageTestResult> {
  const res = await fetchWithTimeout(
    "/api/llm/test-usage",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    /* 视频用途的服务端预算是分钟级（上游 180s），默认 15s 会误杀真在跑的测试。 */
    200_000,
  );
  const raw: unknown = await res.json().catch(() => ({}));
  const json = asRecord(raw) ?? {};
  return parseUsageTestResult(res, json);
}

/** 「继续等待」异步视频任务的入参：复用该条目的连接参数 + 已提交的任务 ID。
 *  与 UsageTestInput 的区别是只查既有任务，不再提交，绝不重复扣费。 */
export type UsageTaskQueryInput = {
  apiKey?: string | undefined;
  baseUrl: string;
  name: string;
  path: string;
  taskId: string;
};

/** 解析单个 tRPC/fetch 结果对象为 UsageTestResult 的公共收尾。 */
function parseUsageTestResult(res: Response, json: Record<string, unknown>): UsageTestResult {
  const str = (k: string): string | undefined => {
    const v: unknown = json[k];
    return typeof v === "string" ? v : undefined;
  };
  return {
    ok: json["ok"] === true,
    detail: str("detail") ?? `请求失败 (${res.status})`,
    chatText: str("chatText"),
    imageUrl: str("imageUrl"),
    videoUrl: str("videoUrl"),
    taskId: str("taskId"),
    pending: json["pending"] === true,
    elapsedMs: typeof json["elapsedMs"] === "number" ? json["elapsedMs"] : undefined,
    savedPath: str("savedPath"),
  };
}

/** 对已提交的异步视频任务再等一轮：产物就绪则返回 videoUrl（并落盘本地），
 *  否则仍 pending 返回，供调用方继续提供「继续等待」入口。 */
export async function queryUsageTask(input: UsageTaskQueryInput): Promise<UsageTestResult> {
  const res = await fetchWithTimeout(
    "/api/llm/test-usage/query",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    /* 查询侧只读任务状态，但上游也可能慢：给 120s，仍远紧于无限期。 */
    120_000,
  );
  const raw: unknown = await res.json().catch(() => ({}));
  const json = asRecord(raw) ?? {};
  return parseUsageTestResult(res, json);
}
