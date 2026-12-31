## Fixed

- 修掉「GA 每日档全量单测」那 7 份恒红判据（用例与实现拆分/重构后漂移，不是代码回归）：
  - `tests/ui-scrollbar-tiers.test.ts` 读的侧栏入口已拆成转出壳（内容列落在 `sidebar-group.tsx`），改读持有那一行的文件。
  - `tests/button-hover-depth.test.ts` 给资产卡两处同值悬停补登记（透明点击面与勾选框的反馈不由底色承担）。
  - `tests/docs-candidate-hygiene.test.ts` 清掉两条已无实物、只剩放行作用的登记条目。
  - `tests/ship-merge-state.test.ts` 的「真树全绿」自证需要一份非空的本次改动 —— 主干上是空集，改为没有对象就跳过，并同批更新条件性 skip 登记。
  - `src/components/studio/panels/subview-open-log.test.ts` 的接线形状钉到注入 ref 的两层（组件 → DetailPane → 详情视图）。
  - `src/components/studio/workflow-editor/workflow-editor-topbar-config.test.ts` 的画布侧预览开关按「容器取动作 / 视图调动作」两层分别断言。
  - `src/components/ui/service-status-row.test.tsx` 的按钮组计数把已迁进 `ComfyuiControlViewParts.tsx` 的那一处算进来。
