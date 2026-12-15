## Changed

- 工坊共享阶段页框架 + 镜头生图商业化样板（ISSUE #5398）：新增纯展示外壳 `src/components/workshop/StageFrame.tsx`，
  统一标题 / 说明 / 段位胶囊 / 提示区 / 内容的层级，六段共用且段级标题档位全工坊唯一；
  `WorkshopStageBody` 改为套壳，其余五段功能与文案不动。镜头生图工具栏重排为「配置（模式 + 模型 +
  模型适配）→ 参数（尺寸 + 折叠的高级）→ 唯一主 CTA（批量生图）」三层，主操作移到镜头列表之前；
  「下一阶段」降为 ghost 并移至收尾行，空态与前置引导保持原口径。参照 Arc Studio / Final Draft /
  Runway / Adobe 的专业创作工具做法：强层级、单一主 CTA、克制留白。产品 FR-WP-13，需求数 146 → 147。\n\n
