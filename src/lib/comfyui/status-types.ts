// ComfyUI 运行态快照：类型、常量与全局声明（#6444 从 status.ts 拆出，叶子件）。
// 探测层（status-probe）与快照入口（status）都从这份取，方向单一无环。
export type ComfyRuntimeSnapshot = {
  /** 命中进程的命令行原文（展示「当前实例由什么命令启动」用，不参与判据）。 */
  commandLine: string | null;
  /** 本次是否**真的查过**进程表。
   *
   *  与 `unverified` 不同：`unverified` 只说「没有一条事实可信」，而 0 条候选
   *  时既不失败也一条都问不到，两者都是「false + unverified=false」——上层
   *  据此把「没启动」坐实成「未运行」，于是启动等待期里的瞬时结论被照单全收，
   *  状态行在「启动中」与「未运行」之间来回跳（ISSUE #442）。
   *  取值同上：命中任一候选（含 bound 子进程 / 配置端口上的实例）即算查过——
   *  「端口有人应答」是比进程表更强的证据，不必再枚举一遍进程。 */
  didQueryProcTable: boolean;
  /** 从进程表定位到的 PID（拿不到为 null）。 */
  pid: number | null;
  /** PID 正在监听的端口（拿不到为 null）。 */
  port: number | null;
  /** 有 ComfyUI 进程在跑（本进程拉起的、配置路径的、或任意解释器起的）。 */
  running: boolean;
  /** 事实来源：bound=本进程持有的子进程；port=配置端口上已有人应答；
   *  process=配置路径进程表命中；launcher=setup 登记启动器；any=按环境反查
   *  （pyvenv.cfg / uv 托管解释器）出来的解释器进程。 */
  source: "bound" | "port" | "process" | "launcher" | "any" | null;
  /** 进程表查询本身是否失败（超时/无权限）：结果不可信，不得当作「没在跑」。 */
  unverified: boolean;
  /** 该进程用什么起的（中文短语，如「setup 中登记的启动器」），用于状态行提示。 */
  via: string | null;
};

/** 快照缓存时长：探针自身很快（见探针设计），缓存只为吸收「连点刷新 /
 *  并发查询」的重复 IO，不做长 TTL——外部实例刚起来时最多等这么久被认出来。 */
export const COMFY_SNAPSHOT_TTL_MS = 1500;

/** 未绑定端口的快照（「进程在、接口还没就绪」）的缓存时长：比普通 TTL 更短。
 *
 *  这类快照的含义是「正在启动」，而正在启动的下一步就是绑定端口——状态行
 *  必须尽快翻成「运行中」。若沿用 1.5s TTL，设置页的 5s 轮询有相当概率连着
 *  两次都命中同一份「端口未绑定」缓存，用户看到的就是「明明起来了还显示
 *  启动中」（ISSUE #344）。 */
export const COMFY_UNBOUND_PORT_TTL_MS = 0;

export type SnapshotGlobal = {
  cached?: { at: number; snap: ComfyRuntimeSnapshot } | undefined;
  inflight?: Promise<ComfyRuntimeSnapshot> | undefined;
};

declare global {
  var comfyRuntimeSnapshotV1: SnapshotGlobal | undefined;
}
