// ComfyUI 运行态快照：给设置页 / 状态「更及时、更准」的判据。
//
// 背景（ISSUE #339）：外部（Comfy 桌面版、自己的终端）已经拉起 ComfyUI，
// 设置页却仍显示「未运行」，或打开页面要等十几秒才跳到「运行中」。
// 根因有三处，都在「拿事实」的这一步：
//   ① 判据过重：只认 `resolveComfyBase()` 那条链——comfyuiPath 配错 / 指向
//      venv 启动器时 `main.py` 命令行匹配必然落空（Comfy Desktop 的
//      standalone-env 用 `uv` 启动，命令行里没有 `main.py`），此前的实现
//      直接抛「Configured instance is not running」，外部实例明明在跑也报未运行；
//   ② 探测无缓存：状态查询每次都重新付一遍 PowerShell 进程表查询 + 6 次
//      端口扫描，叠加 tRPC 批处理时能慢到数秒，状态行先渲染「未运行」再跳；
//   ③ 缓存不失效：`client.ts` 里 `resolvedBase` 记住一次结果就永不复查，
//      外部实例新起来后仍然沿用旧结论。
//
// 本模块把这些收敛成一次「进程级快照」：
//   - 事实来自 OS 进程表（该跑 ComfyUI 的解释器进程有没有活着），不要求
//     必须先 HTTP 探测成功——外部实例刚起来、模型还没加载完时也能立刻判「在跑」；
//   - 结果带短 TTL 缓存 + 在途去重（single-flight）：连点刷新 / tRPC 批处理里的
//     并发查询只走一次 IO，冷缓存也能秒回；
//   - 命中后不动 `resolvedBase`（不污染其它链路），只把「这份快照认得哪个
//     实例」记下来，供打开界面 / 诊断用。
//
// 与 `probeComfyUi`（lifecycle）的分工：那个是「能不能立刻用它」的严格判据
// （HTTP 必须通），本模块是「进程在不在」的快速判据。设置页两者都看。
//
// 判据链（任一级命中即「在跑」，逐级放宽）：
//   ① bound 子进程（本进程亲手拉起，PID 直接可信）；
//   ② 配置路径的 main.py（进程命令行匹配）；
//   ③ setup 登记的启动器 / 配置路径的解释器候选；
//   ④ 环境反查：`standalone-env\pyvenv.cfg` 的 home/executable 与 uv 托管
//      目录下的解释器（Comfy Desktop 由 uv 起、解释器常不在实例根，
//      见 env-python.ts）。

import { errorText } from "~/lib/error-message";
// §18.4 三选一：本模块走第三类（P3 迁移第 1 期·lib 层地基批·汇聚点）。
// 静态依赖——`~/lib/error-message` / `fs` / `path` /
// `../app-settings/app-settings.server`（`.server` 后缀、内部无 server-only） /
// `../endpoints` / `./launch-path` / `./instance-kind` / `./proc-detect` /
// `./probe` / `./env-python` /
// `~/lib/core/logger`（经 `app-runtime-log` #1075 + `log-paths` #1074 通链）
// —— 在前 8 批 comfyui 与 lib 层地基批完成之后**全部**纯 Node 可加载。
// 登记进 `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
import { clearSweepNegative } from "./sweep-negative-cache";
import { logger } from "~/lib/core/logger";

import {
  COMFY_SNAPSHOT_TTL_MS,
  COMFY_UNBOUND_PORT_TTL_MS,
  type ComfyRuntimeSnapshot,
  type SnapshotGlobal,
} from "./status-types";
import { emptySnapshot, snapshotOnce } from "./status-probe";

let globalSt = (globalThis as typeof globalThis & { comfyRuntimeSnapshotV1?: SnapshotGlobal })
  .comfyRuntimeSnapshotV1;
globalSt ??= {};
const st: SnapshotGlobal = globalSt;

/** 该快照是否属于「正在启动」：进程在跑、但监听端口还没出现。
 *  这种结论到期极快（见 COMFY_UNBOUND_PORT_TTL_MS），否则会把状态行按在
 *  「启动中」上不动。 */
function isUnboundPortSnapshot(snap: ComfyRuntimeSnapshot): boolean {
  return snap.running && snap.port === null;
}

