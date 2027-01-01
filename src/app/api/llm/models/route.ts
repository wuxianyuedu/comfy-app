import { type NextRequest, NextResponse } from "next/server";
import { isRecord } from "~/lib/is-record";
import { requireRequestUser } from "~/server/auth/request-user";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { describeFetchFailure, getLLMConfig } from "~/lib/llm/server";
import type { LLMConfig } from "~/lib/llm/types";
import { httpFailureDetail } from "~/lib/llm/http-failure";
import { safeFetch } from "~/lib/network/outbound-url.server";
import { cacheJson } from "~/lib/server-cache";
import { rejectUnguardedSideEffectRead } from "~/server/lib/read-side-effect-guard";

/** 模型清单的缓存窗口：下拉在同屏多个入口挂载时会同时拉一次，窗口内共用一份结果；
 *  取得够短，用户改完 Base URL 再点一次探测不会被旧结果挡住。 */
const CATALOG_CACHE_MS = 5000;

/** 探测超时：对端不可达时宁可早失败，前端有自己的降级展示。 */
const PROBE_TIMEOUT_MS = 6000;

function readModelsQuery(req: NextRequest): { model: string; provider: "local" | "remote" } {
  const params = req.nextUrl.searchParams;
  const provider = params.get("provider") === "remote" ? "remote" : "local";
  const rawModel = params.get("model");
  const model = rawModel !== null && rawModel.trim() !== "" ? rawModel.trim() : "";
  return { model, provider };
}

function buildAuthHeaders(
  provider: "local" | "remote",
  apiKey: string | null | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (provider === "remote" && apiKey !== null && apiKey !== "") {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }
  return headers;
}

function extractOllamaTagsModels(parsed: unknown): Array<string> {
  const rawList = isRecord(parsed) ? parsed["models"] : undefined;
  if (!Array.isArray(rawList)) {
    return [];
  }
  return rawList
    .map((m) => (isRecord(m) && typeof m["name"] === "string" ? m["name"].trim() : ""))
    .filter((n) => n !== "");
}

function extractOpenAiCompatibleModels(parsed: unknown): Array<string> {
  // OpenAI 兼容 /models → { data: [{ id }] }；Ollama /api/tags → { models: [{ name }] }
  const rawList = isRecord(parsed) ? (parsed["data"] ?? parsed["models"]) : undefined;
  if (!Array.isArray(rawList)) {
    return [];
  }
  return rawList
    .map((m) => {
      if (typeof m === "string") {
        return m.trim();
      }
      if (isRecord(m)) {
        const id: unknown = m["id"] ?? m["name"];
        return typeof id === "string" ? id.trim() : "";
      }
      return "";
    })
    .filter((n) => n !== "");
}

async function probeLocalOllamaTags(
  provider: "local" | "remote",
  baseUrl: string,
): Promise<Array<string> | null> {
  if (!(provider === "local" && /\/v1\/?$/.test(baseUrl))) {
    return null;
  }
  // 本地端点优先试 Ollama 的 /api/tags（剥掉 OpenAI 兼容的 /v1 后缀）
  const tagsUrl = `${baseUrl.replace(/\/v1\/?$/, "")}/api/tags`;
  try {
    const tagsRes = await safeFetch(tagsUrl, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      scenario: "llm-upstream",
    });
    if (!tagsRes.ok) {
      return null;
    }
    const parsed: unknown = await tagsRes.json();
    return extractOllamaTagsModels(parsed);
  } catch {
    /* catch-ignore: /api/tags 不存在或超时 → 继续走 OpenAI 兼容 /models */
    return null;
  }
}

async function probeModelsFetch(base: string, headers: Record<string, string>): Promise<Response> {
  return safeFetch(`${base.replace(/\/$/, "")}/models`, {
    headers,
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    scenario: "llm-upstream",
  });
}

