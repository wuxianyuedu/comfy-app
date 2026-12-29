## Fixed

- **模型适配：错误条按失败来源重试**：保存失败消息带 `retry: "save"`、保存为官方预制失败带
  `retry: "saveOfficial"`；`ModelAdaptersMessageBlock` 按来源调用对应动作，官方写入失败时
  显示「重试写入官方预制」，不再误调普通保存写 DB。