/** 该快照在 `now` 时刻是否已过有效期。 */
function isStale(snap: ComfyRuntimeSnapshot, at: number, now: number): boolean {
  const ttl = isUnboundPortSnapshot(snap) ? COMFY_UNBOUND_PORT_TTL_MS : COMFY_SNAPSHOT_TTL_MS;
  return now - at >= ttl;
}

/**
 * 取一份 ComfyUI 运行态快照（带 TTL 缓存 + 在途去重）。
 *
 * 语义：`running` 表示「有 ComfyUI 进程活着」，不表示「HTTP 已经能应答」。
 * 「能不能用」仍由 `probeComfyUi()` 判定，两者在设置页合起来显示
 * 「运行中 / 启动中（进程在、接口未就绪）/ 未运行」。
 *
 * `force` = 「我不要任何二手答案」：TTL 缓存与在途去重**两条**都跳过。现有两处
 * 调用者都是这个动机：`lifecycle` 判到「进程在、端口未绑定」（唯一会自动翻页的
 * 结论）时当场复核，以及台账里那条「动作后必须重新取事实」的路径 —— 两者都在
 * 「几秒前、甚至动作之前发出的那份结论可以直接相反」的时机上。
 */
export async function getComfyRuntimeSnapshot(
  opts: { force?: boolean } = {},
): Promise<ComfyRuntimeSnapshot> {
  const now = Date.now();
  if (
    opts.force !== true &&
    st.cached !== undefined &&
    !isStale(st.cached.snap, st.cached.at, now)
  ) {
    return st.cached.snap;
  }
  /* 在途去重只在**非强制**那一档生效：`st.inflight` 回答的是「上一个问的人问的那件事」，
   * 而它可能是动作之前发出的 —— 用户点了启动、查状态、再点一次刷新，
   * 拿到的仍是启动前那一问（`force` 的口径见函数文档）。 */
  if (opts.force !== true && st.inflight !== undefined) {
    return st.inflight;
  }
  const task = snapshotOnce(opts.force === undefined ? {} : { force: opts.force })
    .catch((error: unknown) => {
      logger.warn(`[comfyui] ${errorText(error, "运行态快照失败")}`);
      // 探测异常不能报成「未运行」：标 unverified 让调用方退回 HTTP 判据。
      return { ...emptySnapshot(), unverified: true };
    })
    .then((snap) => {
      /* 实例又在了：「查无实例」的黏滞当即作废——负面结论在「知道它在跑」的
       * 这一刻天然过期，之后的进程树变化要靠新的扫描回答（#4195）。 */
      if (snap.running) {
        clearSweepNegative();
      }
      /* 迟到的旧结论不许覆盖或清掉更新的那次在途（见 `resetComfyRuntimeSnapshot`）。
       * 一份慢查询完全可能与一次 reset + 重查交错：后者先回来、写好了新缓存，
       * 前者随后落地 —— 若不比对身份，它既会把旧事实写回缓存，也会把
       * `st.inflight` 清成 undefined，让「启动后立刻查两次」的第二次又白跑一趟 IO。 */
      if (st.inflight === task) {
        st.cached = { at: Date.now(), snap };
        st.inflight = undefined;
      }
      return snap;
    });
  st.inflight = task;
  return task;
}

/** 丢掉快照缓存：用户刚做过启动/关闭动作，下一问必须重新取事实。
 *
 *  同时**作废在途查询**（`st.inflight = undefined`）：只清缓存的写法挡不住
 *  「进程表查询正好是动作之前发出的、随后才落地」那条路径 —— 它的 `then` 与
 *  这里的置空交错后仍然认为自己是当前那次，于是把动作前的旧结论写回缓存，调用方
 *  （启动 / 关闭动作后的那次 `refetch`）拿到的仍是「未运行」/「仍在运行」。
 *  置空后那份旧结果只返回给当初的调用者，不再影响缓存；下一次查询必然重新取事实。 */
export function resetComfyRuntimeSnapshot(): void {
  st.cached = undefined;
  st.inflight = undefined;
  /* 进程树事实即将变化（启动 / 关闭 / 配置保存 / 会话结束）：「确认查无实例」
   * 的短窗黏滞一并作废——否则刚点完启动的那一拍还会沿用动作前的扫描结论
   * （ISSUE #4195）。 */
  clearSweepNegative();
}

/* #6444 拆件：两份原样再导出。 */
export * from "./status-types";
export * from "./status-probe";
