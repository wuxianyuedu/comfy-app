// ComfyUI Desktop 实例的存储目录「事实来源」解析：把 extra_model_paths.yaml
// 与启动参数读成「模型 / 共享模型 / 输入 / 共享输入 / 输出 / 共享输出」六组目录。
//
// 为什么这几处都要读（缺一就会答错）：
//   · base 目录 —— Comfy Desktop 的 canonical 布局里实例根是
//     `<安装目录>/ComfyUI2`，而 ComfyUI 真正的 base 是它下面的 `ComfyUI/`
//     （main.py 所在目录即进程 cwd）；
//   · extra_model_paths.yaml —— 共享目录（ComfyUI-Shared 那类）在这里声明，
//     ComfyUI 启动时按它把额外目录并进各类型；
//   · 启动参数 —— `--base-directory` / `--input-directory` / `--output-directory`
//     优先于上面两者的默认值；`--extra-model-paths-config` 还可以指向任意一份
//     额外 yaml（新版 Comfy Desktop 不把共享目录写进实例目录，而是登记在
//     `%APPDATA%\Comfy Desktop\` 下、启动时动态追加这三个参数——参数的派生在
//     `./desktop-instance`，本模块只管按参数把文件读出来）。
//
// 解析器要认 Comfy Desktop 写入端的真实形状：字段名带引号
//（`'checkpoints': 'checkpoints/'`）、类型清单用块标量（`controlnet: |-`）。
//
// 分层：本模块是**纯函数 + 类型**，不 import Node 内建（客户端组件可以只
// `import type` 它的类型）；真实 IO 与路径拼接在 `./desktop-storage-paths.server.ts`。
//
// 斜杠归一走 `~/lib/path-display` 的出口（规范 16 §16.2.4.60 P56）：路径展示口径
// 只有那一处，自写一份 `replace(/\\/g,"/")` 就是「同一个路径在两个面板长得不一样」。
import { normalizeSlashes } from "~/lib/path-display";

/** 一条额外目录配置（`extra_model_paths.yaml` 里除 `base_path` 外的每个顶层键）。 */
export type ExtraModelPathEntry = {
  /** 该条目的根目录。 */
  basePath: string;
  /** YAML 里的顶层键名（Comfy Desktop 写的是 `comfyui_shared`）。 */
  key: string;
  /** 该条目要并进来的相对路径列表（`models/` `input/` …）。 */
  paths: Array<string>;
};

/** `extra_model_paths.yaml` 的解析结果。 */
export type ExtraModelPathsFile = {
  /** 顶层 `base_path:` —— ComfyUI 允许它覆盖主 base 目录；没有这一行时为 null。 */
  basePath: string | null;
  entries: Array<ExtraModelPathEntry>;
};

/** 目录项归属哪一侧：除 input / output 外都是模型侧（ComfyUI 的真实语义）。 */
export type StorageSlot = "models" | "input" | "output";

/** 一个待展示的目录。 */
export type StorageDirInfo = {
  /** 磁盘上是否存在（缺失时界面要给出提示，而不是留一串看不见的路径）。 */
  exists: boolean;
  /** 绝对路径。 */
  path: string;
  /** 来源：extra_model_paths.yaml 的键名或启动参数名；实例自带目录为 null。 */
  source: string | null;
};

/** 桌面实例的六个目录（组）。 */
export type DesktopStoragePaths = {
  /** ComfyUI 的 base 目录（Comfy Desktop 布局下即 `<实例根>/ComfyUI`）。 */
  baseDir: string;
  /** 启动参数 `--extra-model-paths-config` 指向、且实际读到的 yaml 列表
   *  （新版 Comfy Desktop 的共享模型声明就在这里）。 */
  extraModelPathsConfigFiles: Array<string>;
  /** 实际读到的 extra_model_paths.yaml 路径；该文件不存在时为 null。 */
  extraModelPathsFile: string | null;
  inputDir: StorageDirInfo;
  /** 实例根（ComfyUI Desktop 的安装目录，如 `ComfyUI-Installs/ComfyUI2`）。 */
  instanceRoot: string;
  modelDir: StorageDirInfo;
  outputDir: StorageDirInfo;
  sharedInputDirs: Array<StorageDirInfo>;
  sharedModelDirs: Array<StorageDirInfo>;
  sharedOutputDirs: Array<StorageDirInfo>;
};

