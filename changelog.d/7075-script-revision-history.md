## Added

- **剧本历史版本改为独立 `scriptRevision` 表并补齐界面 / MCP·CLI 的查看、对比与回退**：
  旧实现把 AI 改写前的剧本压在 `production.scriptReview.revisions` 里只留 3 版，且没有界面、
  路由或机器面能看、能对比、能回退。现在改写前与回退覆盖前都写入独立表（清单字段 `id / projectId /
  at / reason / markdown / reviewSnapshot`，缺省保留最近 30 版，环境变量 `COMFY_SCRIPT_REVISION_LIMIT`
  可调；旧 JSON 留档首次访问一次性迁入）。工坊剧本阶段新增「历史版本」页签：列表、当前与选中版本
  并排行级差异（增删高亮）、回退到选中版本，并在本次回退后提供「撤销回退」；回退会写回旧剧本、
  作废当前 AI 评审与人工裁决（`invalidatedAt`）并清空 run 的评审指纹。`run.scriptRevisions` /
  `run.restoreScriptRevision`、`workshop.scriptRevisions` / `workshop.restoreScriptRevision`、
  MCP `workshop_list_script_revisions` / `workshop_restore_script_revision` 与 CLI
  `--script-revisions` / `--restore-script-revision <id>` 均可达同一份落库语义。
