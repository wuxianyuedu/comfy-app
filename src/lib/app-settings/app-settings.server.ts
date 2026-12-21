/* ── 应用设置的**服务端 IO 部分**（Node-only）──────────────────────────
 *
 * 与 `./index.ts` 的分工见该文件头：类型 / 默认值 / 纯派生函数在那边，
 * 这里只做「读 `data/app-settings.json` + 进程内缓存 + 写盘」。
 *
 * 文件名以 `.server.ts` 结尾是 §18.4 的第二类形态（同一领域的服务端拆件），
 * 它同时是「浏览器图不要引我」的机器可读标记 —— 视图层要默认端口时应当引
 * `~/lib/endpoints`（零依赖常量层），而不是走这条会拖进 `node:fs` 的路。
 */

import fs from "node:fs";
import { hash } from "node:crypto";
import path from "node:path";

import { DEFAULTS, migrateExitDefaults, type AppSettings, type ExitPolicy } from "./index";
import { isRecord } from "~/lib/is-record";

/* `export *` 已经把 `index` 的类型一并带出来；再写一遍 `export type { AppSettings, ExitPolicy }`
 * 就是同名二次导出（`import/export` 判它「Multiple exports of name」）。 */
export * from "./index";

/** 设置文件位置：项目根的 `data/app-settings.json`（git 忽略的本机配置）。 */
const SETTINGS_FILE = path.join(process.cwd(), "data", "app-settings.json");

/** 从 comfyuiPath 推导 ComfyUI 安装内的只读资源目录（custom_nodes / workflows）。
 *  兼容「comfyuiPath = 源码根」与「comfyuiPath = 桌面实例根（main.py 在
 *  ComfyUI/ 子目录）」两种配置：两处都查 custom_nodes / workflows 所在位置。
 *  找不到时返回 null —— 调用方自行降级（不弹错，只是没有本地工作流/节点可扫）。
 *
 *  放在本文件是因为判据是**目录存在性**（`existsSync` / `statSync`）：它看起来是
 *  「字符串推导」，实际是一次 fs 探测，留在纯模块里会让纯模块重新带上 fs。 */
export function deriveComfyuiSubdir(
  comfyuiPath: string,
  subdir: "custom_nodes" | "workflows",
): string | null {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const root = (comfyuiPath ?? "").trim();
  if (!root) {
    return null;
  }
  // 各布局的「ComfyUI 源码根」（main.py 所在目录）。
  const candidates = [
    root, // 便携版 / venv：main.py 直接在配置根下
    path.join(root, "ComfyUI"), // 桌面版：ComfyUI\main.py
  ];
  for (const base of candidates) {
    const dir = path.join(base, subdir);
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        return dir;
      }
    } catch {
      /* catch-ignore: 该步失败可忽略，继续执行后续兜底逻辑 */
    }
  }
  return null;
}

/** ComfyUI「用户工作流」目录的候选相对路径，按优先级排列。
 *  现代 ComfyUI（桌面版 / 1.x）把用户工作流放在 `user/default/workflows`，
 *  只有旧源码布局才是 `<root>/workflows`：只认后者时，明明配好了 ComfyUI 路径
 *  却一个本地工作流都扫不到，而扫描器把「根不存在」当「没有工作流」，界面上
 *  完全看不出原因。 */
const COMFYUI_WORKFLOW_SUBDIRS: ReadonlyArray<ReadonlyArray<string>> = [
  ["user", "default", "workflows"],
  ["workflows"],
];

/** 推导本地工作流根目录：`<comfyuiPath>[/ComfyUI]/user/default/workflows` 优先，
 *  回退旧的 `<comfyuiPath>[/ComfyUI]/workflows`。找不到返回 null（调用方自行降级）。 */
export function deriveComfyuiWorkflowsDir(comfyuiPath: string): string | null {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const root = (comfyuiPath ?? "").trim();
  if (!root) {
    return null;
  }
  for (const base of [root, path.join(root, "ComfyUI")]) {
    for (const sub of COMFYUI_WORKFLOW_SUBDIRS) {
      const dir = path.join(base, ...sub);
      try {
        if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
          return dir;
        }
      } catch {
        /* catch-ignore: 该候选不可访问 → 试下一个 */
      }
    }
  }
  return null;
}

let cache: AppSettings | null = null;

/* 缓存的失效判据是**文件指纹**，不是「进程内有没有缓存」。
 * 桌包拓扑里这两件事发生在两个进程：设置由内嵌 server 写盘，解释器路径由执行宿主
 * 取值。宿主只在第一次取值时读盘 → 用户在「设置」页填完解释器再点「重试」，宿主
 * 拿到的仍是空值，同一个 FAILED 复现（实测：宿主不重启就永远读不到新值）。
 *
 * ## 判据为什么是**内容**而不是 `mtimeMs + size`（ISSUE #1961）
 *
 * 原先是 `mtimeMs:size` 二元组 —— 它**分不出「同一时间刻度内、等长的两次改写」**：
 * `writeFileSync` 连着写两遍同样长度的内容时，`mtimeMs` 完全可能一模一样
 * （本机实测：200 次背靠背等长改写里 **66 次**撞上同一个 `mtimeMs:size`），
 * 而线上那台机器负载更高、只会更容易撞。撞上时指纹没变 ⇒ **缓存照旧命中** ⇒
 * 读到的还是旧值，而那正是这条缓存要防的事（跨进程失效）。
 *
 * 实测形态（平台侧 `单元测试`，只在这一格红、本地恒绿 —— 因为它是概率的）：
 * 「跨进程失效」那一组里、断言「指纹没变时走的是同一份缓存对象」那条报
 * `AssertionError expected 'A' toBe 'B'`（读到的是旧值 `"A"`）。
 *
 * 所以判据换成**内容摘要**：`sha1` 文件字节。设置文件是几百字节的本机配置，
 * 每次取值哈希一遍的代价远小于「读到旧设置」的代价；而它与
 * `comfyui/local-workflows.ts` 那套**按内容寻址**（`importSource.checksum`）同源 ——
 * 那边 `mtime+size` 只是「跳过重算」的加速键，结论始终取自内容，这里早先只取了加速键。 */
