#!/usr/bin/env node
// 统一的 dev server 启动入口：解析应用端口（.env 的 COMFYAPP_PORT，缺省按
// 检出路径推导，见 scripts/app-port.mjs）作为 Next.js dev 端口。
//
// 两条调用链都经本脚本，端口解析只此一处（launch-and-build.md §1.1）：
//   - `pnpm dev`（开发者 / Linux / CI，不依赖任何 .ps1）
//   - tauri.conf.json 的 beforeDevCommand（`pnpm tauri dev`）
// Windows 双击链路（dev-launcher.ps1）会显式传 `-p <port> -H 127.0.0.1`，
// 此时以命令行参数为准（见下方 parseArgs）——启动器已经算过端口，重算一遍
// 只会制造两个事实源。
//
// 「pnpm dev 也要经这里」的原因是端口契约：裸 `next dev` 会用 Next 的默认
// 3000，而 .env / 路径推导 / Playwright / 启动器全都按解析出的端口（缺省
// 3200..3999 区间）找服务 —— 两边不一致时表现为「服务起来了但连不上」。
// `pnpm start` 已因同类问题修过（scripts/start.mjs），这里补齐 dev 一侧。
// 监听地址缺省显式绑回环（`-H 127.0.0.1`）；`/api/mcp` 等写端点无鉴权，
// 仅显式传非回环 `-H/--hostname` 时放行并打印风险提示。
import { APP_PORT_ENV_KEY, resolveAppPortWithSource, resolveRepoRoot } from "./app-port.mjs";
import { applyPendingRestoreAtBoot } from "./db/db-backup-core.mjs";
import { spawnSchemaSync, SKIP_SCHEMA_SYNC_ENV } from "./db/db-schema-state.mjs";
import { exitIfEnvNotReady } from "./devtools/env-preflight.mjs";
import { echoCommandLine, formatCommandLine } from "./launcher-core/command-echo.mjs";
import { maybeSpawnExecutorHost } from "./launcher-core/executor-host-spawn.mjs";
import { runStamp } from "./launcher-core/log.mjs";
import { resolveNextBin } from "./launcher-core/next-bin.mjs";
import {
  ALLOWED_HOSTS_ENV,
  allowedHostsEnvValue,
  buildNextListenArgs,
  LISTEN_HOST_ENV_KEY,
  nextListenWarning,
  resolveNextListenHost,
} from "./launcher-core/next-listen-host.mjs";
import { portCollisionNotice } from "./launcher-core/port-collision.mjs";
import { scriptArgs } from "./lib/cli.mjs";
import { writeStdout } from "./lib/gate.mjs";
import { runCommand } from "./lib/proc.mjs";

const root = resolveRepoRoot();

/** 端口来源的可读标签（与 app-port.mjs 的 resolveAppPortWithSource 一一对应）。 */
const PORT_SOURCE_LABEL = {
  env: `.env 的 ${APP_PORT_ENV_KEY}`,
  derived: "按检出路径推导（3200~3999）",
  fallback: "兜底 3100（路径推导不可用）",
};

/** 解析透传端口参数：`-p/--port` 覆盖端口；监听地址由 `next-listen-host.mjs` 统一解析。
 *
 * @param {string[]} argv
 * @returns {{ port: string | null }}
 */
