"use client";

// 侧栏 · 入口（#6471 按职责拆成五份后，这里只做转出）：契约 / Provider / 框架件 /
// 分组 / 菜单件。消费方的 `~/components/ui/sidebar` 路径与出口名零改动。

export * from "./sidebar-context";
export * from "./sidebar-provider";
export * from "./sidebar-frame";
export * from "./sidebar-group";
export * from "./sidebar-menu";
