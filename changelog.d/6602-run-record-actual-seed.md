## Fixed

- **测试模型运行记录显示「实际使用的 seed」与「seed 模式」四态**（ISSUE #6602）：展开参数里
  seed 行此前只显示用户输入的初始值，既看不出本次按哪种「控件后行为」（固定 / 随机 / 递增 /
  递减）跑、随机 / 递增 时也不是 ComfyUI 真实执行值。现在执行侧 `task.seed`（`actualSeed ?? reqSeed`）
  经 `fetchTaskSnapshot` 上抛，运行记录 seed 行直接显示**实际用的 seed**（固定模式两者相同，读不到
  时回落输入值）；并新增只读「seed 模式」行，标签复用 `SeedModeButton` 的中文词表。四态从**最终下发**
  的 `control_after_generate` 反解（新增 `fromComfySeedMode` 逆函数，与实际发到 ComfyUI 的那一格同源，
  不另算一份）。为落进文件规模收缩棘轮：工作流 / 风格卡清单拉取拆到 `generation-client-workflows.ts`、
  运行态形状与必备口判据拆到 `model-test-session.ts`，两处原样再导出，既有 import 不改。
