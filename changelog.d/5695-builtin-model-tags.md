## Added

- **模型标签库分「应用内置 / 用户编辑」两类**（#5695）：新增入库注册表
  `src/lib/workflow/builtin-model-tags.json`，注册表里的名称即应用内置标签；
  读列表时按用户补种缺失项（同名大小写不敏感判重，已有同名标签不插第二条），
  列表返回 `builtIn` / `builtinEditable`。
- 标签库弹窗分组显示：内置行带「内置」徽标、不可改名 / 删除（服务端
  `workflowModel.rename` / `delete` 同批拒绝）；用户标签照常编辑。
- 开发检出多一枚「增加内置」入口：把当前名称原子写入注册表并立即补种；
  正式包（无 `scripts/dev-launcher.mjs`）入口隐藏、服务端大声拒绝。
