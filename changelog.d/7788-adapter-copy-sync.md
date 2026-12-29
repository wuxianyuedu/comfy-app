fix(workshop): 模型适配复制到其他模型后失效目标查询并清理缓存

- 复制弹窗说明同模型仅改草稿、跨模型立即写入目标存档；源模型 dirty 或目标模型有缓存未保存草稿时给出覆盖提示
- 跨模型复制成功后调用 invalidateAdapters：清除目标模型 draftCache / baselineCache，并失效目标详情与概览查询
- 补控制器与视图用例

对应单：#7788
