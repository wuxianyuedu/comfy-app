/**
 * 共享存储根：解析优先级、初始化标记、原子写、启动预检与一次性迁移。
 *
 * 全部落在临时目录里：不碰仓库自己的 `generated/` 与 `data/storage.json`。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GENERATED_ROOT_ENV,
  STORAGE_MARKER_FILE,
  atomicWriteFile,
  atomicWriteFileSync,
  initializeStorageRoot,
  readStorageConfig,
  resolveGeneratedStorage,
  storageConfigPath,
  storageMarkerPath,
  storageMarkerState,
} from "../scripts/launcher-core/storage-root.mjs";
import { runStoragePreflight } from "../scripts/launcher-core/storage-preflight.mjs";
import { migrateStorageRoot } from "../scripts/launcher-core/storage-root-migrate.mjs";
import { runStartupGates } from "../scripts/launcher-core/startup-gates.mjs";

let tmp = "";

function writeJson(file: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function writeFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function failureMessage(result: ReturnType<typeof runStoragePreflight>): string {
  if (result.ok) {
    throw new Error("预期存储根预检失败，实际通过");
  }
  return result.message;
}

function startupFailure(result: Awaited<ReturnType<typeof runStartupGates>>): {
  message: string;
  statusMessage: string;
} {
  if (result.ok) {
    throw new Error("预期启动预检失败，实际通过");
  }
  return result.error;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "storage-root-test-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("resolveGeneratedStorage / readStorageConfig", () => {
  it("优先级 env > data/storage.json root > 默认根；相对路径按 appRoot", () => {
    const appRoot = path.join(tmp, "app");
    writeJson(path.join(appRoot, "data", "storage.json"), {
      root: "shared/primary",
      previousRoots: ["../old-root", "shared/primary", "fallback"],
    });
    const fromConfig = resolveGeneratedStorage(appRoot, {});
    expect(fromConfig.root).toBe(path.resolve(appRoot, "shared/primary"));
    expect(fromConfig.previousRoots).toEqual([
      path.resolve(appRoot, "../old-root"),
      path.resolve(appRoot, "fallback"),
    ]);
    expect(fromConfig.source).toBe("config");

    const fromEnv = resolveGeneratedStorage(appRoot, {
      [GENERATED_ROOT_ENV]: "recovery/local",
    });
    expect(fromEnv.root).toBe(path.resolve(appRoot, "recovery/local"));
    expect(fromEnv.source).toBe("env");

    const fallback = resolveGeneratedStorage(path.join(tmp, "empty-app"), {});
    expect(fallback.root).toBe(path.resolve(tmp, "empty-app", "generated"));
    expect(fallback.source).toBe("default");
  });

  it("配置损坏且没有 env 恢复出口时抛错；有 env 覆盖时以 env 为准并记录 configError", () => {
    const appRoot = path.join(tmp, "broken-app");
    writeFile(storageConfigPath(appRoot), "{ broken");
    expect(readStorageConfig(appRoot).error).toContain("不是合法 JSON");
    expect(() => resolveGeneratedStorage(appRoot, {})).toThrow(/COMFYAPP_GENERATED_ROOT/);

    const resolved = resolveGeneratedStorage(appRoot, {
      [GENERATED_ROOT_ENV]: "recovery/local",
    });
    expect(resolved.root).toBe(path.resolve(appRoot, "recovery/local"));
    expect(resolved.configError).toContain("不是合法 JSON");
  });
});

describe("initializeStorageRoot / 原子写", () => {
  it("空目录初始化标记；非空未标记目录拒绝写入", () => {
    const emptyRoot = path.join(tmp, "empty-root");
    fs.mkdirSync(emptyRoot, { recursive: true });
    initializeStorageRoot(emptyRoot);
    expect(storageMarkerState(emptyRoot).ok).toBe(true);
    const marker: unknown = JSON.parse(fs.readFileSync(storageMarkerPath(emptyRoot), "utf8"));
    expect(marker).toEqual({ kind: "comfyapp-storage", version: 1 });

    const nonEmpty = path.join(tmp, "non-empty-root");
    writeFile(path.join(nonEmpty, "artifact.png"), "bytes");
    expect(() => initializeStorageRoot(nonEmpty)).toThrow(/拒绝直接写入任意非空未标记目录/);
    expect(fs.existsSync(storageMarkerPath(nonEmpty))).toBe(false);
  });

  it("原子写覆盖已有文件且不留下临时文件", async () => {
    const file = path.join(tmp, "atomic.txt");
    atomicWriteFileSync(file, "first");
    atomicWriteFileSync(file, "second");
    expect(fs.readFileSync(file, "utf8")).toBe("second");
    await atomicWriteFile(file, "third");
    expect(fs.readFileSync(file, "utf8")).toBe("third");
    const siblings = fs.readdirSync(tmp).filter((name) => name.includes(".tmp"));
    expect(siblings).toEqual([]);
  });
});

describe("runStoragePreflight", () => {
  it("默认根（含历史已有文件、尚无标记）自动初始化并通过", () => {
    const appRoot = path.join(tmp, "default-app");
    writeFile(path.join(appRoot, "generated", "old", "img.png"), "png");
    const result = runStoragePreflight({ appRoot, env: {} });
    expect(result.ok).toBe(true);
    expect(storageMarkerState(path.join(appRoot, "generated")).ok).toBe(true);
  });

  it("显式配置的根不存在（挂载失联）即失败，带当前根与恢复出口，不静默回退本机", () => {
    const appRoot = path.join(tmp, "missing-root-app");
    const missing = path.join(tmp, "unmounted-nas");
    const result = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: missing },
    });
    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error("应当失败");
    }
    expect(result.message).toContain(missing);
    expect(result.message).toContain("COMFYAPP_GENERATED_ROOT");
    expect(fs.existsSync(path.join(appRoot, "generated"))).toBe(false);
  });

  it("非空未标记目录（未初始化）即失败；带合法标记的根通过且探针不残留文件", () => {
    const appRoot = path.join(tmp, "uninit-app");
    const target = path.join(tmp, "nas-share");
    writeFile(path.join(target, "someone-elses.txt"), "data");
    const blocked = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: target },
    });
    const blockedMessage = failureMessage(blocked);
    expect(blockedMessage).toContain("未初始化");
    expect(blockedMessage).toContain(target);
    expect(blockedMessage).toContain("COMFYAPP_GENERATED_ROOT");
    expect(fs.existsSync(storageMarkerPath(target))).toBe(false);

    const initialized = path.join(tmp, "nas-share-initialized");
    initializeStorageRoot(initialized);
    const passed = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: initialized },
    });
    expect(passed.ok).toBe(true);
    expect(
      fs.readdirSync(initialized).filter((name) => name.includes("comfyapp-preflight")),
    ).toEqual([]);
  });

  it("不可写 / 原子 rename 不可用 -> 失败；剩余空间不足 -> 失败", () => {
    const appRoot = path.join(tmp, "probe-app");
    const target = path.join(tmp, "probe-root");
    initializeStorageRoot(target);
    const renameSpy = vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw Object.assign(new Error("EPERM: rename denied"), { code: "EPERM" });
    });
    const renameFailed = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: target },
    });
    const renameMessage = failureMessage(renameFailed);
    expect(renameMessage).toContain("原子 rename");
    expect(renameMessage).toContain("COMFYAPP_GENERATED_ROOT");
    renameSpy.mockRestore();

    const statfsSpy = vi.spyOn(fs, "statfsSync").mockReturnValue({
      bavail: 1,
      bfree: 1,
      blocks: 1,
      bsize: 1,
      ffree: 1,
      files: 1,
      frsize: 1,
      type: 0,
    });
    const lowSpace = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: target },
    });
    const lowSpaceMessage = failureMessage(lowSpace);
    expect(lowSpaceMessage).toContain("存储空间不足");
    expect(lowSpaceMessage).toContain("COMFYAPP_GENERATED_ROOT");
    statfsSpy.mockRestore();
  });

  it("探针 fsync 失败即阻断；可用空间读数失败显式告警而非吞掉", () => {
    const appRoot = path.join(tmp, "fsync-app");
    const target = path.join(tmp, "fsync-root");
    initializeStorageRoot(target);
    const fsyncSpy = vi.spyOn(fs, "fsyncSync").mockImplementation(() => {
      throw Object.assign(new Error("EIO: fsync failed"), { code: "EIO" });
    });
    const fsyncFailed = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: target },
    });
    const fsyncMessage = failureMessage(fsyncFailed);
    expect(fsyncMessage).toContain("fsync");
    expect(fsyncMessage).toContain("COMFYAPP_GENERATED_ROOT");
    fsyncSpy.mockRestore();

    const statfsSpy = vi.spyOn(fs, "statfsSync").mockImplementation(() => {
      throw Object.assign(new Error("ENOSYS: statfs unavailable"), { code: "ENOSYS" });
    });
    const warned = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: target },
    });
    statfsSpy.mockRestore();
    expect(warned.ok).toBe(true);
    if (!warned.ok) {
      throw new Error("空间读数失败只告警，不应阻断");
    }
    expect(warned.warnings.some((line) => line.includes("可用空间读数失败"))).toBe(true);
  });

  it("存储根与 data/ / DATABASE_URL 相交或 DATABASE_URL 为 UNC 网络路径 -> 阻断", () => {
    const appRoot = path.join(tmp, "overlap-app");
    const dataRoot = path.join(appRoot, "data", "shared");
    initializeStorageRoot(dataRoot);
    const dataOverlap = runStoragePreflight({
      appRoot,
      env: { [GENERATED_ROOT_ENV]: dataRoot },
    });
    expect(failureMessage(dataOverlap)).toContain("data/");
    expect(failureMessage(dataOverlap)).toContain("COMFYAPP_GENERATED_ROOT");

    const repoRoot = path.join(tmp, "db-overlap-app");
    const storageRoot = path.join(repoRoot, "generated");
    initializeStorageRoot(storageRoot);
    const dbOverlap = runStoragePreflight({
      appRoot: repoRoot,
      env: {
        [GENERATED_ROOT_ENV]: storageRoot,
        DATABASE_URL: `file:${path.join(storageRoot, "db.sqlite")}`,
      },
    });
    expect(failureMessage(dbOverlap)).toContain("DATABASE_URL");

    const uncRoot = path.join(tmp, "unc-app", "storage");
    initializeStorageRoot(uncRoot);
    const unc = runStoragePreflight({
      appRoot: path.join(tmp, "unc-app"),
      env: {
        [GENERATED_ROOT_ENV]: uncRoot,
        DATABASE_URL: "file://server/share/db.sqlite",
      },
    });
    expect(failureMessage(unc)).toContain("UNC");
    expect(failureMessage(unc)).toContain("COMFYAPP_GENERATED_ROOT");
  });
});

describe("migrateStorageRoot", () => {
  function seedSource(source: string): void {
    writeFile(path.join(source, "films", "f1.mp4"), "mp4-bytes");
    writeFile(path.join(source, "image", "t1", "img_0.png"), "png-bytes");
  }

  it("copy → 校验 → 原子切换配置 → 保留旧根只读；重跑幂等", async () => {
    const appRoot = path.join(tmp, "migrate-app");
    const source = path.join(appRoot, "generated");
    seedSource(source);
    const target = path.join(tmp, "nas", "comfy-root");
    fs.mkdirSync(target, { recursive: true });

    const report = await migrateStorageRoot({ appRoot, root: target, env: {} });
    expect(report.status).toBe("migrated");
    expect(report.root).toBe(target);
    expect(report.previousRoots).toEqual([source]);
    expect(report.copied).toBe(2);
    expect(report.verified).toBe(2);
    expect(report.skipped).toBe(0);

    expect(fs.readFileSync(path.join(target, "films", "f1.mp4"), "utf8")).toBe("mp4-bytes");
    expect(storageMarkerState(target).ok).toBe(true);
    // 旧根原样保留，不搬空也不删除
    expect(fs.readFileSync(path.join(source, "films", "f1.mp4"), "utf8")).toBe("mp4-bytes");
    expect(fs.existsSync(path.join(target, ".comfyapp-storage-migration.json"))).toBe(false);

    const config = readStorageConfig(appRoot);
    expect(config.error).toBeNull();
    expect(config.config.root).toBe(target);
    expect(config.config.previousRoots).toEqual([source]);
    expect(resolveGeneratedStorage(appRoot, {})).toMatchObject({
      root: target,
      previousRoots: [source],
      source: "config",
    });

    const again = await migrateStorageRoot({ appRoot, root: target, env: {} });
    expect(again.status).toBe("already-migrated");
    expect(again.root).toBe(target);
  });

  it("目标根未初始化但非空 -> 拒绝；目标不存在 -> 拒绝且不新建", async () => {
    const appRoot = path.join(tmp, "migrate-refuse-app");
    seedSource(path.join(appRoot, "generated"));
    const nonEmpty = path.join(tmp, "non-empty-target");
    writeFile(path.join(nonEmpty, "other.txt"), "other");
    await expect(migrateStorageRoot({ appRoot, root: nonEmpty, env: {} })).rejects.toThrow(
      /非空未标记目录/,
    );

    const missing = path.join(tmp, "missing-target");
    await expect(migrateStorageRoot({ appRoot, root: missing, env: {} })).rejects.toThrow(
      /迁移目标根不存在/,
    );
    expect(fs.existsSync(missing)).toBe(false);
  });

  it("迁移中断（复制失败）后配置不切换；重跑继续并最终校验通过", async () => {
    const appRoot = path.join(tmp, "migrate-interrupt-app");
    const source = path.join(appRoot, "generated");
    seedSource(source);
    const target = path.join(tmp, "interrupt-target");
    initializeStorageRoot(target);
    const originalCopyFile = fs.promises.copyFile.bind(fs.promises);
    const copySpy = vi
      .spyOn(fs.promises, "copyFile")
      .mockImplementation(async (sourceFile, destinationFile, mode) => {
        if (String(destinationFile).includes("img_0.png")) {
          throw Object.assign(new Error("模拟中断"), { code: "EIO" });
        }
        return originalCopyFile(sourceFile, destinationFile, mode);
      });

    await expect(migrateStorageRoot({ appRoot, root: target, env: {} })).rejects.toThrow(
      /模拟中断/,
    );
    copySpy.mockRestore();
    const beforeConfig = readStorageConfig(appRoot);
    expect(beforeConfig.config.root).toBeNull();
    expect(fs.existsSync(path.join(target, ".comfyapp-storage-migration.json"))).toBe(true);
    expect(fs.existsSync(path.join(target, "films", "f1.mp4"))).toBe(true);
    expect(fs.existsSync(path.join(target, "image", "t1", "img_0.png"))).toBe(false);

    const resumed = await migrateStorageRoot({ appRoot, root: target, env: {} });
    expect(resumed.status).toBe("migrated");
    expect(resumed.verified).toBe(2);
    expect(resumed.skipped).toBe(1);
    expect(resumed.copied).toBe(1);
    const afterConfig = readStorageConfig(appRoot);
    expect(afterConfig.config.root).toBe(target);
    expect(afterConfig.config.previousRoots).toEqual([source]);
  });

  it("迁移目标与 data/ 相交或包含在当前主根内 -> 拒绝且不写目标", async () => {
    const appRoot = path.join(tmp, "migrate-isolation-app");
    const source = path.join(appRoot, "generated");
    seedSource(source);
    await expect(
      migrateStorageRoot({ appRoot, root: path.join(appRoot, "data", "target"), env: {} }),
    ).rejects.toThrow(/data\//);
    await expect(
      migrateStorageRoot({ appRoot, root: path.join(source, "nested"), env: {} }),
    ).rejects.toThrow(/相互包含/);
    expect(fs.existsSync(path.join(appRoot, "data", "target"))).toBe(false);
    expect(fs.existsSync(path.join(source, "nested"))).toBe(false);
  });

  it("带标记目标里已有同名不同内容且无迁移记录 -> 拒绝覆盖，配置不动", async () => {
    const appRoot = path.join(tmp, "migrate-conflict-app");
    const source = path.join(appRoot, "generated");
    seedSource(source);
    const target = path.join(tmp, "conflict-target");
    initializeStorageRoot(target);
    writeFile(path.join(target, "films", "f1.mp4"), "different-bytes");
    await expect(migrateStorageRoot({ appRoot, root: target, env: {} })).rejects.toThrow(
      /拒绝覆盖/,
    );
    expect(readStorageConfig(appRoot).config.root).toBeNull();
    expect(fs.existsSync(path.join(target, ".comfyapp-storage-migration.json"))).toBe(false);
  });
});

describe("启动预检接线", () => {
  function gateCtx(
    checkStorageRoot: () => {
      error: string | null;
      root: string | null;
      warning: string | null;
    },
  ) {
    return {
      log: () => undefined,
      root: tmp,
      status: () => undefined,
      reapStaleSession: () => Promise.resolve(null),
      claimSession: (): "claimed" => "claimed",
      isSessionOwnerAlive: () => false,
      clearSession: () => undefined,
      readSession: () => null,
      checkEnvFile: () => null,
      envInitHint: () => null,
      checkStorageRoot,
      runToolchainGate: () => null,
      syncDependencies: () => Promise.resolve(null),
      applyPendingRestoreAtBoot: () => ({ status: "nothing-to-do" }) as const,
      resolveAppPort: () => 3311,
    };
  }

  it("runStartupGates 在起服务前调用 checkStorageRoot；失败即阻断并带恢复出口", async () => {
    const fakeRoot = path.win32.join("Z:", "nas", "generated");
    const message = [
      "存储根预检失败：存储根不存在或挂载失联",
      `当前存储根：${fakeRoot}`,
      `手动恢复出口：设置环境变量 ${GENERATED_ROOT_ENV}=<可写本机目录> 后重新启动`,
    ].join(String.fromCharCode(10));
    const result = await runStartupGates(
      gateCtx(() => ({ error: message, warning: null, root: fakeRoot })),
      { portOrNull: null, mode: "web" },
    );
    const failure = startupFailure(result);
    expect(failure.message).toContain(`当前存储根：${fakeRoot}`);
    expect(failure.message).toContain("COMFYAPP_GENERATED_ROOT");
    expect(failure.statusMessage).toContain("存储根预检失败");
  });

  it("告警只念不拦：checkStorageRoot 返回 warning 时仍继续启动", async () => {
    const lines: Array<string> = [];
    const ctx = {
      ...gateCtx(() => ({ error: null, warning: "剩余空间偏低", root: tmp })),
      log: (line: string) => lines.push(line),
    };
    const result = await runStartupGates(ctx, { portOrNull: null, mode: "web" });
    expect(result.ok).toBe(true);
    expect(lines.some((line) => line.includes("剩余空间偏低"))).toBe(true);
    expect(lines.some((line) => line.includes("存储根预检通过"))).toBe(true);
  });

  it("启动桥段在起服务前调用存储根预检（默认接真实实现，ctx 可替换）", () => {
    const gates = fs.readFileSync(
      path.join(process.cwd(), "scripts", "launcher-core", "startup-gates.mjs"),
      "utf8",
    );
    expect(gates).toContain("runStoragePreflightGate(root)");
    expect(gates).toContain("ctx.checkStorageRoot");
    const preflight = fs.readFileSync(
      path.join(process.cwd(), "scripts", "launcher-core", "preflight.mjs"),
      "utf8",
    );
    expect(preflight).toContain("runStoragePreflight(");
    const launcher = fs.readFileSync(
      path.join(process.cwd(), "scripts", "dev-launcher.mjs"),
      "utf8",
    );
    expect(launcher).toContain("runStartupGates(");
    expect(launcher.indexOf("await runStartupGates(")).toBeLessThan(
      launcher.indexOf("bootDevServerStage("),
    );
  });
});

describe("标记文件名与布局常量", () => {
  it("初始化标记与配置路径形状固定", () => {
    expect(STORAGE_MARKER_FILE).toBe(".comfyapp-storage.json");
    expect(path.basename(storageConfigPath(tmp))).toBe("storage.json");
    expect(path.dirname(storageConfigPath(tmp))).toBe(path.join(tmp, "data"));
  });
});
