/* sequential-await: 清理临时目录必须逐条串行等待，保持用例结束顺序 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { atomicWriteText } from "./atomic-write.server";
import { createWorkshopApiSettingsStore } from "./api-channel-settings.server";
import type { WorkshopApiSettingsStore, WorkshopSecretCodec } from "./api-channel-settings-types";
import { isPlainRecord } from "~/lib/is-record";
import type { WorkshopApiSettings } from "./api-channel-core";

const DEFAULTS: WorkshopApiSettings = {
  image: { apiKey: "", baseUrl: "", model: "", path: "/images/generations" },
  video: { apiKey: "", baseUrl: "", model: "", path: "/videos/generations" },
};

/** 测试用可逆编解码：落盘密文可辨认、可精确构造解密失败。 */
const TEST_CODEC: WorkshopSecretCodec = {
  decrypt: (value) => {
    if (!value.startsWith("enc:v1:x:")) {
      return null;
    }
    const body = value.slice("enc:v1:x:".length);
    if (body === "" || !/^[A-Za-z0-9+/]+=*$/.test(body)) {
      return null;
    }
    return Buffer.from(body, "base64").toString("utf8");
  },
  encrypt: (value) => `enc:v1:x:${Buffer.from(value, "utf8").toString("base64")}`,
  isEncrypted: (value) => value.startsWith("enc:v1:"),
};

type Harness = {
  backup: string;
  dir: string;
  errors: Array<{ fields: Record<string, unknown> | undefined; message: string }>;
  file: string;
  store: WorkshopApiSettingsStore;
  warnings: Array<{ fields: Record<string, unknown> | undefined; message: string }>;
};

const tempDirs: Array<string> = [];

function storedKey(rawText: string, channel: "image" | "video"): string {
  const parsed: unknown = JSON.parse(rawText);
  if (!isPlainRecord(parsed)) {
    throw new Error("存储文件不是对象");
  }
  const channelValue = parsed[channel];
  if (!isPlainRecord(channelValue) || typeof channelValue["apiKey"] !== "string") {
    throw new Error(`通道 ${channel} 缺少 apiKey 字段`);
  }
  return channelValue["apiKey"];
}

async function makeHarness(
  options: { failAllWrites?: boolean; failWrite?: (file: string) => boolean } = {},
): Promise<Harness> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "workshop-api-settings-"));
  tempDirs.push(dir);
  const file = path.join(dir, "workshop-api-settings.json");
  const backup = `${file}.bak`;
  const warnings: Harness["warnings"] = [];
  const errors: Harness["errors"] = [];
  const store = createWorkshopApiSettingsStore({
    codec: TEST_CODEC,
    defaults: DEFAULTS,
    file,
    log: {
      error: (message, fields) => {
        errors.push({ fields, message });
      },
      warn: (message, fields) => {
        warnings.push({ fields, message });
      },
    },
    writeAtomic: async (target, text) => {
      if (options.failAllWrites === true || options.failWrite?.(target) === true) {
        throw new Error("磁盘已满");
      }
      await atomicWriteText(target, text, { mode: 0o600 });
    },
  });
  return { backup, dir, errors, file, store, warnings };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await fs.rm(dir, { force: true, recursive: true });
    }
  }
});

