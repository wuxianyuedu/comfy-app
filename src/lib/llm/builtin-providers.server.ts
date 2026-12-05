/**
 * 预置供应商 / 模型的补种入口（ISSUE #5660）：只在服务端读路径调用。
 *
 * 口径与工作流库的内置固件一致（`ensureBuiltinWorkflows` / `ensureBuiltIns`）：
 * **只补缺、不覆盖**。稳定 id 已存在（用户改过名 / 配过密钥 / 停用过模型）⇒ 不动；
 * 大小写不敏感的重名供应商或模型已存在 ⇒ 跳过那一支，绝不改用户配置。
 *
 * 只在 `providersGet` 上调用；写操作返回状态时不重复种子（读一次就够了）。
 *
 * 数据源是**生效档**（`readBuiltinProviders`，ISSUE #5880）：开发检出读盘上那份
 * 基线，正式包读编译进包的快照。
 */
import "server-only";

import { llmProviderRepository, remoteModelRepository } from "~/lib/core/repository";

import { builtinProviderProblems } from "./builtin-providers";
import { readBuiltinProviders } from "./builtin-providers-presets.server";

export async function ensureBuiltinProviders(): Promise<void> {
  /* 生效档 = 开发检出里盘上那份基线（界面上刚保存的就从此生效，不必重启）；
   * 正式包取编译进包的快照。两者同一把归一化的尺，见 `readBuiltinProviders`。 */
  const builtinProviders = await readBuiltinProviders();
  const problems = builtinProviderProblems(builtinProviders);
  if (problems.length > 0) {
    /* 固件写坏 = 仓库问题：抛出来让列表接口可见地失败，不静默跳过。 */
    throw new Error(`预置供应商注册表不一致：${problems.join("；")}`);
  }
  const [providers, models] = await Promise.all([
    llmProviderRepository.list(),
    remoteModelRepository.list(),
  ]);
  const providerIds = new Set(providers.map((provider) => provider.id));
  const providerNames = new Set(
    providers.map((provider) => provider.name.trim().toLowerCase()).filter(Boolean),
  );
  const modelIds = new Set(models.map((model) => model.id));
  const modelNames = new Set(
    models.map((model) => model.name.trim().toLowerCase()).filter(Boolean),
  );

  for (const provider of builtinProviders) {
    let providerReady = providerIds.has(provider.id);
    if (!providerReady && !providerNames.has(provider.name.trim().toLowerCase())) {
      // oxlint-disable-next-line no-await-in-loop -- 种子是顺序补缺（数量 < 15）；失败即停，不并发写表
      providerReady = await llmProviderRepository.insertBuiltIn({
        id: provider.id,
        name: provider.name,
        baseUrl: provider.baseUrl,
        apiFormat: provider.apiFormat,
      });
      if (providerReady) {
        providerIds.add(provider.id);
        providerNames.add(provider.name.trim().toLowerCase());
      }
    }
    if (!providerReady) {
      /* 同名供应商已经是用户配置（或并发插入抢到了名字）⇒ 不往它名下塞预置模型。 */
      continue;
    }
    for (const model of provider.models) {
      const nameKey = model.name.trim().toLowerCase();
      if (modelIds.has(model.id) || modelNames.has(nameKey)) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 同上：逐条补缺，撞名即跳过
      const inserted = await remoteModelRepository.insertBuiltIn({
        id: model.id,
        providerId: provider.id,
        name: model.name,
        kind: model.kind,
        apiFormat: model.apiFormat ?? null,
        contextWindow: model.contextWindow,
        maxOutputTokens: model.maxOutputTokens,
        inputTypes: model.inputTypes,
        outputTypes: model.outputTypes ?? null,
        capabilities: model.capabilities ?? null,
        reasoningLevels: model.reasoningLevels ?? null,
        reasoningParamMapping: model.reasoningParamMapping ?? null,
        enabled: model.enabled,
      });
      if (inserted) {
        modelIds.add(model.id);
        modelNames.add(nameKey);
      }
    }
  }
}
