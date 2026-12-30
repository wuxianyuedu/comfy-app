/**
 * `usage-test-upstream.ts` — 模型实际使用测试的上游连接解析辅助。
 *
 * 从 `usage-test.server.ts` 拆出：只做 URL 归一与供应商密钥缺口判断，供服务端
 * 路由模块调用。
 */
import type { RemoteModelEntry } from "~/lib/llm/types";

/** 端点路径归一：非空时必须根相对，否则 `${base}${path}` 拼不出合法地址。 */
export function normalizeEndpointPath(raw: string): string {
  if (raw !== "" && !raw.startsWith("/")) {
    return `/${raw}`;
  }
  return raw;
}

export type ProviderKeyChain =
  | { hasKey: boolean; ok: true; providerName: string | null }
  | { ok: false };

export function missingProviderKeyMessage(
  name: string,
  apiKey: string,
  entry: RemoteModelEntry | undefined,
  chain: ProviderKeyChain,
): string | null {
  if (apiKey !== "") {
    return null;
  }
  if (!chain.ok || chain.providerName === null || chain.hasKey) {
    return null;
  }
  /* 独立 baseUrl（模型行自带的接口覆盖）可能本身就不需要密钥；只有「跟着
   *  供应商走」（没有独立覆盖）还两手空空的才算配置缺口。 */
  if ((entry?.baseUrl ?? "") !== "") {
    return null;
  }
  return `「${name}」挂在供应商「${chain.providerName}」下，但该供应商未配置 API 密钥 —— 到「设置 → 远程模型」的供应商详情里填好密钥再测。`;
}

export function normalizeUpstreamUrl(
  baseUrl: string,
  rawPath: string,
  kind: string,
): { base: string; path: string } {
  let base = baseUrl.replace(/\/+$/, "");
  let path = normalizeEndpointPath(rawPath);
  /* 图像：Base URL 带资源段（…/images）的历史形态 → 剥掉，老弹窗草稿
   * 的短动作段（/generations）并进 path。 */
  if (kind === "image" && /\/images\/?$/i.test(base)) {
    base = base.replace(/\/images\/?$/i, "");
    if (path === "/generations") {
      path = "/images/generations";
    }
  }
  /* 视频：Base URL 带资源段（…/videos）且动作段非空（动作段为空 =
   * 「直接用 base 当端点」的历史预填，剥了反而丢段）→ 同样归一。 */
  if (kind === "video" && path !== "" && /\/videos\/?$/i.test(base)) {
    base = base.replace(/\/videos\/?$/i, "");
  }
  return { base, path };
}