describe("工坊 API 通道配置持久化", () => {
  it("保存时加密 apiKey、写主文件并保留上一版 .bak", async () => {
    const h = await makeHarness();
    const first = await h.store.save({
      image: { apiKey: "sk-image-1", baseUrl: "https://img.example", model: "img-1" },
    });
    expect(first.image.apiKey).toBe("sk-image-1");
    const rawFirst = await fs.readFile(h.file, "utf8");
    expect(rawFirst).not.toContain("sk-image-1");
    expect(storedKey(rawFirst, "image")).toMatch(/^enc:v1:/);
    await expect(fs.access(h.backup)).rejects.toThrow();

    await h.store.save({
      video: { apiKey: "sk-video-2", baseUrl: "https://vid.example", model: "vid-2" },
    });
    const backupRaw = await fs.readFile(h.backup, "utf8");
    expect(backupRaw).toBe(rawFirst);
    const rawSecond = await fs.readFile(h.file, "utf8");
    expect(rawSecond).not.toContain("sk-video-2");
    expect(h.store.getSync().image.apiKey).toBe("sk-image-1");
    expect(h.store.getSync().video.apiKey).toBe("sk-video-2");
    expect(h.store.getStorageIssue()).toBeNull();
  });

  it.runIf(process.platform !== "win32")("文件权限收紧到当前用户读写（0600）", async () => {
    const h = await makeHarness();
    await h.store.save({
      image: { apiKey: "sk-image", baseUrl: "https://img.example", model: "img" },
    });
    const stat = await fs.stat(h.file);
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it("陈旧明文 apiKey 读取兼容，下一次保存自动迁移为密文", async () => {
    const h = await makeHarness();
    await fs.writeFile(
      h.file,
      JSON.stringify({
        image: {
          apiKey: "plain-legacy-key",
          baseUrl: "https://img.example",
          model: "img",
          path: "/images/generations",
        },
        video: { apiKey: "", baseUrl: "", model: "", path: "/videos/generations" },
      }),
      "utf8",
    );
    expect(h.store.getSync().image.apiKey).toBe("plain-legacy-key");
    await h.store.save({ video: { model: "v2" } });
    const raw = await fs.readFile(h.file, "utf8");
    expect(raw).not.toContain("plain-legacy-key");
    expect(h.store.getSync().image.apiKey).toBe("plain-legacy-key");
  });

  it("半截 JSON：隔离坏文件、无备份时进入只读保护，保存不得清空密钥或覆盖现场", async () => {
    const h = await makeHarness();
    const truncated = '{"image":{"apiKey":"enc:v1:x:sk-old","baseUrl":"https://img';
    await fs.writeFile(h.file, truncated, "utf8");
    const settings = h.store.getSync();
    expect(settings.image.apiKey).toBe("");
    const issue = h.store.getStorageIssue();
    expect(issue).not.toBeNull();
    expect(issue?.readOnly).toBe(true);
    expect(issue?.recoveredFromBackup).toBe(false);
    expect(h.errors.length).toBeGreaterThan(0);

    const files = await fs.readdir(h.dir);
    const quarantined = files.find((name) => name.includes(".corrupt-"));
    expect(quarantined).toBeDefined();
    expect(await fs.readFile(path.join(h.dir, quarantined ?? ""), "utf8")).toBe(truncated);

    await expect(
      h.store.save({
        image: { baseUrl: "https://new.example", model: "new", apiKey: "sk-new" },
      }),
    ).rejects.toThrow("只读保护");
    expect(h.store.getStorageIssue()?.readOnly).toBe(true);
    await expect(fs.access(h.file)).rejects.toThrow();
  });

  it("隔离后的损坏留档在重启后仍触发只读保护，不把默认值当可写配置", async () => {
    const h = await makeHarness();
    await fs.writeFile(h.file, '{"image":', "utf8");
    expect(h.store.getStorageIssue()?.readOnly).toBe(true);
    const restarted = createWorkshopApiSettingsStore({
      codec: TEST_CODEC,
      defaults: DEFAULTS,
      file: h.file,
    });
    const issue = restarted.getStorageIssue();
    expect(issue?.readOnly).toBe(true);
    expect(issue?.quarantineFile).toContain(".corrupt-");
    await expect(
      restarted.save({ image: { baseUrl: "https://new.example", apiKey: "sk-new" } }),
    ).rejects.toThrow("只读保护");
  });

  it("主文件损坏时从 .bak 恢复旧配置，损坏后保存不清空原有通道密钥", async () => {
    const h = await makeHarness();
    await h.store.save({
      image: { apiKey: "sk-image-prev", baseUrl: "https://img.example", model: "img-1" },
      video: { apiKey: "sk-video-prev", baseUrl: "https://vid.example", model: "vid-1" },
    });
    // 第二次保存生成上一版 .bak（含两个通道密钥）
    await h.store.save({ video: { model: "vid-2" } });
    await fs.writeFile(h.file, '{"image":', "utf8");

    const recovered = h.store.getSync();
    expect(recovered.image.apiKey).toBe("sk-image-prev");
    expect(recovered.video.apiKey).toBe("sk-video-prev");
    const issue = h.store.getStorageIssue();
    expect(issue?.recoveredFromBackup).toBe(true);
    expect(issue?.readOnly).toBe(false);
    expect(issue?.quarantineFile).toContain(".corrupt-");
    expect(h.warnings.length).toBeGreaterThan(0);

    await h.store.save({ video: { model: "vid-3" } });
    const finalSettings = h.store.getSync();
    expect(finalSettings.image.apiKey).toBe("sk-image-prev");
    expect(finalSettings.video.apiKey).toBe("sk-video-prev");
    expect(finalSettings.video.model).toBe("vid-3");
    expect(h.store.getStorageIssue()).toBeNull();
  });

  it("主文件缺失但备份有效：启动读取即可从备份恢复", async () => {
    const h = await makeHarness();
    await h.store.save({
      image: { apiKey: "sk-image", baseUrl: "https://img.example", model: "img" },
    });
    await h.store.save({ video: { model: "vid" } });
    await fs.rm(h.file, { force: true });
    const recovered = h.store.getSync();
    expect(recovered.image.apiKey).toBe("sk-image");
    expect(h.store.getStorageIssue()?.recoveredFromBackup).toBe(true);
  });

  it("写盘失败：原文件与内存缓存保持不变", async () => {
    let fail = false;
    const h = await makeHarness({ failWrite: () => fail });
    await h.store.save({
      image: { apiKey: "sk-original", baseUrl: "https://img.example", model: "img-1" },
    });
    const beforeRaw = await fs.readFile(h.file, "utf8");
    fail = true;
    await expect(
      h.store.save({
        image: { apiKey: "sk-replacement", baseUrl: "https://img2.example", model: "img-2" },
      }),
    ).rejects.toThrow("磁盘已满");
    expect(await fs.readFile(h.file, "utf8")).toBe(beforeRaw);
    expect(h.store.getSync().image.apiKey).toBe("sk-original");
    expect(h.store.getSync().image.baseUrl).toBe("https://img.example");
  });

  it("并发保存串行化：两个通道各自 patch 都保留，不互相覆盖", async () => {
    const h = await makeHarness();
    await Promise.all([
      h.store.save({
        image: { apiKey: "sk-image", baseUrl: "https://img.example", model: "img" },
      }),
      h.store.save({
        video: { apiKey: "sk-video", baseUrl: "https://vid.example", model: "vid" },
      }),
    ]);
    const settings = h.store.getSync();
    expect(settings.image.apiKey).toBe("sk-image");
    expect(settings.image.baseUrl).toBe("https://img.example");
    expect(settings.video.apiKey).toBe("sk-video");
    expect(settings.video.baseUrl).toBe("https://vid.example");
    const raw = await fs.readFile(h.file, "utf8");
    expect(raw).not.toContain("sk-image");
    expect(raw).not.toContain("sk-video");
  });

  it("密文解密失败如实报错并进入只读保护，不当作空密钥保存", async () => {
    const h = await makeHarness();
    await fs.writeFile(
      h.file,
      JSON.stringify({
        image: {
          apiKey: "enc:v1:broken-ciphertext",
          baseUrl: "https://img.example",
          model: "img",
          path: "/images/generations",
        },
        video: { apiKey: "", baseUrl: "", model: "", path: "/videos/generations" },
      }),
      "utf8",
    );
    const issue = h.store.getStorageIssue();
    expect(issue?.readOnly).toBe(true);
    expect(issue?.reason).toContain("解密失败");
    await expect(h.store.save({ image: { baseUrl: "https://new.example" } })).rejects.toThrow(
      "只读保护",
    );
  });

  it("损坏后缺少备份且隔离失败：只读保护持续生效，不落到默认值可写", async () => {
    const h = await makeHarness();
    await fs.writeFile(h.file, "{broken", "utf8");
    await fs.chmod(h.file, 0o444);
    expect(h.store.getStorageIssue()?.readOnly).toBe(true);
    await expect(h.store.save({ image: { baseUrl: "https://x" } })).rejects.toThrow();
  });
});
