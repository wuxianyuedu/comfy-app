/**
 * ComfyUI 运行页的纯派生与常量（规范 17 §17.2 第①层：无 React、无副作用）。
 * 「状态文字 / 圆点语义 / 按钮禁用」是同一份状态的四五个投影，收在这里避免散进 JSX 多行三元。
 * 不下「到底在不在跑」的结论 —— 那是 setting.comfyStatus 的职责（服务端已判四态），
 * 本模块只做四态→文案/圆点/禁用投影，不引 lifecycle-notice 的第二套判据。 */

import type { StatusDotState } from "~/components/ui/status-dot";
import { parsePackScopedId } from "~/lib/log/log-run-packs";
import type { LogSessionMeta } from "~/lib/log/log-sessions";

/** 本页消费的运行态四态（与 `setting.comfyStatus` 出口逐字段一致）。 */
export type ComfyRuntimeStatus = {
  base: string | null;
  /** 当前实例的命令行原文（展示「由什么命令启动」用，未命中为 null）。 */
  commandLine: string | null;
  /** 库里**已保存**的 ComfyUI 路径（`setting.comfyuiPath`）——本页只读展示。
   *
   *  启动动作按这一行拉起，所以它必须写在页上：用户若刚在设置页改了路径**没保存**，
   *  这一行仍是旧值，一眼就能看出「现在会按哪条路径启动」，不必跨屏共享草稿。 */
  path: string;
  port: number;
  probing: boolean;
  starting: boolean;
  stopping: boolean;
  up: boolean;
  via: string | null;
};

/** 一个运行态快照里所有「正在过渡」的信号 —— 动作按钮的禁用判据只用它。 */
export function isComfyBusy(
  status: ComfyRuntimeStatus | null,
  flags: { opening: boolean; starting: boolean; stopping: boolean },
): boolean {
  return (
    flags.opening ||
    flags.starting ||
    flags.stopping ||
    status?.starting === true ||
    status?.stopping === true
  );
}

/**
 * 运行状态 → 圆点语义（纯派生）。顺序是载荷：「过渡态」优先于「探测中」——
 * 启动/关闭过程中状态查询也会返回类似 probing 的形态，先认过渡态才不会误显示「未运行」红点。
 *
 * `unreachable`（#6096）：状态**查询本身失败**（服务端没答 / 连接断）—— 与「答了、但
 * ComfyUI 没在跑」是两件事，不能都归到 `down`（那会在读失败时断言「未运行」，用户据此
 * 去启动第二个实例）。运行 / 过渡 / 探测三态是服务端明确答复的结论，优先；只在「什么都没
 * 答复」时 `unreachable` 才把结论从 `down` 换成 `idle`（灰点：不是「没运行」，是「不知道」）。
 */
export function comfyDotState(
  status: ComfyRuntimeStatus | null,
  flags: { starting: boolean; stopping: boolean },
  unreachable = false,
): StatusDotState {
  if (status?.up === true) {
    return "up";
  }
  if (flags.starting || flags.stopping || status?.starting === true || status?.stopping === true) {
    return "busy";
  }
  if (status?.probing === true) {
    return "probing";
  }
  if (unreachable) {
    return "idle";
  }
  return "down";
}

/**
 * 状态行的结构（纯派生）。视图据此给地址单独上等宽 + 降亮的样式，读屏仍读整句：
 * 同端口可能跑着外部实例，「谁拉起来的」是排查第一件事（via 非空即服务端探测）。
 * `comfyStatusText` 由这里拼出，**不在视图里另拼一遍**（§12.12）。
 */
export type ComfyStatusParts = {
  /** 当前实例的命令行原文（单独一行展示，不并入读屏状态句）。 */
  commandLine: string | null;
  /** 主文案（运行中即「ComfyUI 运行中」）；读屏与肉眼同一句。 */
  lead: string;
  /** 状态读取本身失败（#6096）：true 时视图禁用「启动 ComfyUI」，避免据旧结论起第二个实例。 */
  unreachable?: boolean;
  /** 运行中的访问地址（已去掉括号），无地址时为 null。 */
  url: string | null;
  /** 启动方式，无则 null（视图在它前面补 `·`）。 */
  via: string | null;
};

export function comfyStatusParts(
  status: ComfyRuntimeStatus | null,
  flags: { starting: boolean; stopping: boolean },
  unreachable = false,
): ComfyStatusParts {
  if (status?.up === true) {
    return {
      lead: "ComfyUI 运行中",
      url: status.base !== null && status.base !== "" ? status.base : null,
      via: status.via !== null && status.via !== "" ? status.via : null,
      commandLine: status.commandLine,
    };
  }
  if (flags.stopping || status?.stopping === true) {
    return { lead: "ComfyUI 关闭中…", url: null, via: null, commandLine: null };
  }
  if (flags.starting || status?.starting === true) {
    return { lead: "ComfyUI 正在启动…", url: null, via: null, commandLine: null };
  }
  if (status?.probing === true) {
    return { lead: "ComfyUI 状态检测中…", url: null, via: null, commandLine: null };
  }
  /* 什么都没答复时区分两种：查询本身失败（读不到 ≠ 没在跑，#6096）与「答了、确实没跑」。 */
  if (unreachable) {
    return {
      lead: "ComfyUI 状态读取失败",
      unreachable: true,
      url: null,
      via: null,
      commandLine: null,
    };
  }
  return { lead: "ComfyUI 未运行", url: null, via: null, commandLine: null };
}

