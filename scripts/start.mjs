#!/usr/bin/env node
// 生产启动入口：解析应用端口（.env 的 COMFYAPP_PORT，缺省按检出路径推导）
// 作为 Next.js 监听端口。
//
// 为什么需要它：`next start` 不认 COMFYAPP_PORT（只认 PORT），改端口那次
// （应用默认端口 3000 → 3100）之后，`pnpm start` 会回落到 Next 的默认 3000，
// 而 Playwright / tauri.conf 都按 3100 找服务 —— CI 的 E2E 因此长期起不来
// （「Timed out waiting 180000ms from config.webServer」）。
// 与 `scripts/dev.mjs` 对称：同一套端口解析（scripts/app-port.mjs）与监听地址解析
// （scripts/launcher-core/next-listen-host.mjs），保证「一处配置、两条链路一致」，
// 多份检出并行时也各得其所；缺省同样显式绑回环。
import { APP_PORT_ENV_KEY, resolveAppPortWithSource, resolveRepoRoot } from "./app-port.mjs";
import { applyPendingRestoreAtBoot } from "./db/db-backup-core.mjs";
import { spawnSchemaSync } from "./db/db-schema-state.mjs";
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
const { hostname } = resolveNextListenHost(scriptArgs());

// 显式 `-p` + PORT 双写：前者是 next 的权威参数，后者兜住其它读 PORT 的工具。
// 端口来源一并打印（与 dev.mjs 同口径，ISSUE #821）：两侧对不上时，
// 「是 .env 写的还是路径推出来的」决定了该改哪一处。
const resolved = resolveAppPortWithSource(root);
const fromPortEnv = process.env["PORT"];
const port = fromPortEnv ?? resolved.port;
const sourceLabel = fromPortEnv
  ? "环境变量 PORT"
  : {
      env: `.env 的 ${APP_PORT_ENV_KEY}`,
      derived: "按检出路径推导（3200~3999）",
      fallback: "兜底 3100（路径推导不可用）",
    }[resolved.source];
writeStdout(`[start.mjs] COMFYAPP_PORT=${port} host=${hostname}（来源：${sourceLabel}）\n`);
/* 显式非回环监听 ⇒ 把该 host 交给入口 Host 白名单（与 `dev.mjs` 同一口径）。 */
const allowedHost = allowedHostsEnvValue(hostname);
const hostWarning = nextListenWarning("[start.mjs]", hostname);
if (hostWarning) {
  process.stderr.write(`${hostWarning}\n`);
}

// 环境配置预检：失败就**在起 Next 之前**退出并给出可行动作。
// 放在这里的理由见 env-preflight.mjs —— 否则 Next 会先打印「✓ Ready」，
// 用户看到的是「起来了但报错」，而事实是端口无人监听。
exitIfEnvNotReady(root);

/* 撞槽预检（承接单 7189，与 `dev.mjs` 同口径）：端口上已有监听者就在起 Next
 * 之前说清楚并退 1；探测不可用一律放行（便利预检）。`PORT` 环境变量可能是
 * 非数字字符串 —— 不是合法端口时跳过预检，让原有链路自己报。 */
const numericPort = Number(port);
if (Number.isInteger(numericPort) && numericPort >= 1 && numericPort <= 65_535) {
  const collisionNotice = await portCollisionNotice({ port: numericPort, root });
  if (collisionNotice) {
    process.stderr.write(`[start.mjs] ✗ ${collisionNotice}\n`);
    process.exit(1);
  }
}

/* 待恢复的备份：同 `dev.mjs`，**必须**排在起 Next 之前（那时才满足「应用没在
 * 跑」）。空转是常态。 */
applyPendingRestoreAtBoot(root);

/* schema 自检 + **后台**同步（与 dev.mjs 同一出口，见 db-schema-state.mjs）：
 * 拉了含 schema 变更的代码之后不必记得跑 `pnpm db:push`；这里不等它，
 * 期间由页面自己说「正在同步」。 */
const schema = spawnSchemaSync(root);
if (!schema.started) {
  writeStdout(
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    `[start.mjs] ⚠ 无法后台核对数据库结构（${schema.reason ?? "原因未知"}）——` +
      "必要时手动跑：pnpm db:push\n",
  );
}

