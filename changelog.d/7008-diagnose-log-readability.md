## Changed

- pnpm ship --diagnose 的 CNB 失败日志摘要会清理 ANSI 控制符并截断超长行，提升失败行/尾部可读性（行号语义不变）。
