/**
 * ComfyUI 生命周期的**契约叶子**（`lifecycle` 及其拆分件共用）。
 *
 * `ComfyUiStatus` 被状态派生与设置页视图共用；`EnsureResult` 被拉起编排与
 * 主文件共用。放在主文件里会让 `lifecycle ⇄ lifecycle-status` 成环
 * （§12.7 只看 AST 上有没有 import 边）。
 */
export type ComfyUiStatus = {
  base: string | null;
  /** 当前实例的命令行原文（展示「由什么命令启动」用，未命中为 null）。 */
  commandLine: string | null;
  pid?: number | undefined;
  /** 进程级快照定位到的端口（HTTP 未就绪时也可能有值，供「正在启动」提示）。 */
  port?: number | null;
  /** 本次判定的探测是否仍在进行：UI 据此显示「检测中…」而不是先报「未运行」
   *  再跳「运行中」（外部已启动 ComfyUI 时尤其明显，ISSUE #339）。 */
  probing: boolean;
  starting: boolean;
  /** 用户点了「关闭 ComfyUI」且进程树尚未确认退出：设置页据此保持「关闭中…」。 */
  stopping: boolean;
  up: boolean;
  /** 该实例是用什么起的（中文短语，如「配置路径的实例」）——状态行提示用。 */
  via?: string | null;
};

export type EnsureResult = { base: string | null; detail: string; ok: boolean };