function parseArgs(argv) {
  let port = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    /* `noUncheckedIndexedAccess` 之下按下标取到的是 `string | undefined`；
     * `i < argv.length` 已保证这一格有值，守卫只把这件事写给类型检查器看。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (a === undefined) {
      continue;
    }
    if (a === "-p" || a === "--port") {
      port = argv[i + 1] ?? port;
    } else if (a.startsWith("--port=")) {
      port = a.slice("--port=".length);
    }
  }
  return { port };
}

const argv = scriptArgs();
const { port: portArg } = parseArgs(argv);
const { hostname } = resolveNextListenHost(argv);
// 命令行显式端口优先（启动器已经算好）；否则走 .env → 路径推导 → 兜底。
const parsed = Number.parseInt(portArg ?? "", 10);
const explicit = Number.isInteger(parsed) && parsed >= 1 && parsed <= 65_535;
const resolved = resolveAppPortWithSource(root);
const port = explicit ? parsed : resolved.port;
// 端口来源一并打印：与壳「两侧读同一处」的判据就是这个值（ISSUE #821）。
// 只给数字的日志在「dev server 在 3100、壳在等 3809」时归不了因 —— 一眼看不出
// 是 .env 写的还是路径推出来的，而这两种情况的修法完全不同。
const sourceLabel = explicit ? "命令行 -p/--port" : PORT_SOURCE_LABEL[resolved.source];
writeStdout(`[dev.mjs] COMFYAPP_PORT=${port} host=${hostname}（来源：${sourceLabel}）\n`);
/* 显式非回环监听 ⇒ 把该 host 交给入口 Host 白名单（`COMFYAPP_ALLOWED_HOSTS`）：
 * 否则「用户自己指定要绑的地址」会被自家入口闸 403。通配地址不写（不是一个可判等的
 * Host 名，那种形态由使用者在 .env 里列真正的地址）。 */
const allowedHost = allowedHostsEnvValue(hostname);
const hostWarning = nextListenWarning("[dev.mjs]", hostname);
if (hostWarning) {
  process.stderr.write(`${hostWarning}\n`);
}

// 「两侧读同一处」的自检（ISSUE #821）：端口**允许**来自命令行（启动器算过再传），
// 但命令行若与进程环境给出的 COMFYAPP_PORT 不一致，那就是有人算了两遍而口径不同 ——
// 这正是壳 3809 / dev server 3100 那类「永远对不上」的来源。不阻断启动（命令行是
// 权威入口），但必须说出来，否则用户只能看到一个连不上的端口。
const envPort = Number.parseInt(process.env[APP_PORT_ENV_KEY] ?? "", 10);
if (
  explicit &&
  Number.isInteger(envPort) &&
  envPort >= 1 &&
  envPort <= 65_535 &&
  envPort !== port
) {
  process.stderr.write(
    `[dev.mjs] ⚠ 环境变量 ${APP_PORT_ENV_KEY}=${envPort} 与本次实际监听端口 ${port} 不一致：\n` +
      "[dev.mjs]   命令行的 -p/--port 优先，本次以它为准；但请确认调用方算端口的口径\n" +
      `[dev.mjs]   与 scripts/app-port.mjs 一致（.env 的 ${APP_PORT_ENV_KEY} → 路径推导 → 兜底 3100）。\n`,
  );
}

/* 观察期提示（#6309）：Turbopack dev 持久缓存在 16.5 观察期**默认开启**，
 * `COMFY_TURBOPACK_DEV_CACHE=0` 才关。开启时 16.5 的自动磁盘缓存清理才有对象；
 * 但 #3559 / 上游 #100267 的整页重载循环仍未确认修复，所以每次启动都要让人看见
 * 「这一档现在开着、出问题怎么回退 / 上报」——用户看到的是「界面自己在刷」而不是
 * 一条报错，没人会回头翻启动日志找开关。 */
if (process.env["COMFY_TURBOPACK_DEV_CACHE"] !== "0") {
  process.stderr.write(
    "[dev.mjs] Turbopack dev 持久缓存默认开启（#6309 观察期；16.5 自动磁盘缓存清理依赖它）：\n" +
      "[dev.mjs]   若界面开始整页反复重载（约每 2 秒一次、console 无报错）：\n" +
      "[dev.mjs]   `pnpm dev:cache:report --post` 上报到 ISSUE #6309；临时关闭用 `COMFY_TURBOPACK_DEV_CACHE=0 pnpm dev`。\n",
  );
}

// 环境配置预检：失败就**在起 Next 之前**退出并给出可行动作。
// 放在这里的理由见 env-preflight.mjs —— 否则 Next 会先打印「✓ Ready」，
// 用户看到的是「起来了但报错」，而事实是端口无人监听。
exitIfEnvNotReady(root);

/* 撞槽预检（承接单 7189）：800 槽路径哈希撞上时端口上已经有监听者 —— 另一份
 * 检出的应用服务 / 另一个 Next 服务 / 本检出上一次留下的服务。在起 Next 之前
 * 说清楚并退 1，别让 Next 报一句 EADDRINUSE 或顺延到邻位让就绪探测命中别家。
 * 探测不可用一律放行（便利预检；编排器那一路的 fail-closed 口径不在这里）。 */
const collisionNotice = await portCollisionNotice({ port, root });
if (collisionNotice) {
  process.stderr.write(`[dev.mjs] ✗ ${collisionNotice}\n`);
  process.exit(1);
}

/* 待恢复的备份：**必须在这里换文件**（Next 起来之前）。运行期有多个进程持有
 * 这个库，运行期覆盖 `db.sqlite` 等于在别人握着句柄时换掉文件（见
 * `db-backup-core.mjs` 的「恢复」一节）。本步空转是常态（绝大多数启动没有标记）。 */
applyPendingRestoreAtBoot(root);

/* schema 自检 + **后台**同步：拉了含 schema 变更的代码之后不必记得跑
 * `pnpm db:push`（判据、自动做到哪一步为止见 db-schema-state.mjs）。
 *
 * 这里**不等它**——drizzle 一轮约 17 秒、同步一次 15~30 秒，等它等于「先同步、
 * 再起 Next」，用户要盯着空窗等半分钟才看到页面。等待时间还给用户，期间由页面
 * 自己说「正在同步，稍候刷新」（`GET /api/schema` + 状态栏）。 */
/* 编排器（dev-launcher.mjs）已经起过一份 schema 同步并把这个变量传进来：
 * 再跑一次就是两份 15~30s 的 drizzle 并发写同一个 db.sqlite。独立 `pnpm dev`
 * （没有编排器）时该变量不存在，仍走自己的同步。 */
if (process.env[SKIP_SCHEMA_SYNC_ENV] === "1") {
  writeStdout(
    "[dev.mjs] 数据库结构同步由启动编排器负责，这里跳过（避免两份 drizzle 并发写同一个库）。\n",
  );
} else {
  const schema = spawnSchemaSync(root);
  if (!schema.started) {
    writeStdout(
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `[dev.mjs] ⚠ 无法后台核对数据库结构（${schema.reason ?? "原因未知"}）——` +
        "必要时手动跑：pnpm db:push\n",
    );
  }
}

/* 执行器宿主（P3 §5：`COMFY_EXECUTOR=host` 时**必须**有人起它）。
 *
 * host 模式下行会被写成 `claimedBy='host'`，而只有宿主会去领它——inline 那一侧
 * 的回收器刻意不跨片误杀（ISSUE #1204）。于是「本入口不起宿主」的现场是
 * **任务永远停在队列、没有任何失败出口**（行上只有一句「⏳ 等待…」）。
 *
 * 本入口此前是三个裸启动入口里最后一个缺口：`start.mjs` 已接线（ISSUE #1767），
 * 而 `pnpm dev` / `tauri dev`（`beforeDevCommand` 就是本脚本）走的是这里，它们
 * 都不经 `dev-launcher.mjs` 的编排 6.5 步。三处共用
 * `maybeSpawnExecutorHost()` 一份实现（§12.18 / §12.12：不许三处各写一遍）。
 *
 * 位置在起 Next **之前**：宿主自己按节拍去领行，谁先起来都能收敛，但排在前面能让
 * 「宿主的 boot / inject-ok」先落进 services 日志——排查时那两行与 Next 的启动行
 * 在时间上可比。 */
maybeSpawnExecutorHost({
  root,
  runTimestamp: runStamp(),
  logLine: (message) => writeStdout(`[dev.mjs] ${message}\n`),
});

// next bin 直启（ISSUE #4155）：server 链不经 pnpm —— `pnpm exec` 那一跳是 Windows
// shim 冷启（实测 1~1.5s），且会把「shim 形态坏了」（ISSUE #576 家族）这个失败类带进
// 服务链。node 是本进程自己的运行时（`process.execPath`，整条链上最可靠的形态），
// bin 路径经 next-bin.mjs 一处解析，不写死 pnpm-layout 里的落点。
// pnpm 形态判据（shell.mjs）继续管**真正用 pnpm 的地方**（install / db-push / 探测）。
const nextBin = resolveNextBin(root);
if (!nextBin) {
  process.stderr.write(
    "[dev.mjs] ✗ 解析不到 next 的可执行入口（依赖没装好、被清空或损坏）。\n" +
      "[dev.mjs]   先跑 `pnpm install` 补齐依赖再启动；解析判据见 scripts/launcher-core/next-bin.mjs。\n",
  );
  process.exit(1);
}
// 监听地址一律显式传 `-H`：缺省回环，既不把无鉴权写端点暴露到局域网，也避免
// Windows 上不固定 127.0.0.1 时被解析到 ::1（IPv6）导致按 127.0.0.1 的健康检查失败。
const nextArgs = buildNextListenArgs({ mode: "dev", port, hostname });

// 起服务之前先回显命令行：dev server 一起就接管终端输出，之后看不出跑的是哪条
// （`>>> ` 与门禁脚本同一口径，一次运行的日志里 grep 得到全部命令行）。
echoCommandLine(process.execPath, [nextBin, ...nextArgs]);

// Next.js dev 读取 PORT 环境变量；显式透传给 next dev 子进程
// **刻意不给 timeout（#4679 唯一豁免档之一）**：这里起的就是长驻 dev server 本体，
// 本进程的生命周期 = 服务的生命周期；`runCommand` 显式传 `timeoutMs: 0` 即不设墙钟，
// 任何有限预算都会在到点时砍掉正在服务的 Next。
const result = runCommand(process.execPath, [nextBin, ...nextArgs], {
  stdio: "inherit",
  timeoutMs: 0,
  echo: false,
  env: {
    ...process.env,
    PORT: String(port),
    /* 实际监听地址随进程环境交给 Next：应用内控制台的准入判据是「是不是只绑在回环上」，
     * 而这个事实只有启动链路知道（`Host` / `Origin` 是客户端自报的，可被伪造）。 */
    [LISTEN_HOST_ENV_KEY]: hostname,
    /* 显式非回环监听的 host 同时交给入口 Host 白名单（回环与通配地址不写，见
     * `allowedHostsEnvValue`）：否则「自己指定的监听地址」会被自家入口闸 403。 */
    ...(allowedHost === null ? {} : { [ALLOWED_HOSTS_ENV]: allowedHost }),
  },
});
// 命令**没起来**（EACCES / EINVAL / ENOENT）时 status 为 null，必须与「跑完但
// 非零退出」分开报：前者 stderr 通常是空的，只给退出码等于没说原因。
if (result.error) {
  /* `spawnSync` 的 `error` 声明是 `Error`，而系统级失败带的是 `ErrnoException`
   * （`code` 就是那一句「为什么起不来」的全部内容）。 */
  const spawnError = /** @type {NodeJS.ErrnoException} */ (result.error);
  process.stderr.write(
    `[dev.mjs] ✗ 起 next 失败（${spawnError.code ?? "UNKNOWN"}）：${spawnError.message}\n` +
      `[dev.mjs]   实际命令：${formatCommandLine(process.execPath, [nextBin, ...nextArgs])}\n`,
  );
  process.exit(1);
}
if (result.status === null) {
  process.stderr.write("[dev.mjs] ✗ next 进程未正常结束（可能被信号终止），无退出码可报。\n");
  process.exit(1);
}
process.exit(result.status);