/**
 * 状态行文案（读屏与肉眼同一句），由 {@link comfyStatusParts} 拼出唯一一份。
 */
export function comfyStatusText(
  status: ComfyRuntimeStatus | null,
  flags: { starting: boolean; stopping: boolean },
  unreachable = false,
): string {
  const parts = comfyStatusParts(status, flags, unreachable);
  const base = parts.url === null ? "" : `（${parts.url}）`;
  const via = parts.via === null ? "" : `·${parts.via}`;
  return `${parts.lead}${base}${via}`;
}

/**
 * 圆点 `title`（悬停说明）。只在明确运行中时给地址 ——
 * 探测中/未运行时的空 title 或半截结论都比不给更坏（悬停内容会被当作权威）。
 */
export function comfyDotTitle(status: ComfyRuntimeStatus | null): string | undefined {
  if (status?.up !== true) {
    return undefined;
  }
  return comfyStatusText(status, { starting: false, stopping: false });
}

/** 安装形态 → 徽标文案。 */
export const INSTANCE_KIND_LABEL: Record<"desktop" | "portable" | "venv" | "unknown", string> = {
  desktop: "桌面版（ComfyUI Desktop）",
  portable: "便携版",
  venv: "venv",
  unknown: "未知安装",
};

/** 一个安装形态键 → 徽标文案（判不出形态时按 `unknown` 档说，不猜）。 */
export function instanceKindLabel(kind: "desktop" | "portable" | "venv" | null): string {
  return INSTANCE_KIND_LABEL[kind ?? "unknown"];
}

/**
 * 「这一点下去会按哪条路径启动」（纯派生）。启动读的是库里已保存的 `settings.comfyuiPath`，
 * 本页无草稿：用户刚在设置页改路径却没保存时，这一点下去跑的仍是旧路径 —— 写出来即一眼可见。
 * 空路径不写「按空路径启动」，只说「尚未保存路径」（出口由 `comfyConfigHint` 给）。
 */
export function comfyStartPathText(status: ComfyRuntimeStatus | null): string {
  const path = status?.path.trim() ?? "";
  return path
    ? `点「启动 ComfyUI」将按这条已保存路径拉起：${path}（在「设置 → 创作后端」里改，改完要点保存）`
    : "尚未保存 ComfyUI 路径 —— 先在「设置 → 创作后端」里填好并保存，这里才有可启动的路径。";
}

/**
 * 「这一屏为什么还没准备好」一句话；配置齐了返回 null。
 * 路径/解释器在「设置 → 创作后端」配，这里只读结论、只给出口，不重开输入框
 *（同一份配置两个编辑入口必然打架，保存会重写 setting 表那一行）。
 */
export function comfyConfigHint(
  instance: {
    pathConfigured: boolean;
  } | null,
): string | null {
  if (instance?.pathConfigured === true) {
    return null;
  }
  return "还没配置 ComfyUI 路径 —— 在「设置 → 创作后端」里填源码根或桌面实例根，再回来启动。";
}

/** 真外部实例（如 Comfy Desktop 自己拉起、本应用从未 spawn 过）的提示（#4891 原文案）。 */
const EXTERNAL_INSTANCE_NOTICE =
  "当前 ComfyUI 实例在运行，但不是本应用 launcher 拉起的（如由 Comfy Desktop 拉起）：应用侧没有它的 stdout 捕获，本面板只有历史会话的启动日志；当前实例的日志请看 Comfy Desktop 侧的控制台 / 日志文件。";

/**
 * 运行中、而最新一份启动日志不属于本次运行时，提示条该说什么（#4891 立题、
 * #4959 修正误报）。判据不看标题里有没有「退出」二字 —— 归档会话的标题恒带
 * 「正常/异常退出」（那是**那轮应用**怎么结束的，不是那次 ComfyUI 会话退出了），
 * 照它判会把「保活移交」误报成外部拉起。改看会话标记的事实：
 *
 * - 最新一份属于**本次运行** → 本应用刚拉起过，不提示；
 * - 最新一份在归档包、且标记是 `keepAlive` 未记录退出 → **保活移交**：实例是
 *   上一轮应用拉起的，按设计活到现在，本轮已接管 —— 指出当前实例日志的真实
 *   位置（归档包的 keepalive 重定向日志），而不是让用户去看 Comfy Desktop；
 * - 其余（无会话 / 标记已记录退出 / 模式不可知）→ 按真外部实例提示。
 */
export function comfyExternalInstanceNotice(
  running: boolean,
  newest: Pick<LogSessionMeta, "id" | "scope" | "launchMode" | "sessionEnded"> | undefined,
): string | null {
  if (!running) {
    return null;
  }
  if (newest === undefined) {
    return EXTERNAL_INSTANCE_NOTICE;
  }
  if (newest.scope === "current") {
    return null;
  }
  if (newest.launchMode === "keepAlive" && newest.sessionEnded === false) {
    const packName = parsePackScopedId(newest.id)?.packName ?? null;
    const where = packName === null ? "" : `（log/runs/${packName}/services/）`;
    return `当前 ComfyUI 实例仍在运行：它是上一轮应用以保活模式拉起的（应用退出后按设计不关闭，本轮已接管）。本面板只列到上一轮的启动日志；当前实例的输出在归档运行包${where}的 comfyui-keepalive-*.log 里。`;
  }
  return EXTERNAL_INSTANCE_NOTICE;
}
