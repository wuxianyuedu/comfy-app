// ── 模式生效契约的 seed 四态读取（画布逐次运行兜底用，#6526）──────────────
// 与 `buildLibraryWorkflowInput` 读同一份 `modeContractsGet` 注册表（服务端已合并
// 成品配置 + 本机覆盖的生效值）；这里只取该模式那条契约的 `seedMode`。查询失败 /
// 没配 → `undefined`，调用方据此保持「未选 = 用工作流自带」，不臆造默认。
import { upperToken } from "~/lib/upper-token";
import { vanillaApi } from "~/trpc/vanilla";
import type { SeedMode } from "~/lib/workflow/seed-mode";

/** 该模式生效契约配的 seed「控件后行为」四态；取不到 / 没连 seed 口 → undefined。 */
export async function loadEffectiveSeedMode(
  mode: string | null | undefined,
): Promise<SeedMode | undefined> {
  if (mode === null || mode === undefined || mode.trim() === "") {
    return undefined;
  }
  try {
    const rows = await vanillaApi.llm.modeContractsGet.query();
    return rows.contracts.find((c) => c.mode === upperToken(mode))?.seedMode;
  } catch {
    return undefined;
  }
}
