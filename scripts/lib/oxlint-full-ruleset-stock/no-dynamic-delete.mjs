/**
 * 「全规则档」存量挂账 · `typescript/no-dynamic-delete`（ISSUE #6455）。
 *
 * B 批第一块把 63 处里的 53 处改成 `Reflect.deleteProperty(obj, key)`；余下 10 处全落在
 * **R5 收缩棘轮**文件里（>500 行，碰一次就得再缩 30 行）——它们与 `max-lines` 拆文件
 * 同一件事，留给 C 批一起做。名单是逐字路径，新增文件不继承豁免。
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "src/components/workshop/ShotStudio.tsx": 1,
  "src/components/workshop/VideoStudio.tsx": 1,
  "src/lib/comfyui/raw-overrides.ts": 1,
  "src/lib/workflow/workflow-param-mapping.ts": 1,
  "src/components/studio/workflow-editor/WorkflowStores.tsx": 2,
  "src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.ts": 1,
  "src/components/studio/workflow-library/WorkflowLibraryList.tsx": 2,
  "src/components/studio/workflow-library/hooks/use-workflow-actions.ts": 1,
};
