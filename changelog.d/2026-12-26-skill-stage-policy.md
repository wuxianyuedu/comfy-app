## Added

- Skill 驱动的阶段策略（FR-AG-03）：run 启动可选 `skillSlug`（界面启动面板 / `run.start` / CLI `--skill` / MCP），
  每个阶段从 skill 读取风格提示词、负向词、参数、评审阈值、重试与候选张数、定妆照张数；内置赛璐璐 TV 动画、
  三渲二、竖屏漫剧三条动漫阶段 skill。新增 skill 或按 Agent Skills 开放规范导入 `SKILL.md` 技能包后无需改代码，
  风格库支持导入 / 导出技能包。
