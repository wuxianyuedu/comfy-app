// ── 工坊 API 通道配置的持久化存储（原子写 + 备份恢复 + 只读保护）────────────
// 配置里带上游 API Key：写路径必须同目录临时件 + fsync + 原子 rename，
// 覆盖前保留上一版 `.bak`；读路径遇到损坏不得静默回落默认值参与后续合并保存，
// 而是隔离坏文件、尝试从 `.bak` 恢复，无可用备份时进入只读保护并暴露原因。
// Key 落盘复用 LLM 同款 `enc:v1` 加密（历史明文读取兼容，下次保存自动迁移）。
import "server-only";

import { readdirSync, renameSync, readFileSync } from "node:fs";
import { hash } from "node:crypto";
import path from "node:path";

import { createLogger, type Logger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import { isPlainRecord } from "~/lib/is-record";
import { decryptLlmKey, encryptLlmKey, isEncrypted } from "~/lib/llm/secrets";
import { atomicWriteText } from "./atomic-write.server";
import {
  defaultChannelsFromEnv,
  sanitizeChannel,
  WORKSHOP_API_SETTINGS_FILE,
  type ApiChannelStored,
  type WorkshopApiSettings,
} from "./api-channel-core";
import type { ApiChannelKind } from "./api-channel-shared";
import type {
  WorkshopApiSettingsStorageIssue,
  WorkshopApiSettingsStore,
  WorkshopApiSettingsStoreOptions,
  WorkshopSecretCodec,
} from "./api-channel-settings-types";

const log = createLogger("workshop:api-settings");

const defaultCodec: WorkshopSecretCodec = {
  decrypt: decryptLlmKey,
  encrypt: encryptLlmKey,
  isEncrypted,
};

const defaultWriteAtomic = (file: string, text: string): Promise<void> =>
  atomicWriteText(file, text, { mode: 0o600 });

type Loaded = {
  fingerprint: string;
  issue: WorkshopApiSettingsStorageIssue | null;
  settings: WorkshopApiSettings;
};

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function nowStamp(): string {
  return new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
}

class WorkshopApiSettingsStoreImpl implements WorkshopApiSettingsStore {
  private readonly backupFile: string;
  private readonly codec: WorkshopSecretCodec;
  private readonly defaults: WorkshopApiSettings;
  private readonly file: string;
  private readonly logger: Pick<Logger, "error" | "warn">;
  private readonly write: (file: string, text: string) => Promise<void>;
  private cache: WorkshopApiSettings | null = null;
  private cacheFingerprint = "";
  private lastLoggedKey = "";
  private saveChain: Promise<unknown> = Promise.resolve();
  private stickyBlocked: WorkshopApiSettingsStorageIssue | null = null;
  private storageIssue: WorkshopApiSettingsStorageIssue | null = null;

  constructor(options: WorkshopApiSettingsStoreOptions) {
    this.file = options.file;
    this.defaults = options.defaults ?? defaultChannelsFromEnv();
    this.codec = options.codec ?? defaultCodec;
    this.write = options.writeAtomic ?? defaultWriteAtomic;
    this.logger = options.log ?? log;
    this.backupFile = `${options.file}.bak`;
  }

  private noteIssue(issue: WorkshopApiSettingsStorageIssue, key: string): void {
    this.storageIssue = issue;
    if (key === this.lastLoggedKey) {
      return;
    }
    this.lastLoggedKey = key;
    const detail = {
      backupFile: issue.quarantineFile,
      reason: issue.reason,
      readOnly: issue.readOnly,
      recoveredFromBackup: issue.recoveredFromBackup,
    };
    if (issue.readOnly) {
      this.logger.error("工坊 API 通道配置损坏且无可用备份，已进入只读保护", detail);
    } else {
      this.logger.warn("工坊 API 通道配置损坏或缺失，已处理隔离 / 备份恢复", detail);
    }
  }

  private readText(target: string): { error: unknown; raw: string | null } {
    try {
      return { error: null, raw: readFileSync(target, "utf8") };
    } catch (error) {
      if (isEnoent(error)) {
        return { error: null, raw: null };
      }
      return { error, raw: null };
    }
  }

  private decodeChannel(
    raw: unknown,
    fallback: ApiChannelStored,
    kind: ApiChannelKind,
  ): { channel: ApiChannelStored } | { error: string } {
    if (!isPlainRecord(raw)) {
      return { channel: sanitizeChannel(raw, fallback) };
    }
    const rawKey = raw["apiKey"];
    if (typeof rawKey !== "string" || !this.codec.isEncrypted(rawKey)) {
      return { channel: sanitizeChannel(raw, fallback) };
    }
    const plain = this.codec.decrypt(rawKey);
    if (plain === null) {
      return { error: `通道 ${kind} 的 API 密钥解密失败（密钥文件可能不匹配）` };
    }
    return { channel: sanitizeChannel({ ...raw, apiKey: plain }, fallback) };
  }

  private parseRaw(raw: string): { error: string } | { settings: WorkshopApiSettings } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return { error: errorText(error, "解析工坊 API 通道配置失败") };
    }
    if (!isPlainRecord(parsed)) {
      return { error: "工坊 API 通道配置根节点不是 JSON 对象" };
    }
    const image = this.decodeChannel(parsed["image"], this.defaults.image, "image");
    if ("error" in image) {
      return { error: image.error };
    }
    const video = this.decodeChannel(parsed["video"], this.defaults.video, "video");
    if ("error" in video) {
      return { error: video.error };
    }
    return { settings: { image: image.channel, video: video.channel } };
  }

  private quarantine(target: string): string | null {
    const dest = `${target}.corrupt-${nowStamp()}-${process.pid}`;
    try {
      renameSync(target, dest);
      return dest;
    } catch (error) {
      this.logger.error("隔离损坏的工坊 API 通道配置文件失败", {
        error: errorText(error, "重命名损坏配置失败"),
        file: target,
      });
      return null;
    }
  }

  private findQuarantined(): string | null {
    const dir = path.dirname(this.file);
    const prefixes = [
      `${path.basename(this.file)}.corrupt-`,
      `${path.basename(this.backupFile)}.corrupt-`,
    ];
    try {
      const hit = readdirSync(dir).find((name) =>
        prefixes.some((prefix) => name.startsWith(prefix)),
      );
      return hit === undefined ? null : path.join(dir, hit);
    } catch {
      /* catch-ignore: 目录不存在 / 不可读 → 按首次安装处理 */
      return null;
    }
  }

  private blockReadOnly(issue: WorkshopApiSettingsStorageIssue, key: string): Loaded {
    this.stickyBlocked = issue;
    this.noteIssue(issue, key);
    return { fingerprint: "", issue, settings: { ...this.defaults } };
  }

  private tryBackup(
    reason: string,
    mainQuarantine: string | null,
    mainQuarantineOk: boolean,
  ): Loaded {
    const backupRead = this.readText(this.backupFile);
    if (backupRead.raw !== null) {
      const parsed = this.parseRaw(backupRead.raw);
      if ("settings" in parsed) {
        const issue: WorkshopApiSettingsStorageIssue = {
          quarantineFile: mainQuarantine,
          readOnly: !mainQuarantineOk,
          reason,
          recoveredFromBackup: true,
        };
        if (!mainQuarantineOk) {
          this.stickyBlocked = issue;
        }
        this.noteIssue(issue, `${reason}|${String(mainQuarantine)}|backup`);
        return {
          fingerprint: `backup:${hash("sha1", backupRead.raw, "hex")}`,
          issue,
          settings: parsed.settings,
        };
      }
      const backupQuarantine = this.quarantine(this.backupFile);
      const issue: WorkshopApiSettingsStorageIssue = {
        quarantineFile: backupQuarantine,
        readOnly: true,
        reason: `${reason}；备份文件同样损坏：${parsed.error}`,
        recoveredFromBackup: false,
      };
      return this.blockReadOnly(issue, `${issue.reason}|${String(backupQuarantine)}`);
    }
    if (backupRead.error !== null) {
      const issue: WorkshopApiSettingsStorageIssue = {
        quarantineFile: mainQuarantine,
        readOnly: true,
        reason: `${reason}；读取备份文件失败：${errorText(backupRead.error, "读取备份失败")}`,
        recoveredFromBackup: false,
      };
      return this.blockReadOnly(issue, `${issue.reason}|${String(mainQuarantine)}`);
    }
    const issue: WorkshopApiSettingsStorageIssue = {
      quarantineFile: mainQuarantine,
      readOnly: true,
      reason,
      recoveredFromBackup: false,
    };
    return this.blockReadOnly(issue, `${reason}|${String(mainQuarantine)}|none`);
  }

  private loadFromMissingMain(): Loaded {
    if (this.stickyBlocked !== null) {
      this.noteIssue(
        this.stickyBlocked,
        `${this.stickyBlocked.reason}|${String(this.stickyBlocked.quarantineFile)}`,
      );
      return {
        fingerprint: "",
        issue: this.stickyBlocked,
        settings: this.cache ?? { ...this.defaults },
      };
    }
    const backupRead = this.readText(this.backupFile);
    if (backupRead.raw !== null) {
      const parsed = this.parseRaw(backupRead.raw);
      if ("settings" in parsed) {
        const preserved =
          this.storageIssue?.recoveredFromBackup === true ? this.storageIssue : null;
        const issue: WorkshopApiSettingsStorageIssue = {
          quarantineFile: preserved?.quarantineFile ?? null,
          readOnly: false,
          reason: preserved?.reason ?? "主配置文件缺失，已从备份文件恢复",
          recoveredFromBackup: true,
        };
        this.noteIssue(issue, `${issue.reason}|${String(issue.quarantineFile)}|backup`);
        return {
          fingerprint: `backup:${hash("sha1", backupRead.raw, "hex")}`,
          issue,
          settings: parsed.settings,
        };
      }
      const backupQuarantine = this.quarantine(this.backupFile);
      const issue: WorkshopApiSettingsStorageIssue = {
        quarantineFile: backupQuarantine,
        readOnly: true,
        reason: `主配置文件缺失且备份文件损坏：${parsed.error}`,
        recoveredFromBackup: false,
      };
      return this.blockReadOnly(issue, `${issue.reason}|${String(backupQuarantine)}`);
    }
    if (backupRead.error !== null) {
      const issue: WorkshopApiSettingsStorageIssue = {
        quarantineFile: null,
        readOnly: true,
        reason: `读取备份文件失败：${errorText(backupRead.error, "读取备份失败")}`,
        recoveredFromBackup: false,
      };
      return this.blockReadOnly(issue, `${issue.reason}|none`);
    }
    const quarantined = this.findQuarantined();
    if (quarantined !== null) {
      const issue: WorkshopApiSettingsStorageIssue = {
        quarantineFile: quarantined,
        readOnly: true,
        reason: "检测到此前隔离的损坏配置文件，请人工恢复原文件或备份后再保存",
        recoveredFromBackup: false,
      };
      return this.blockReadOnly(issue, `${issue.reason}|${quarantined}`);
    }
    return { fingerprint: "", issue: null, settings: { ...this.defaults } };
  }

  private loadState(): Loaded {
    const mainRead = this.readText(this.file);
    if (mainRead.error !== null) {
      if (this.stickyBlocked !== null) {
        return this.loadFromMissingMain();
      }
      return this.tryBackup(errorText(mainRead.error, "读取工坊 API 通道配置失败"), null, false);
    }
    if (mainRead.raw !== null) {
      const parsed = this.parseRaw(mainRead.raw);
      if ("settings" in parsed) {
        this.stickyBlocked = null;
        this.storageIssue = null;
        this.lastLoggedKey = "";
        return {
          fingerprint: hash("sha1", mainRead.raw, "hex"),
          issue: null,
          settings: parsed.settings,
        };
      }
      const quarantined = this.quarantine(this.file);
      return this.tryBackup(parsed.error, quarantined, quarantined !== null);
    }
    return this.loadFromMissingMain();
  }

  getSync(): WorkshopApiSettings {
    const loaded = this.loadState();
    if (loaded.issue === null) {
      if (this.cache !== null && this.cacheFingerprint === loaded.fingerprint) {
        return this.cache;
      }
      this.cache = loaded.settings;
      this.cacheFingerprint = loaded.fingerprint;
      return this.cache;
    }
    /* 配置损坏（在只读保护或已从备份恢复）时，若进程内已有此前读到的有效值，
     * 保持它不被默认值顶掉；启动时无缓存才落到已恢复的配置 / 默认占位值。 */
    if (this.cache !== null) {
      return this.cache;
    }
    this.cache = loaded.settings;
    this.cacheFingerprint = loaded.fingerprint;
    return this.cache;
  }

  getStorageIssue(): WorkshopApiSettingsStorageIssue | null {
    this.getSync();
    return this.storageIssue;
  }

  private encodeKey(apiKey: string): string {
    if (apiKey === "") {
      return "";
    }
    const encrypted = this.codec.encrypt(apiKey);
    if (encrypted === null || encrypted === "") {
      throw new Error("工坊 API 密钥加密失败，已中止保存");
    }
    return encrypted;
  }

  private async saveUnlocked(
    patch: Partial<Record<ApiChannelKind, unknown>>,
  ): Promise<WorkshopApiSettings> {
    const current = this.getSync();
    if (this.storageIssue?.readOnly === true || this.stickyBlocked !== null) {
      const blocked = this.stickyBlocked ?? this.storageIssue;
      const reason = blocked?.reason ?? "配置文件损坏";
      const suffix =
        blocked?.quarantineFile !== null && blocked?.quarantineFile !== undefined
          ? `（损坏文件已留存：${blocked.quarantineFile}）`
          : "";
      throw new Error(`工坊 API 通道配置处于只读保护，无法保存。${reason}${suffix}`);
    }
    const next: WorkshopApiSettings = {
      image:
        patch.image === undefined ? current.image : sanitizeChannel(patch.image, current.image),
      video:
        patch.video === undefined ? current.video : sanitizeChannel(patch.video, current.video),
    };
    const stored = {
      image: { ...next.image, apiKey: this.encodeKey(next.image.apiKey) },
      video: { ...next.video, apiKey: this.encodeKey(next.video.apiKey) },
    };
    const written = JSON.stringify(stored, null, 2);
    const previous = this.readText(this.file);
    if (previous.error !== null) {
      throw previous.error instanceof Error
        ? previous.error
        : new Error(errorText(previous.error, "读取工坊 API 通道配置失败"));
    }
    if (previous.raw !== null) {
      await this.write(this.backupFile, previous.raw);
    }
    await this.write(this.file, written);
    this.cache = next;
    this.cacheFingerprint = hash("sha1", written, "hex");
    this.storageIssue = null;
    this.stickyBlocked = null;
    this.lastLoggedKey = "";
    return next;
  }

  async save(patch: Partial<Record<ApiChannelKind, unknown>>): Promise<WorkshopApiSettings> {
    const run = this.saveChain.then(() => this.saveUnlocked(patch));
    this.saveChain = run.catch(() => undefined);
    return run;
  }
}

export function createWorkshopApiSettingsStore(
  options: WorkshopApiSettingsStoreOptions,
): WorkshopApiSettingsStore {
  return new WorkshopApiSettingsStoreImpl(options);
}

const singleton = createWorkshopApiSettingsStore({
  file: path.join(process.cwd(), "data", WORKSHOP_API_SETTINGS_FILE),
});

export function getWorkshopApiSettingsSync(): WorkshopApiSettings {
  return singleton.getSync();
}

export function getWorkshopApiSettingsStorageIssue(): WorkshopApiSettingsStorageIssue | null {
  return singleton.getStorageIssue();
}

export async function saveWorkshopApiSettings(
  patch: Partial<Record<ApiChannelKind, unknown>>,
): Promise<WorkshopApiSettings> {
  return singleton.save(patch);
}
