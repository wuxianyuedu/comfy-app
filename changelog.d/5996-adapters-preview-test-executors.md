## Fixed

- 模型适配：为 `llm.workshopAdaptersPreview` / `llm.workshopAdaptersTest` 补真调用用例
  （真 router + 真 api-channel，只桩上游 fetch），让台账 E3 的「每条 procedure 都要有
  执行者」有落点；同时把 `use-model-adapters.ts` 的 `cancelPending` 由箭头简写改块体，
  消掉 `typescript/no-confusing-void-expression` 的回潮（#5996）。
