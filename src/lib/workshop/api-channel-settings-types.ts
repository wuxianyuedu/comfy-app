import type { Logger } from "~/lib/core/logger";
import type { WorkshopApiSettings } from "./api-channel-core";
import type { ApiChannelKind } from "./api-channel-shared";

export type WorkshopApiSettingsStorageIssue = {
  /** 隔离的损坏文件路径（改名留存）；未写成或无需隔离时为 null。 */
  quarantineFile: string | null;
  /** true = 处于只读保护，保存请求会被拒绝，避免用默认值覆盖原有密钥。 */
  readOnly: boolean;
  reason: string;
  /** 是否已从 `.bak` 备份额外恢复出可用配置。 */
  recoveredFromBackup: boolean;
};

export type WorkshopSecretCodec = {
  decrypt: (value: string) => string | null;
  encrypt: (value: string) => string | null;
  isEncrypted: (value: string) => boolean;
};

export type WorkshopApiSettingsStoreOptions = {
  codec?: WorkshopSecretCodec;
  defaults?: WorkshopApiSettings;
  file: string;
  log?: Pick<Logger, "error" | "warn">;
  writeAtomic?: (file: string, text: string) => Promise<void>;
};

export type WorkshopApiSettingsStore = {
  getStorageIssue(): WorkshopApiSettingsStorageIssue | null;
  getSync(): WorkshopApiSettings;
  save(patch: Partial<Record<ApiChannelKind, unknown>>): Promise<WorkshopApiSettings>;
};
