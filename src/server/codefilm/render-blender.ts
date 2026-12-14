/** 代码成片 Blender 执行器的 **Next 侧入口**：只负责 `server-only` 声明，实现全在
 *  `./render-blender-core`（纯 Node 可 import，真机冒烟脚本走它）。 */
import "server-only";

export * from "./render-blender-core";
