// ── 工坊本地数据根（应用数据目录契约）────────────────────────────────
// 「哪一类数据存在哪儿」的登记见 ~/lib/data-location/data-locations；
// 本模块只解析「根在哪」，把应用同一份数据目录口径收在一处，供 Next 服务端
// 与 MCP 纯 Node 宿主（stdio / HTTP）共用，不带 server-only / ~/env。
// 口径与 standalone 启动器（scripts/launcher-core/app-data-dir.mjs）及日志根
// （~/lib/log/log-paths）一致：COMFY_APP_DATA_DIR 优先，否则 <应用根>/data。
import path from "node:path";

/**
 * 工坊数据根目录：显式 `COMFY_APP_DATA_DIR` 优先，否则 `<cwd>/data`。
 *
 * MCP 入口启动时已把 cwd 校准到入口所属检出根（见 tools/workshop-mcp-*.ts），
 * 所以两份检出并行时各归各的 `data/`，不随外部客户端传入的 cwd 漂移；
 * standalone 下启动器注入 `COMFY_APP_DATA_DIR`，落点与界面/日志同一处。
 *
 * @param {string} [cwd] 应用根目录，默认当前进程 cwd
 * @returns {string} 数据根绝对路径
 */
export function workshopDataRoot(cwd: string = process.cwd()): string {
  const override = process.env["COMFY_APP_DATA_DIR"];
  if (override !== undefined && override !== "") {
    return path.resolve(override);
  }
  return path.join(cwd, "data");
}

/** 工坊数据目录下的子路径（唯一拼法，禁止各处再拼 `process.cwd()/data/...`）。 */
export function workshopDataPath(...segments: Array<string>): string {
  return path.join(workshopDataRoot(), ...segments);
}