/* **这里刻意用 `next start`，不换 `.next/standalone/server.js`**（ISSUE #1977 第十一处）。
 *
 * 有过一次改动把它换成 standalone 入口，依据是启动时这句输出：
 *
 *   `"next start" does not work with "output: standalone" configuration.`
 *
 * 那是一句 **`⚠` 警告，不是拒绝** —— 实测 `next start` 照常起（`✓ Ready in 119ms`）、
 * 静态资源 200、`/api/health` 报 `db: "up"`。而换成 standalone 入口之后 E2E
 * **几乎全档红**，因为**仓库检出里的 standalone 载荷是不完整的**（它只由
 * `build-desktop.mjs` 组装成可分发的形态）：
 *
 *   · `.next/standalone/.next/static` **不存在** —— 页面 HTML 照出（SSR），而
 *     `/_next/static/chunks/*` 全 404、MIME 是 `text/plain`，脚本与样式被浏览器拒绝
 *     执行 ⇒ **整个前端不 hydrate**，交互类断言全部 5s 超时；
 *   · `server.js` 启动即 `chdir(__dirname)`，于是 `DATABASE_URL` 的 `./db.sqlite`
 *     落到 `.next/standalone/db.sqlite` —— 一个**空库**，而 23 张表在检出根
 *     （`pnpm db:push` / `dev.mjs` / CI 的建库那一步建的）。现场是
 *     `/api/health` 报 `db: "empty"`。
 *
 * 所以「谁在起这份产物」这件事在**仓库检出**里只有 `next start` 一个正确取值；
 * standalone 入口是**桌包链**的事（`standalone-runtime.mjs`，那边有完整载荷、
 * 静态资源与数据锚点都由它自己给）。 */
// next bin 直启（ISSUE #4155，与 dev.mjs 同一口径）：server 链不经 pnpm ——
// `pnpm exec` 那一跳是 Windows shim 冷启，且会把「shim 形态坏了」这个失败类带进
// 服务链。bin 路径经 next-bin.mjs 一处解析，不写死 pnpm-layout 里的落点。
const nextBin = resolveNextBin(root);
if (!nextBin) {
  process.stderr.write(
    "[start.mjs] ✗ 解析不到 next 的可执行入口（依赖没装好、被清空或损坏）。\n" +
      "[start.mjs]   先跑 `pnpm install` 补齐依赖再启动；解析判据见 scripts/launcher-core/next-bin.mjs。\n",
  );
  process.exit(1);
}
const nextArgs = buildNextListenArgs({ mode: "start", port, hostname });

/* 执行器宿主（P3 §5：`COMFY_EXECUTOR=host` 时**必须**有人起它）。
 *
 * 为什么这条链路也要有（它是本文件此前的缺口，也是 e2e CI 档全红的根因）：
 * host 模式下行会被写成 `claimedBy='host'`，而只有宿主会去领它——inline 那一侧
 * 的回收器刻意不跨片误杀（ISSUE #1204）。于是「本入口不起宿主」的现场是
 * **两条 @critical 主链路用例各超时 60s 全红**，而报错话术在说「下游替身没应答」
 * （Playwright 的 CI 档 webServer 跑的就是 `pnpm start`，见 playwright.config.ts）。
 *
 * `dev-launcher.mjs` 的编排 6.5 步与 `standalone-runtime.mjs` 的桌包链都有这一步，
 * 三处共用 `maybeSpawnExecutorHost()` 一份实现（§12.18 / §12.12：不许三处各写一遍）。
 *
 * 位置在起 Next **之前**：宿主自己会按节拍去领行，谁先起来都能收敛，但排在前面
 * 能让「宿主的 boot / inject-ok」先落进 services 日志——e2e 现场排查时那两行与
 * Next 的启动行在时间上可比。 */
maybeSpawnExecutorHost({
  root,
  runTimestamp: runStamp(),
  logLine: (message, _level = "INFO") => writeStdout(`[start.mjs] ${message}\n`),
  // _level 是接口形态的占位（调用方按级别挑通道时才有用）：本入口的通道是
  // stdout，不区分级别 —— 下划线前缀 = core no-unused-vars 的 argsIgnorePattern。
});

// 与 dev.mjs 同一口径：起服务前先回显真正要跑的那条命令行。
echoCommandLine(process.execPath, [nextBin, ...nextArgs]);
// **刻意不给 timeout（#4679 唯一豁免档之一）**：这里起的就是长驻 Next server 本体
// （standalone / e2e webServer），本进程的生命周期 = 服务的生命周期；`runCommand`
// 显式传 `timeoutMs: 0` 即不设墙钟，有限预算都会在到点时砍掉正在服务的 server。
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
if (result.error) {
  const spawnError = /** @type {NodeJS.ErrnoException} */ (result.error);
  process.stderr.write(
    `[start.mjs] ✗ 起 next 失败（${spawnError.code ?? "UNKNOWN"}）：${spawnError.message}\n` +
      `[start.mjs]   实际命令：${formatCommandLine(process.execPath, [nextBin, ...nextArgs])}\n`,
  );
  process.exit(1);
}
process.exit(result.status ?? 1);
