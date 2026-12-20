import { remoteModelRepository, llmProviderRepository } from "~/lib/core/repository";
import { effectiveModelAdaptersDoc } from "~/lib/workshop/model-adapter-defaults.server";
import type { RemoteModelAdaptersDoc } from "~/lib/workshop/remote-model-adapter";

/** 按名解析远端模型的连接参数与适配器存档（生图 / 生视频 / 轮询三路共用）。
 *
 *  连接参数按「条目自己的 → 所属供应商的」折算（相关记录问题 5）：
 *  相关记录起 Base URL / 密钥以**供应商**为单位，模型行自己的两格为空是常态 ——
 *  只认条目自己的话，这类模型会被误判成「未配置」而回落全局通道，测试页
 *  表现为「远端模型明明配了却报远端 API 生图通道未配置」。停用的条目不参与
 *  按名解析（表注释的既有口径）。三态：`unavailable`（查无此模型 / 表不可用
 *  → 调用方回落通道设置）、`no-address`（模型在但条目与供应商都没填地址
 *  → 调用方给**定向**报错，不再套「通道未配置」的通用文案）、`ok`。 */
export async function resolveRemoteModelConnection(wantedModel: string): Promise<
  | {
      apiKey: string;
      base: string;
      doc: RemoteModelAdaptersDoc;
      extraBody: string | null;
      kind: "ok";
      name: string;
    }
  | { kind: "no-address"; name: string }
  | { kind: "unavailable" }
> {
  try {
    const entries = await remoteModelRepository.list();
    const entry = entries.find((r) => r.name === wantedModel && r.enabled);
    if (!entry) {
      return { kind: "unavailable" };
    }
    /* 连接参数取值链：条目自己的 → 所属供应商的（相关记录起 Base URL / 密钥
     * 挂在供应商上，模型行两格为空是常态）。条目自己填全了就不查供应商
     * （少一轮读）。 */
    let base = (entry.baseUrl ?? "").trim().replace(/\/+$/, "");
    let apiKey = entry.apiKey ?? "";
    if (base === "") {
      const provider =
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
        entry.providerId === null || entry.providerId === undefined
          ? null
          : await llmProviderRepository.findById(entry.providerId);
      base = (provider?.baseUrl ?? "").trim().replace(/\/+$/, "");
      apiKey = entry.apiKey ?? provider?.apiKey ?? "";
    }
    if (base === "") {
      return { kind: "no-address", name: entry.name };
    }
    return {
      kind: "ok",
      base,
      apiKey,
      /* 生效档 = 项目默认（跟代码走的基线，相关记录）与 DB 存档逐模式合并 ——
       * 与「模型适配」页的编辑器、保存口共用同一份判据。 */
      doc: await effectiveModelAdaptersDoc(
        wantedModel,
        await remoteModelRepository.getWorkshopAdaptersDoc(wantedModel),
      ),
      extraBody: entry.extraBody,
      name: entry.name,
    };
  } catch {
    // 表不可用（未迁移等）→ 回落通道设置
    return { kind: "unavailable" };
  }
}
