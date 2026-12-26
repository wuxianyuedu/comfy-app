/** 控制台动作型预设可触发的动作（不进命令解析；由控制台视图接到对应 UI 动作）。 */
export const CONSOLE_ACTIONS = ["ai-film-start", "ai-film-open"] as const;

/** 一条动作型预设触发的动作 id。 */
export type ConsoleActionId = (typeof CONSOLE_ACTIONS)[number];

/** 命令型与动作型预设共有的展示字段。 */
export type ConsolePresetBase = {
  /** 这条预设做什么、什么时候用它。 */
  desc: string;
  /** 预设机器名（界面上按钮的 key）。 */
  id: string;
  /** 展示名。 */
  label: string;
};

/** 命令型预设：点一下把 `command` 填进输入框，走命令解析后由服务端执行。 */
export type ConsoleCommandPreset = ConsolePresetBase & {
  /** 要填进输入框的完整命令行（**就是**用户会敲的那行文本）。 */
  command: string;
  /** 缺省即命令型；显式写出时固定为 `command`。 */
  kind?: "command";
};

/**
 * 动作型预设：点一下**直接触发应用动作**（例如调 tRPC 发起自主成片），
 * 不经过 `parseConsoleLine`、不进命令输入框、也不受前台命令 10 分钟上限约束。
 */
export type ConsoleActionPreset = ConsolePresetBase & {
  /** 要触发的动作 id。 */
  action: ConsoleActionId;
  kind: "action";
};

/** 一条控制台预设：命令型（填入输入框）或动作型（直接触发动作）。 */
export type ConsolePreset = ConsoleCommandPreset | ConsoleActionPreset;

/** 动作型预设判据（视图按它分流：动作型走 `onAction`，命令型走 `onFill`）。 */
export function isActionPreset(preset: ConsolePreset): preset is ConsoleActionPreset {
  return preset.kind === "action";
}

/** 命令型预设判据（动作型没有 `command`，不能送进命令解析器）。 */
export function isCommandPreset(preset: ConsolePreset): preset is ConsoleCommandPreset {
  return preset.kind !== "action";
}

/** 预设命令的一个分组（界面上按组分块展示）。 */
export type ConsolePresetGroup = {
  /** 一句话说明这一组是干什么的（分组标题下方的灰字）。 */
  hint: string;
  /** 分组机器名（也是 React key）。 */
  id: string;
  items: Array<ConsolePreset>;
  /** 分组标题。 */
  label: string;
};
