/**
 * `BackupSection` 的可见行为契约（规范 17 §17.2 第③层视图）。唯一风险是把「恢复」说成已发生：
 * 恢复是两步（写标记 → 下次启动换文件），弹「恢复成功」会让用户刷新后发现数据没变。
 * 断言指向「界面说清下一步」：无备份给引导、点恢复先出确认、已登记的说「重启应用后生效」且按钮禁点。
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

import type { ReadySettingsPageController } from "../hooks/use-settings-page";

import { BackupSection } from "./BackupSection";

afterEach(cleanup);

/** 本分区只读备份清单那几格；接口其余成员（LLM / 更新 / 日志等）与本节无关。 */
function isBackupSectionController(v: unknown): v is ReadySettingsPageController {
  return (
    isRecord(v) &&
    Array.isArray(v["backups"]) &&
    typeof v["backupBusy"] === "boolean" &&
    typeof v["backupListLoading"] === "boolean" &&
    (v["backupListError"] === null || typeof v["backupListError"] === "string") &&
    typeof v["retryBackupList"] === "function" &&
    typeof v["restoreBusy"] === "boolean" &&
    typeof v["createBackupNow"] === "function" &&
    typeof v["cancelRestore"] === "function" &&
    typeof v["restoreFrom"] === "function" &&
    typeof v["artifactsCheckBusy"] === "boolean" &&
    typeof v["checkArtifactsNow"] === "function"
  );
}

function controller(
  overrides: Partial<ReadySettingsPageController> = {},
): ReadySettingsPageController {
  const stub: unknown = {
    backups: [],
    appDataBackups: [],
    cancelRestore: vi.fn(() => Promise.resolve()),
    lastRestoreResult: null,
    lastRestore: null,
    lastArtifactsCheck: null,
    pendingRestore: null,
    pendingMarkerError: null,
    backupListLoading: false,
    backupListError: null,
    retryBackupList: vi.fn(),
    artifactsCheckBusy: false,
    backupBusy: false,
    restoreBusy: false,
    importBusy: false,
    checkArtifactsNow: vi.fn(() => undefined),
    importFromDir: vi.fn(() => undefined),
    createBackupNow: vi.fn(() => undefined),
    restoreFrom: vi.fn(() => undefined),
    ...overrides,
  };
  if (!isBackupSectionController(stub)) {
    throw new Error("备份分区的 controller 替身缺少本分区要读的字段");
  }
  return stub;
}

const oneBackup = [
  {
    name: "db-backup-20261010-120000.sqlite",
    size: 8192,
    at: 0,
    hasAppData: false,
    pairedAppDataDir: null,
  },
];

describe("备份清单", () => {
  it("还没有备份时给出「立即备份」这条路，而不是一片空白", () => {
    render(<BackupSection c={controller()} />);
    expect(screen.getByText(/还没有备份/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "立即备份" })).toBeTruthy();
  });

  it("读取清单期间说的是「正在读取」，并铺同形骨架", () => {
    render(<BackupSection c={controller({ backupListLoading: true })} />);
    expect(screen.getByText(/正在读取备份清单/)).toBeTruthy();
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText(/还没有备份/)).toBeNull();
  });

  it("读取失败时有原因与重新读取出口，不冒充空清单（#5966）", () => {
    const retryBackupList = vi.fn();
    render(<BackupSection c={controller({ backupListError: "磁盘不可读", retryBackupList })} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/读取备份清单失败：磁盘不可读/);
    expect(screen.getByRole("alert")).toHaveTextContent(/data\/backups 权限/);
    expect(screen.queryByText(/还没有备份/)).toBeNull();
    screen.getByRole("button", { name: "重新读取" }).click();
    expect(retryBackupList).toHaveBeenCalledTimes(1);
  });

  it("没有同刻应用数据备份时，不把每一行都标成「含应用数据」（#5966）", () => {
    render(<BackupSection c={controller({ backups: oneBackup, appDataBackups: [] })} />);
    expect(screen.queryByText(/· 含应用数据/)).toBeNull();
  });

  it("同秒 base 与 -2 两套备份各自按服务端配对标注，不串台", async () => {
    const restoreFrom = vi.fn(() => Promise.resolve());
    render(
      <BackupSection
        c={controller({
          backups: [
            {
              name: "db-backup-20261010-120000-2.sqlite",
              size: 8192,
              at: 0,
              hasAppData: true,
              pairedAppDataDir: "app-data-backup-20261010-120000-2",
            },
            {
              name: "db-backup-20261010-120000.sqlite",
              size: 8192,
              at: 0,
              hasAppData: false,
              pairedAppDataDir: null,
            },
          ],
          appDataBackups: [
            { name: "app-data-backup-20261010-120000", at: 0, files: 1, bytes: 10 },
            { name: "app-data-backup-20261010-120000-2", at: 0, files: 1, bytes: 10 },
          ],
          restoreFrom,
        })}
      />,
    );
    const tagged = screen.getAllByText(/· 含应用数据/);
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.closest("div")?.textContent).toContain("db-backup-20261010-120000-2.sqlite");

    /* 即使 c.appDataBackups 里同时有 base 与 -2 两套，也要用服务端给的精确配对。 */
    const restores = screen.getAllByRole("button", { name: "用这一份恢复" });
    const firstRestore = restores[0];
    expect(firstRestore).toBeTruthy();
    if (!firstRestore) {
      return;
    }
    await userEvent.click(firstRestore);
    await userEvent.click(screen.getByRole("button", { name: "确认登记" }));
    expect(restoreFrom).toHaveBeenCalledWith(
      "db-backup-20261010-120000-2.sqlite",
      "app-data-backup-20261010-120000-2",
    );
  });

  it("每份备份带名字与大小，各有一个恢复入口", () => {
    render(<BackupSection c={controller({ backups: oneBackup })} />);
    expect(screen.getByText("db-backup-20261010-120000.sqlite")).toBeTruthy();
    /* 大小走 `~/lib/format-bytes`：8192 → "8 KB"（KB 档取整）。 */
    expect(screen.getByText(/8 KB/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "用这一份恢复" })).toBeTruthy();
  });
});

