## Fixed

- **子图 / 未存 control_after_generate 的 seed 被显示成「未设定」**：ComfyUI 对 seed 类控件的「控件后行为」缺省即 randomize，但子图封装节点（把内部 seed 暴露成 `seed_1`、不带伴生的 control_after_generate）以及任何没显式存这一格的 seed 控件，本应用读不到存储值，chip 停在「未设定」——而下发侧（`generation-client-workflow-input`）早已按契约默认 random 兜底，于是「显示未设定、实际随机」口径错位，用户看不出这个 seed 到底是不是随机。现在 `enrichWorkflowIO` 对确认是 seed 的控件，在读完 raw 与 graphInputs 的 control_after_generate 仍为空时，按 ComfyUI 事实默认回落 `defaultSeedMode="random"`，显示与下发对齐（重开工作流详情即生效，无需重新入库）。
