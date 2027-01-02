/**
 * 设置页备份提示条的可见契约：一份备份必须把「数据库 + 本机应用数据 + CAS 素材份数」
 * 一次念清。CAS 素材 0 个时不能长得跟完整备份一样 —— 存储根失联 / 挂成空壳时，
 * 用户要能当场看见这份备份不含任何素材。
 */
import type * as TanStackQuery from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mutateResult: { value: unknown } = { value: {} };

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    setting: {
      backupArtifactsCheck: { mutationOptions: () => ({ mutationKey: ["backupArtifactsCheck"] }) },
      backupCancelRestore: { mutationOptions: () => ({ mutationKey: ["backupCancelRestore"] }) },
      backupCreate: { mutationOptions: () => ({ mutationKey: ["backupCreate"] }) },
      backupImportFromDir: { mutationOptions: () => ({ mutationKey: ["backupImportFromDir"] }) },
      backupList: {
        queryOptions: () => ({ queryKey: ["backupList"] }),
      },
      backupRestore: { mutationOptions: () => ({ mutationKey: ["backupRestore"] }) },
    },
  }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof TanStackQuery>();
  return {
    ...actual,
    useQuery: () => ({
      data: { appDataBackups: [], backups: [], pending: null },
      error: null,
      isLoading: false,
      refetch: () => Promise.resolve(),
    }),
    useMutation: () => ({
      mutateAsync: () => Promise.resolve(mutateResult.value),
    }),
  };
});

import { useSettingsBackup } from "./use-settings-page-backup";

afterEach(cleanup);

async function runCreate(result: unknown): Promise<Array<[string, string]>> {
  mutateResult.value = result;
  const flashes: Array<[string, string]> = [];
  const { result: hook } = renderHook(() =>
    useSettingsBackup({
      showFlash: (kind, text) => {
        flashes.push([kind, text]);
      },
      statusQueriesEnabled: true,
    }),
  );
  await act(async () => {
    await hook.current.createBackupNow();
  });
  return flashes;
}

describe("备份提示条念 CAS 素材份数", () => {
  it("成功时一条提示讲清数据库 + 应用数据 + N 个 CAS 素材（复用 / 复制）", async () => {
    const flashes = await runCreate({
      appData: {
        bytes: 10,
        dir: "/data/backups/app-data-backup-x",
        files: 1,
        name: "app-data-backup-x",
        ok: true,
        pruned: [],
      },
      blobs: {
        casDirPresent: true,
        casEmpty: null,
        casIncluded: true,
        copied: 2,
        count: 5,
        skipped: 3,
      },
      file: "/data/backups/db-backup-x.sqlite",
      name: "db-backup-x.sqlite",
      ok: true,
      pruned: [],
      size: 1,
    });
    expect(flashes).toHaveLength(1);
    const [kind, text] = flashes[0]!;
    expect(kind).toBe("ok");
    expect(text).toContain("db-backup-x.sqlite");
    expect(text).toContain("app-data-backup-x");
    expect(text).toContain("5 个 CAS 素材（复用 3 / 复制 2）");
  });

  it("已配置的存储根里没有对象目录（盘可能挂成空壳）时显著告警", async () => {
    const flashes = await runCreate({
      appData: { ok: false, nothing: true },
      blobs: {
        casDirPresent: false,
        casEmpty: { level: "warn", text: "已配置的存储根 /mnt/nas 里没有 CAS 对象目录" },
        casIncluded: true,
        copied: 0,
        count: 0,
        skipped: 0,
      },
      file: "/data/backups/db-backup-x.sqlite",
      name: "db-backup-x.sqlite",
      ok: true,
      pruned: [],
      size: 1,
    });
    const [kind, text] = flashes[0]!;
    expect(kind).toBe("err");
    expect(text).toContain("不含 CAS 素材（0 个）");
    expect(text).toContain("/mnt/nas");
  });

  it("存储根失联时服务端返回失败，提示里带原因", async () => {
    const flashes = await runCreate({
      appData: { ok: false, nothing: true },
      name: "",
      ok: false,
      pruned: [],
      reason: "存储根不存在或挂载失联（/mnt/nas），不能备份 CAS 素材",
    });
    const [kind, text] = flashes[0]!;
    expect(kind).toBe("err");
    expect(text).toContain("挂载失联");
    expect(text).toContain("备份没能完成");
  });
});