let cacheFingerprint = "";

/** 读盘并给出「内容摘要 + 原文」；读不到时给 `{fingerprint:"", raw:null}` ——
 *  「文件缺失 / 不可读」本身也只需触发一次重读。
 *
 *  一次读盘同时得到两者：早先实现是「先 `statSync` 取指纹、再 `readFileSync` 取内容」
 *  两趟，于是必须靠「指纹先取」的次序去躲「新指纹 + 旧内容」那一格；现在摘要就是
 *  那一次的字节算出来的，中间没有可被插进来的窗口，那条次序约定连同它的注释一起撤掉了。 */
function readSettingsFile(): { fingerprint: string; raw: string | null } {
  try {
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ SETTINGS_FILE);
    return {
      fingerprint: hash("sha1", raw, "hex"),
      raw: raw.toString("utf8"),
    };
  } catch {
    return { fingerprint: "", raw: null };
  }
}

/* 同步读取，带进程内缓存（磁盘上的设置一变就重读）。从请求处理器里调用是安全的。 */
export function getSettingsSync(): AppSettings {
  const { fingerprint, raw } = readSettingsFile();
  if (cache && fingerprint === cacheFingerprint) {
    return cache;
  }
  try {
    if (raw === null) {
      throw new Error("设置文件读不到");
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      throw new Error("设置文件不是对象");
    }
    /* 只取 DEFAULTS 认识的字段（顺带剥掉已废弃的 comfyuiUrl）：
     * 值仍按原样透传 —— 与从前的整份合并等价，但不再需要断言对象形状。 */
    const known: Partial<AppSettings> = {};
    for (const key of Object.keys(DEFAULTS)) {
      if (Object.hasOwn(parsed, key)) {
        Reflect.set(known, key, parsed[key]);
      }
    }
    cache = migrateExitDefaults({ ...DEFAULTS, ...known });
  } catch {
    cache = migrateExitDefaults({ ...DEFAULTS });
  }
  cacheFingerprint = fingerprint;
  return cache;
}

export async function getSettings(): Promise<AppSettings> {
  return Promise.resolve(getSettingsSync());
}

/* 保存串行化（ISSUE #3836）：saveSettings 是「读快照 → 合并 → 整包覆盖写盘」，
 * 两个并发保存（双击保存按钮 / 两个分区同时保存）会从**同一份旧快照**合并各自的
 * partial，后写者整包覆盖、先写者的字段被回滚丢失。进程内 promise 链把保存
 * 串行化 —— 设置的写入方都在本进程（执行宿主只读设置，不写盘）。 */
let saveChain: Promise<unknown> = Promise.resolve();

/** 合并一次局部更新并落盘，返回合并后的完整设置。 */
export async function saveSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const run = saveChain.then(() => saveSettingsUnlocked(partial));
  saveChain = run.catch(() => undefined);
  return run;
}

async function saveSettingsUnlocked(partial: Partial<AppSettings>): Promise<AppSettings> {
  const next: AppSettings = { ...getSettingsSync(), ...partial };
  const written = JSON.stringify(next, null, 2);
  await fs.promises.mkdir(path.dirname(SETTINGS_FILE), { recursive: true });
  await fs.promises.writeFile(SETTINGS_FILE, written, "utf8");
  /* **先写盘、后改缓存**（#4020）：写盘失败（磁盘满 / 权限）时若已把 `cache`
   * 换成 `next`，而指纹仍匹配磁盘上的旧内容，本进程后续的 `getSettingsSync()`
   * 会指纹命中、一直返回这份从未落盘的「新设置」，另一进程按指纹重读磁盘拿到
   * 旧值——内存与文件永久分叉，重启即回退。写成功后 here 才对齐缓存与指纹。
   *
   * 落盘后把指纹对齐到刚写的这一份：不这样做的话，下一次读会拿「自己刚写进去的
   * 内容」判成外部改动、白白重读一遍（读出来还是同一份，只是白花一次 IO）。
   * 别的进程（执行宿主）不受这里影响，它自己按文件指纹重读。 */
  cache = next;
  cacheFingerprint = hash("sha1", written, "hex");
  return next;
}

/** 取退出策略（应用拉起的后台服务在退出时的关停语义）。
 *  基于当前设置的 exitKillComfyui / exitKillOllama 投影成策略结构，
 *  调用方（ComfyUI lifecycle / Ollama 启动路由）据此在「拉起时」决定是走
 *  bound（随应用退出）还是 keepAlive（保活）。 */
export function getExitPolicy(): ExitPolicy {
  const s = getSettingsSync();
  return {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    exitKillComfyui: s.exitKillComfyui ?? false,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    exitKillOllama: s.exitKillOllama ?? true,
  };
}