describe("恢复是两步，界面必须说清", () => {
  it("点恢复先确认，不直接登记", async () => {
    const restoreFrom = vi.fn(() => Promise.resolve());
    render(<BackupSection c={controller({ backups: oneBackup, restoreFrom })} />);

    const restore = screen.getByRole("button", { name: "用这一份恢复" });
    expect(restore.className).toContain("h-6");
    await userEvent.click(restore);
    // 还没登记
    expect(restoreFrom).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/确认登记从/)).toBeTruthy();
    /* 确认区就在这一行下方，且焦点直接落到确认键。 */
    expect(screen.getByRole("button", { name: "确认登记" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "确认登记" }).className).toContain("h-6");

    await userEvent.click(screen.getByRole("button", { name: "确认登记" }));
    /* 无配对的应用数据备份时，第二参（appDataDir）是 null。 */
    expect(restoreFrom).toHaveBeenCalledWith("db-backup-20261010-120000.sqlite", null);
  });

  it("取消就真的不登记", async () => {
    const restoreFrom = vi.fn(() => Promise.resolve());
    render(<BackupSection c={controller({ backups: oneBackup, restoreFrom })} />);
    await userEvent.click(screen.getByRole("button", { name: "用这一份恢复" }));
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(restoreFrom).not.toHaveBeenCalled();
    expect(screen.queryByText(/确认登记从/)).toBeNull();
  });

  it("已登记时说的是「重启应用后生效」，并给出「取消恢复登记」出口", async () => {
    const cancelRestore = vi.fn(() => Promise.resolve());
    render(
      <BackupSection
        c={controller({
          backups: oneBackup,
          cancelRestore,
          pendingRestore: {
            file: "db-backup-20261010-120000.sqlite",
            at: new Date().toISOString(),
            appDataDir: null,
          },
        })}
      />,
    );
    expect(screen.getByText(/关闭并重新启动应用后生效/)).toBeTruthy();
    expect(screen.getByText("已登记")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "已登记" })).toBeNull();
    // 反例：界面上不该出现任何「已经恢复了」的说法
    expect(screen.queryByText(/已恢复/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "取消恢复登记" }));
    expect(cancelRestore).toHaveBeenCalledTimes(1);
  });

  it("上次启动恢复失败时显示失败原因与清除出口，不只显示「已登记」", async () => {
    const cancelRestore = vi.fn(() => Promise.resolve());
    render(
      <BackupSection
        c={controller({
          backups: oneBackup,
          cancelRestore,
          pendingRestore: {
            file: "db-backup-20261010-120000.sqlite",
            at: new Date().toISOString(),
            appDataDir: null,
          },
          lastRestoreResult: {
            at: new Date().toISOString(),
            status: "failed",
            from: "db-backup-20261010-120000.sqlite",
            reason: "待恢复的那份备份读不通",
          },
        })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/上次启动恢复失败/);
    expect(screen.getByRole("alert")).toHaveTextContent(/待恢复的那份备份读不通/);
    await userEvent.click(screen.getByRole("button", { name: "取消恢复登记" }));
    expect(cancelRestore).toHaveBeenCalledTimes(1);
  });

  it("待恢复标记损坏时给出可读原因与清除损坏标记出口", async () => {
    const cancelRestore = vi.fn(() => Promise.resolve());
    render(
      <BackupSection
        c={controller({ cancelRestore, pendingMarkerError: "待恢复标记不是合法 JSON" })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/待恢复标记损坏：待恢复标记不是合法 JSON/);
    await userEvent.click(screen.getByRole("button", { name: "清除损坏标记" }));
    expect(cancelRestore).toHaveBeenCalledTimes(1);
  });

  it("上一次恢复只成了一半（库换了、应用数据没换）时，界面把它念出来（不是只留启动日志）", () => {
    render(
      <BackupSection
        c={controller({
          lastRestore: {
            status: "failed",
            databaseRestored: true,
            at: new Date().toISOString(),
            from: "db-backup-20261010-120000.sqlite",
            safetyBackup: "db-backup-20261010-120100.sqlite",
            reason: null,
            appDataNote: "",
            appDataDir: "app-data-backup-20261010-120000",
            appDataFiles: null,
            appDataReason: "这份本机应用数据备份校验失败：缺少文件：llm-secret.key",
            appDataSafety: "app-data-pre-restore-20261010-120100",
            artifactsNote: "",
            artifactsRestored: 0,
            missingArtifacts: [],
          },
        })}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/只完成了数据库那一半/);
    expect(alert).toHaveTextContent(/缺少文件：llm-secret.key/);
    expect(alert).toHaveTextContent(/app-data-pre-restore-20261010-120100/);
    expect(alert).toHaveTextContent(/db-backup-20261010-120100\.sqlite/);
  });

  it("上一次恢复成功时不弹这条告警（不许把成功念成半成品）", () => {
    render(
      <BackupSection
        c={controller({
          lastRestore: {
            status: "restored",
            databaseRestored: false,
            at: new Date().toISOString(),
            from: "db-backup-20261010-120000.sqlite",
            safetyBackup: null,
            reason: null,
            appDataNote: "",
            appDataDir: "app-data-backup-20261010-120000",
            appDataFiles: 2,
            appDataReason: null,
            appDataSafety: null,
            artifactsNote: "",
            artifactsRestored: 0,
            missingArtifacts: [],
          },
        })}
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/只完成了数据库那一半/)).toBeNull();
  });

  it("旧备份缺清单时把「无法校验 / 恢复 CAS 素材」的警告念出来", () => {
    render(
      <BackupSection
        c={controller({
          lastRestore: {
            status: "restored",
            databaseRestored: false,
            at: new Date().toISOString(),
            from: "db-backup-20261010-120000.sqlite",
            safetyBackup: null,
            reason: null,
            appDataNote: "",
            appDataDir: null,
            appDataFiles: null,
            appDataReason: null,
            appDataSafety: null,
            manifestWarning: "这份备份没有快照清单，无法校验 / 恢复 CAS 素材",
            artifactsNote: "",
            artifactsRestored: 0,
            missingArtifacts: [],
          },
        })}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/没有快照清单/);
    expect(alert).toHaveTextContent(/无法校验 \/ 恢复 CAS 素材/);
  });

  it("分区文案里说明「换文件之前会再做一份退路备份」", () => {
    render(<BackupSection c={controller()} />);
    expect(screen.getAllByText(/退路/).length).toBeGreaterThan(0);
  });

  it("分区文案里说明备份覆盖到 generated/ 下的产物（不是只备库）", () => {
    render(<BackupSection c={controller()} />);
    expect(screen.getByText(/任务产物/)).toBeTruthy();
  });

  it("上一次恢复有产物缺失时把数量与路径念出来，不当作恢复干净", () => {
    render(
      <BackupSection
        c={controller({
          lastRestore: {
            status: "restored",
            databaseRestored: false,
            at: new Date().toISOString(),
            from: "db-backup-20261101-000000.sqlite",
            safetyBackup: null,
            reason: null,
            appDataNote: "",
            appDataDir: null,
            appDataFiles: null,
            appDataReason: null,
            appDataSafety: null,
            artifactsNote: "库里引用的产物有 1 个在盘上缺失",
            artifactsRestored: 0,
            missingArtifacts: ["/api/generated/image/flux/dev/task-9/img_0.png"],
          },
        })}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/上一次恢复/);
    expect(alert).toHaveTextContent(/在盘上缺失/);
    expect(alert).toHaveTextContent(/task-9\/img_0\.png/);
  });
});
