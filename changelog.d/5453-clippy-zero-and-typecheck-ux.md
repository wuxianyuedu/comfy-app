## Changed

- Rust 壳的 clippy 从「读数档」翻到 **`-D warnings` 硬闸**（ISSUE #5453，承 #5422）：
  23 条警告清零 —— release-only 使用者（日志轮转 / standalone 回退 / 启动模式等）
  按档位加 `cfg_attr(debug_assertions, allow(dead_code))` 并在注释里写明使用点；
  两处未接线实现（Rust 侧 sidecar 退出记录写入器、第二档 sidecar 存活探测）与其
  单测删除（Node 侧 `app-service-exit` 是权威写方）；其余为 doc 缩进 / 冗余 import /
  needless borrow / struct 初始化等机械修复。
- `check-scripts-typecheck` 失败时直出前 20 条 `文件(行,列): error TSxxxx` 诊断
  （ISSUE #5483）：此前只报「新增 N 处」，要再手跑一次 tsc 才知道改哪一行。