/** 启动参数里的目录覆盖（值都可能为 null = 未给）。 */
export type StorageDirOverrides = {
  baseDir: string | null;
  inputDir: string | null;
  outputDir: string | null;
};

/** 顶层键（无缩进）：`comfyui_shared:` 或顶层标量 `base_path: D:/x`。 */
const TOP_KEY_RE = /^(?<key>[A-Za-z0-9_.-]+):\s*(?<value>.*)$/;
/**
 * 块内字段（带缩进）：`base_path:` / `paths:` / `is_default:`。
 * Comfy Desktop 的写入端给类型名带引号（`'checkpoints': 'checkpoints/'`），
 * 所以字段名要认裸名与单双引号两种形态。
 */
const FIELD_RE = /^\s+(?<name>'[^']*'|"[^"]*"|[A-Za-z_]+):\s*(?<value>.*)$/;
/** 块内列表项：`- models/`。 */
const LIST_ITEM_RE = /^\s*-\s*(?<value>.+)$/;

/** 去掉标量值的引号；` #` 之后当注释（裸 `#` 不截断，避免砍掉路径里的字符）。 */
function stripScalar(raw: string): string {
  let value = raw.trim();
  const commentAt = value.search(/\s#/);
  if (commentAt >= 0) {
    value = value.slice(0, commentAt).trim();
  }
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

/** 行内数组 `[models/, input/]` → `["models/", "input/"]`。 */
function parseInlineList(raw: string): Array<string> {
  const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
  return inner
    .split(",")
    .map(stripScalar)
    .filter((item) => item.length > 0);
}

/** 路径是否形如绝对路径（盘符 / UNC / 根斜杠）。 */
function isAbsoluteLike(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || /^[/\\]{1,2}/.test(value);
}

/** 目录项的第一段（`models/checkpoints` → `models`；绝对路径 → 末段）。 */
function slotHead(entry: string): string {
  const segments = normalizeSlashes(entry)
    .split("/")
    .filter((part) => part.length > 0);
  if (segments.length === 0) {
    return "";
  }
  return isAbsoluteLike(entry) ? (segments.at(-1) ?? "") : (segments[0] ?? "");
}

/**
 * 一个额外路径项归属哪一侧：首段是 `input` / `output` 就算输入输出侧，
 * 其余（含 `models/checkpoints` 与直接写 `checkpoints`）都算模型侧 ——
 * 这正是 ComfyUI folder_paths 的实际分类，界面按它分组才不会把
 * `models/loras` 误报成「输入目录」。
 */
export function classifyStorageSlot(entry: string): StorageSlot {
  const head = slotHead(entry).toLowerCase();
  if (head === "input") {
    return "input";
  }
  if (head === "output") {
    return "output";
  }
  return "models";
}

/**
 * 解析 `extra_model_paths.yaml`（ComfyUI 的极简子集：顶层键 + `base_path`
 * + `paths` 列表）。
 *
 * 刻意不引 YAML 库：这份文件的形状由 ComfyUI 自己的写入端固定，一份通用
 * 解析器带来的转义 / 锚点 / 多文档分支在这里都到不了，纯函数反而能被
 * 逐分支钉死。容错口径：无法归属的写法跳过而不是抛错 —— 一行手改坏了不该
 * 让整页设置打不开。
 */
type YamlParseState = {
  awaitingPathItems: boolean;
  blockIndent: number;
  blockKey: string | null;
  current: ExtraModelPathEntry | null;
  result: ExtraModelPathsFile;
};

function flushParsedEntry(state: YamlParseState): void {
  if (state.current !== null && state.current.basePath !== "" && state.current.paths.length > 0) {
    state.result.entries.push(state.current);
  }
  state.current = null;
  state.awaitingPathItems = false;
  state.blockKey = null;
  state.blockIndent = -1;
}

function consumeBlockScalarLine(state: YamlParseState, indent: number, trimmed: string): boolean {
  if (state.blockKey === null) {
    return false;
  }
  if (indent <= state.blockIndent) {
    state.blockKey = null;
    return false;
  }
  const value = stripScalar(trimmed);
  if (value && state.current) {
    state.current.paths.push(value);
  }
  return true;
}

function handleTopLevelLine(state: YamlParseState, trimmed: string): void {
  const match = TOP_KEY_RE.exec(trimmed);
  flushParsedEntry(state);
  if (!match) {
    return;
  }
  const key = match.groups?.["key"] ?? "";
  const value = stripScalar(match.groups?.["value"] ?? "");
  if (value) {
    // 顶层标量：ComfyUI 只认 `base_path` 一种（覆盖主 base 目录）。
    if (key === "base_path") {
      state.result.basePath = value;
    }
    return;
  }
  state.current = { key, basePath: "", paths: [] };
}

function applyFieldLine(
  state: YamlParseState,
  current: ExtraModelPathEntry,
  field: RegExpExecArray,
  indent: number,
): void {
  /* 带引号的字段名剥掉引号再判（`'checkpoints'` → `checkpoints`）。 */
  const name = (field.groups?.["name"] ?? "").replace(/^['"]/, "").replace(/['"]$/, "");
  const rawFieldValue = (field.groups?.["value"] ?? "").trim();
  /* 块标量指示符（`|` / `>`）：`text_encoders: |`、`clip_vision: |-` 等。
   * 「空值」是列表还是块，要在 stripScalar 之前认 —— 块值剥掉指示符后是
   * 非空（`|`），一并当作路径就会把 `|` 收进目录。 */
  const isBlockScalar = /^[|>]/.test(rawFieldValue);
  const value = stripScalar(rawFieldValue);
  state.awaitingPathItems = name === "paths" && !value && !isBlockScalar;
  if (name === "base_path") {
    current.basePath = value;
    return;
  }
  if (name === "is_default") {
    /* 布尔标记，无目录含义，忽略。 */
    return;
  }
  if (name === "paths" && value && !isBlockScalar) {
    current.paths.push(...parseInlineList(value));
    return;
  }
  if (value && !isBlockScalar) {
    /* 经典写法：`checkpoints: checkpoints/`、`sensenova: sensenova/` ——
     * 段内「名字: 相对路径」即一条并入路径。这是 ComfyUI 官方示例与「恢复
     * Desktop 实例共享目录」用的写法（base_path 后直接跟各类型名与相对路径），
     * 本应用此前只认 `paths:` 列表形式，于是那份 yaml 被算成零条目、设置页
     * 显示「未配置共享目录」。 */
    current.paths.push(value);
    return;
  }
  if (isBlockScalar) {
    /* 多行块标量（`text_encoders: |` 等）：之后比块头缩进更深的每一行都是
     * 一条路径，由循环顶部的 blockKey 分支收集。 */
    state.blockKey = name;
    state.blockIndent = indent;
  }
  /* 其余：`paths:` 列表的开始（空值、非块）→ 留待后续 `- 项` 行收集。 */
}

function handleIndentedLine(state: YamlParseState, line: string, indent: number): void {
  const current = state.current;
  if (!current) {
    return;
  }
  const item = LIST_ITEM_RE.exec(line);
  if (item && state.awaitingPathItems) {
    const value = stripScalar(item.groups?.["value"] ?? "");
    if (value) {
      current.paths.push(value);
    }
    return;
  }
  const field = FIELD_RE.exec(line);
  if (!field) {
    return;
  }
  applyFieldLine(state, current, field, indent);
}

function processYamlLine(state: YamlParseState, rawLine: string): void {
  const line = rawLine.trimEnd();
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return;
  }
  const indent = line.length - line.trimStart().length;
  /* 多行块标量的内容行：缩进比块头深（YAML 块标量要求内容缩进更深）。先于此
   * 判断，避免把块内纯文本行误当新字段。 */
  if (consumeBlockScalarLine(state, indent, trimmed)) {
    return;
  }
  if (indent === 0) {
    handleTopLevelLine(state, trimmed);
    return;
  }
  handleIndentedLine(state, line, indent);
}

export function parseExtraModelPathsYaml(text: string): ExtraModelPathsFile {
  const state: YamlParseState = {
    awaitingPathItems: false,
    blockIndent: -1,
    blockKey: null,
    current: null,
    result: { basePath: null, entries: [] },
  };
  for (const rawLine of text.split(/\r?\n/)) {
    processYamlLine(state, rawLine);
  }
  flushParsedEntry(state);
  return state.result;
}

/** 目录参数名 → 覆盖字段名；只认 ComfyUI argparse 声明的三个。 */
const OVERRIDE_FLAG_TO_FIELD: Record<string, keyof StorageDirOverrides | undefined> = {
  "--base-directory": "baseDir",
  "--input-directory": "inputDir",
  "--output-directory": "outputDir",
};

/**
 * 从启动参数里取三个目录覆盖值。支持 `--x <值>` 与 `--x=<值>` 两种写法，
 * 与 `desktop-instance.ts` 的端口解析同口径。
 */
export function parseStorageDirArgs(args: ReadonlyArray<string>): StorageDirOverrides {
  const overrides: StorageDirOverrides = {
    baseDir: null,
    inputDir: null,
    outputDir: null,
  };
  for (let i = 0; i < args.length; i++) {
    const token = args[i] ?? "";
    const eq = token.indexOf("=");
    const flag = eq === -1 ? token : token.slice(0, eq);
    const field = OVERRIDE_FLAG_TO_FIELD[flag.toLowerCase()];
    if (!field) {
      continue;
    }
    const inlineValue = eq === -1 ? "" : stripScalar(token.slice(eq + 1));
    const next = args[i + 1] ?? "";
    // 下一个 token 是另一个 flag 时说明这个目录参数没给值：把它当路径会得到
    // 「D: --listen」这种根本不存在的目录，而真值只能来自 launchArgs 本身。
    const value = inlineValue || (next.startsWith("-") ? "" : stripScalar(next));
    if (!value) {
      continue;
    }
    overrides[field] = value;
    if (!inlineValue) {
      i++;
    }
  }
  return overrides;
}

/**
 * 从启动参数里取 `--extra-model-paths-config` 指向的额外 yaml 文件列表。
 * ComfyUI（main.py:146 附近）用这个参数加载「共享模型目录」配置，Desktop 版
 * 也可能走这里而不是默认的 `extra_model_paths.yaml`；支持 `--x <值>`、`--x=<值>`
 * 与 nargs='+' 的多个值（空格分隔，遇到下一个 flag 截止）。这些文件会与主
 * `extra_model_paths.yaml` 叠加，逐份解析失败按「没有这一份」处理。
 */
export function parseExtraModelPathsConfigArgs(args: ReadonlyArray<string>): Array<string> {
  const out: Array<string> = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i] ?? "";
    const eq = token.indexOf("=");
    const flag = eq === -1 ? token : token.slice(0, eq);
    if (flag.toLowerCase() !== "--extra-model-paths-config") {
      continue;
    }
    const inline = eq === -1 ? "" : stripScalar(token.slice(eq + 1));
    if (inline) {
      out.push(inline);
      continue;
    }
    // nargs='+'：收集后续非 flag 的 token。
    for (let j = i + 1; j < args.length; j++) {
      const t = args[j] ?? "";
      if (t.startsWith("-")) {
        break;
      }
      out.push(stripScalar(t));
      i = j;
    }
  }
  return out;
}

/**
 * 目录去重键：统一分隔符、去掉尾斜杠、折叠大小写。
 *
 * 折叠大小写走的是 Windows 语义（Comfy Desktop 只在 Windows 上跑，路径不区分
 * 大小写）；它只用于「同一个目录被 yaml 与启动参数各写一遍」的合并展示，
 * 不会参与路径解析。
 */
export function normalizeDirKey(dir: string): string {
  return normalizeSlashes(dir).replace(/\/+$/, "").toLowerCase();
}
