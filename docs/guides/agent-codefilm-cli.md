# 代码成片 CLI（`agent:codefilm`）使用指南

> `pnpm agent:codefilm`（随包入口 `node scripts/platform/agent-codefilm.mjs`）是代码成片
> （合同即代码的确定性成片层）的命令行入口：对运行中的应用调 `codeFilm.*` tRPC 机器面，
> 与服务端 MCP 工具共用同一套服务端函数，不在本机跑 Blender / ffmpeg。

## 1. 常用流程

```bash
# 1) 从剧本文本生成合同（LLM 编译 + 有界 QA 修复）
pnpm agent:codefilm generate --script-file script.md --title "样片"

# 2) 静态校验合同
pnpm agent:codefilm validate --contract-file contract.json

# 3) 启动逐镜渲染；立即返回 filmId 与各镜 renderId
pnpm agent:codefilm start --contract-file contract.json --title "样片"

# 4) 等渲染 + 合成走到终态，打印 finalVideo（mp4 地址）、path（磁盘路径）与各镜采用版本
pnpm agent:codefilm status --film <filmId> --wait

# 5) 只查一次当前进度（不等待）
pnpm agent:codefilm status --film <filmId>

# 6) 取成片地址与各镜采用版本（含 fallback / adoptedAt）
pnpm agent:codefilm result --film <filmId>

# 7) 取消
pnpm agent:codefilm cancel --film <filmId>
pnpm agent:codefilm cancel --render <renderId>

# 8) 复跑 / 重渲已有成片
pnpm agent:codefilm start --film <filmId>
```

`--wait` 会按 `--timeout` 预算持续轮询（默认 30 分钟）；每次请求最多等 `--wait-seconds`
（默认 50、上限 60）。等待到上限仍返回 `pending` 时退出码为 `3`，再跑一次同样的命令即可续等；
真实渲染 / 合成失败退出码为 `1`，回包里带 `error`。

## 2. 选项

| 选项              | 作用                                                       |
| ----------------- | ---------------------------------------------------------- |
| `--contract-file` | 制片合同 JSON 文件（`start` / `validate`）                 |
| `--script-file`   | 剧本文本文件（`generate`）                                 |
| `--film`          | 成片 id；`status` / `result` 必填，`start` / `cancel` 可用 |
| `--render`        | 单次渲染 id（`cancel`，与 `--film` 二选一）                |
| `--title`         | 标题（`start` / `generate`）                               |
| `--tone`          | 生成合同基调（`generate`）                                 |
| `--target-shots`  | 生成合同的目标镜头数（`generate`）                         |
| `--project`       | 关联的统一项目 id（`proj_*`，`start`）                     |
| `--wait`          | `status` 持续轮询到终态（受 `--timeout` 约束）             |
| `--wait-seconds`  | 单次有界等待秒数（1–60；给了即视为等待，可单次调用）       |
| `--timeout`       | `--wait` 的总等待预算（毫秒，默认 1800000）                |
| `--url`           | 应用地址（默认走 `scripts/app-port.mjs` 端口解析链）       |
| `--json`          | 输出 JSON；失败时也向 stdout 输出 `{ok:false,code,error}`  |
| `--dry-run`       | 只打印将发出的 HTTP 调用，不发网络                         |
| `--help` / `-h`   | 打印帮助                                                   |

## 3. 退出码

| 码   | 含义                                                                  |
| ---- | --------------------------------------------------------------------- |
| `0`  | 成功（`succeeded` / 校验通过 / 生成成功 / 已取消等）                  |
| `1`  | 失败 / 请求失败（HTTP 非 2xx、连接失败、服务端错误）                  |
| `2`  | 用法错误（缺子命令 / 缺参数 / 文件读不到）                            |
| `3`  | `pending` / 超时（未完成，可再次调用继续等）                          |
| `12` | `cancelled`：渲染已取消                                               |
| `13` | `schema_stale` / `schema_not_ready`：库结构未就绪，需人工同步后再发起 |

`start` 发起前只读一次 `GET /api/schema`：`stale` / `missing` / `syncing` 时不发
`codeFilm.startRender`，直接退出码 `13` 并在 stderr 说明「到界面底部状态栏点立即同步」与读数。

## 4. 与 MCP / tRPC 的对应

| CLI                            | MCP 工具                     | 服务端落点                  |
| ------------------------------ | ---------------------------- | --------------------------- |
| `agent:codefilm validate`      | `codefilm_validate_contract` | `codeFilm.validate`         |
| `agent:codefilm generate`      | `codefilm_generate_contract` | `codeFilm.generate`         |
| `agent:codefilm start`         | `codefilm_start_render`      | `codeFilm.startRender`      |
| `agent:codefilm status --wait` | `codefilm_get_status`        | `codeFilm.renderStatus`     |
| `agent:codefilm cancel`        | `codefilm_cancel`            | `codeFilm.cancelFilmRender` |
| `agent:codefilm result`        | `codefilm_get_film`          | `codeFilm.filmResult`       |

完整 MCP 工具面见 [工坊 MCP 支持](../workshop-mcp.md)。
