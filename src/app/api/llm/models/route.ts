import { type NextRequest, NextResponse } from "next/server";
import { isRecord } from "~/lib/is-record";
import { requireRequestUser } from "~/server/auth/request-user";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { describeFetchFailure, getLLMConfig } from "~/lib/llm/server";
import { httpFailureDetail } from "~/lib/llm/http-failure";
import { safeFetch } from "~/lib/network/outbound-url.server";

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

  try {
    const localModels = await probeLocalOllamaTags(provider, cfg.baseUrl);
    if (localModels !== null) {
      return NextResponse.json({
        ok: true,
        models: localModels,
        detail: `共 ${localModels.length} 个本地模型`,
      });
    }

    const res = await probeModelsFetch(cfg.baseUrl, headers);
    if (!res.ok) {
      return NextResponse.json({
        ok: false,
        models: [],
        detail: httpFailureDetail({
          body: await res.text().catch(() => ""),
          status: res.status,
          url: `${cfg.baseUrl.replace(/\/$/, "")}/models`,
        }),
      });
    }
    const parsed: unknown = await res.json();
    const models = extractOpenAiCompatibleModels(parsed);
    return NextResponse.json({
      ok: true,
      models,
      detail: `共 ${models.length} 个模型`,
    });
  } catch (error) {
    // 网络层 TypeError（如 fetch failed / ECONNREFUSED）翻译成可操作的人话，
    // 避免用户在工坊只看到一句生硬的 `fetch failed`。
    return NextResponse.json({
      ok: false,
      models: [],
      detail: describeFetchFailure(error, cfg),
    });
  }
}
