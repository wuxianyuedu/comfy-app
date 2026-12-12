## Fixed

- **画布逐次运行继承模式契约的 seed 四态默认（#6526，#6514 后续）**：`buildCanvasGeneratePayload`
  此前只吃节点现选的 `d.seedModes`，不读该模式生效契约的 `seedMode`。于是同一个 seed 口，
  工坊 / 测试模型会按契约默认下发 `control_after_generate`，画布这一路若作者没在节点上现选
  就不下发（回落工作流图内自带值）—— 三处口径不一致。
  现在画布按「节点现选 > 契约默认」兜底：新增纯函数 `withContractSeedDefaults`（只给 seed 类口
  补契约默认，节点已现选的不覆盖），`buildCanvasGeneratePayload` 加 `contractSeedMode` 入参，
  `use-generate` 经新增的 `loadEffectiveSeedMode`（读同一份 `modeContractsGet` 生效注册表）取该模式
  契约 seedMode 传入。契约缺省 / 查询失败时原样返回，保持「未选 = 用工作流自带」。
