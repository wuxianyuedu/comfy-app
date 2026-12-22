// #6444 拆件：本地 ComfyUI 通道的**设置文件层**（常量 / 类型 / 形状判据 / 读写 memo /
// 口型模板 / `ComfyPromptResult` 形状）。被网络层与媒体层引用，方向单一、无环。

import { promises as fs, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { isPlainRecord } from "~/lib/is-record";
import { AsyncMutex } from "~/lib/async-mutex";
import { workshopDataPath } from "./data-root";

export const OUTPUT_DIR = workshopDataPath("workshop-outputs");
const SETTINGS_FILE = workshopDataPath("workshop-comfy-settings.json");

export type ComfySettings = {
  checkpoint?: string;
  imageWorkflow?: unknown;
  /** 口型同步工作流（ISSUE #6264/#6262）：镜头有对白音轨时优先用它，含 {{audio}} 占位；
   *  没配则回落 videoWorkflow 常规图生视频。 */
  lipSyncWorkflow?: unknown;
  videoWorkflow?: unknown;
};

// settings 文件是外来 JSON：非对象、或 checkpoint 不是字符串时按「空配置」回落
// （与 IO 失败的 catch 同口径）；imageWorkflow/videoWorkflow 是任意值，原样留着。
export function isComfySettings(v: unknown): v is ComfySettings {
  return isPlainRecord(v) && (v.checkpoint === undefined || typeof v.checkpoint === "string");
}

// /api/prompt 响应是外来 JSON：只认「对象且 error/prompt_id 是字符串或缺失」，
// 其余按空结果回落（透传原对象，保留额外键供错误文案 stringify）。
/** `/api/prompt` 的响应形状（只认这两字段，其余原样丢弃）。 */
export type ComfyPromptResult = {
  error?: string;
  prompt_id?: string;
};

export function isComfyPromptResult(v: unknown): v is ComfyPromptResult {
  return (
    isPlainRecord(v) &&
    (v.error === undefined || typeof v.error === "string") &&
    (v.prompt_id === undefined || typeof v.prompt_id === "string")
  );
}

// history 的单个 node 输出只判「是对象」这层（写入端=ComfyUI，images/gifs 元素
// 形状读侧判），非对象按「没有输出」处理。
export function isComfyNodeOutput(v: unknown): v is {
  gifs?: Array<{ filename: string; subfolder: string; type: string }>;
  images?: Array<{ filename: string; subfolder: string; type: string }>;
} {
  return isPlainRecord(v);
}

/** settings 文件的 size+mtimeMs 指纹；文件不存在 ⇒ `null`（与缓存键比对，也是合法状态）。 */
export function settingsFileFingerprint(file: string): string | null {
  try {
    const st = statSync(file);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return null;
  }
}

/** settings 文件 IO 的注入面（真实形状；用例换临时目录）。 */
export type SettingsFileIo = {
  fingerprint(file: string): string | null;
  read(file: string): string;
  write(file: string, content: string): Promise<void>;
};

const realSettingsFileIo: SettingsFileIo = {
  read: (file) => readFileSync(file, "utf8"),
  fingerprint: settingsFileFingerprint,
  /* 原子写（ISSUE #3859）：tmp + rename，读侧（250ms 级的界面读取 / MCP）不会
   * 撞到半截 JSON。 */
  write: async (file, content) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, content, "utf8");
    await fs.rename(tmp, file);
  },
};

/** settings 文件的指纹 memo（ISSUE #2194）：用户会被本模块话术指着手改这个文件，而显式 `reset` 需要
 * 「执行者」—— 一个 watcher 或没人按的按钮；size+mtime 指纹让**改这个动作本身**成为执行者，改完的下一次
 * 读取必然 miss。形状与 custom-nodes manifest 摘要（audit E6）/ lockfile 漂移（L11）同族，一次 statSync。
 * 导出仅为用例（注入 io 不碰真盘）；模块自己用 `settingsMemo`。 */
export function createSettingsFileMemo(file: string, io: SettingsFileIo = realSettingsFileIo) {
  let cache: ComfySettings | null = null;
  let fingerprint: string | null = null;
  /* 保存串行化（ISSUE #3859）：两个并发 save 各自从旧快照合并、整份覆盖，
   * 先写者的 patch 被后写者顶掉。进程内互斥串行化（写入方都在本进程）。 */
  const saveMutex = new AsyncMutex();
  return {
    load(): ComfySettings {
      const fp = io.fingerprint(file);
      if (cache && fp === fingerprint) {
        return cache;
      }
      let parsed: ComfySettings;
      try {
        const raw: unknown = JSON.parse(io.read(file));
        parsed = isComfySettings(raw) ? raw : {};
      } catch {
        parsed = {};
      }
      cache = parsed;
      fingerprint = fp;
      return parsed;
    },
    async save(patch: Partial<ComfySettings>): Promise<ComfySettings> {
      return saveMutex.run(async () => {
        const next = { ...this.load(), ...patch };
        await io.write(file, JSON.stringify(next, null, 2)).then(() => {
          cache = next;
          fingerprint = io.fingerprint(file);
        });
        return next;
      });
    },
  };
}

/** 模块自己用的那份（真实落点）。 */
export const settingsMemo = createSettingsFileMemo(SETTINGS_FILE);

export function loadSettings(): ComfySettings {
  return settingsMemo.load();
}

/** 口型工作流模板（ISSUE #6262）：没配回 `null`。工坊⑤与自主 run 的逐镜路由共用这一份。 */
export function lipSyncWorkflowTemplate(): unknown {
  return loadSettings().lipSyncWorkflow ?? null;
}

/** 丢掉缓存的 ComfyUI base，让下一次 `resolveComfyBase()` 重新探测。与 `~/lib/comfyui/client.ts` 的
 * `resetComfyBase()` 同语义（两处缓存此前只有那侧有出口，ISSUE #2194）：ComfyUI 重启后可能落在另一个
 * 端口（配置端口被占用时自行 +1），不清就钉死在死端口上整个进程周期。执行者是本模块的
 * `guardNetworkFailure` —— 没有执行者的失效出口只是没人按的按钮。 */

/** fetch 抛出的网络层错误（连接被拒 / 主机不可达 / DNS）在这一侧全是 `TypeError`；
 *  HTTP 状态失败走 `res.ok` 分支、不是异常 —— 由此把「连不上」（该复位）与
 *  「连上了但实例报错」（GPU OOM 的 500 也是活实例，#685，**不该**复位）分开。 */