/**
 * GET /api/llm/models?provider=local|remote[&model=<name>] —— 拉取候选模型清单：local 优先 `{base剥掉/v1}/api/tags`（Ollama），
 * 失败回落 `{base}/models`；remote 默认用已保存的全局 baseUrl/apiKey 探 `{base}/models`，带 model 且该条目配了独立连接参数时用它自己的，
 * 避免「工坊选了独立配置却拿全局 Base URL 去探导致误报 fetch failed」。探测失败不是硬错误：一律 200 + `{ ok:false, detail }`，前端按分组展示降级文案。
 */
export async function GET(req: NextRequest) {
  if (!(await requireRequestUser())) {
    return unauthorizedResponse();
  }
  /* 这道闸（跨站 / 非回环 → 限流）：本端点的 GET 会拿已存的 API Key 对配置的上游
   * 发 safeFetch（单次 6s 超时）。无 Origin 的 `<img>` / 导航形态绕得过写端点那套
   * 同源判据，所以这里另走重副作用读端点的闸（10s / 10 次：下拉一次挂载至多一两个
   * 并发请求，留足余量而外联次数有界）。 */
  const blocked = rejectUnguardedSideEffectRead(req, "llm-models", 10);
  if (blocked !== null) {
    return blocked;
  }

  const { model, provider } = readModelsQuery(req);
  // 仅远端探测按所选模型解析独立连接参数；本地候选没有独立 baseUrl，传 model
  // 反而可能误命中同名的远端条目，故本地一律不带 model。
  const cfg = await getLLMConfig({
    provider,
    model: provider === "remote" && model ? model : undefined,
  });

  if (!cfg.baseUrl) {
    return NextResponse.json({
      ok: false,
      models: [],
      detail: "尚未配置接口地址，请先在「LLM 设置」中保存 Base URL",
    });
  }

  const headers = buildAuthHeaders(provider, cfg.apiKey);

  /* 缓存 + 单飞（同一个 key 的并发未命中只探一次，其余共享同一个 Promise）：
   * key 里带上 baseUrl，用户在设置里换了地址就自然换桶，不会读到上一家的清单。
   * 缓存的是**载荷**不是 `Response`：响应体的流只能读一次，缓存同一个对象会让
   * 第二次命中的调用方读到空体。 */
  const catalogKey = `llm-models:${provider}:${model}:${cfg.baseUrl}`;
  const payload = await cacheJson(catalogKey, CATALOG_CACHE_MS, () =>
    probeCatalog(provider, cfg, headers),
  );
  return NextResponse.json(payload);
}

/** 真正去探上游：`local` 优先 `/api/tags`，失败回落 `{base}/models`；结果形状一律 200。 */
async function probeCatalog(
  provider: "local" | "remote",
  cfg: LLMConfig,
  headers: Record<string, string>,
): Promise<{ detail: string; models: Array<string>; ok: boolean }> {
  try {
    const localModels = await probeLocalOllamaTags(provider, cfg.baseUrl);
    if (localModels !== null) {
      return {
        ok: true,
        models: localModels,
        detail: `共 ${localModels.length} 个本地模型`,
      };
    }

    const res = await probeModelsFetch(cfg.baseUrl, headers);
    if (!res.ok) {
      return {
        ok: false,
        models: [],
        detail: httpFailureDetail({
          body: await res.text().catch(() => ""),
          status: res.status,
          url: `${cfg.baseUrl.replace(/\/$/, "")}/models`,
        }),
      };
    }
    const parsed: unknown = await res.json();
    const models = extractOpenAiCompatibleModels(parsed);
    return {
      ok: true,
      models,
      detail: `共 ${models.length} 个模型`,
    };
  } catch (error) {
    // 网络层 TypeError（如 fetch failed / ECONNREFUSED）翻译成可操作的人话，
    // 避免用户在工坊只看到一句生硬的 `fetch failed`。
    return {
      ok: false,
      models: [],
      detail: describeFetchFailure(error, cfg),
    };
  }
}
