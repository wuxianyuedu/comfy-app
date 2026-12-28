/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * 保活移交时 `GET /api/logs/sessions` 把归档包里 ComfyUI 真实输出接回正文的契约
 * （从 `route.test.ts` 拆出：存量超长测试文件不得增长）。
 * 夹具按写方真实命名规则造，与 `route.test.ts` 同构但各自独立 tmp。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "log-sessions-keepalive-"));
const logRoot = path.join(tmp, "log");
const servicesDir = path.join(logRoot, "current", "services");
const runsDir = path.join(logRoot, "runs");

vi.mock("~/lib/log/log-paths", async () => {
  const actual = await vi.importActual("~/lib/log/log-paths");
  return {
    ...(actual as Record<string, unknown>),
    LOG_ROOT: logRoot,
    SERVICES_LOG_DIR: servicesDir,
  };
});
vi.mock("~/server/auth/request-user", () => ({
  requireRequestUser: () => ({ id: "u1", email: "t@example.com", name: null }),
}));

const { GET } = await import("./route");

type Payload = {
  content: string;
  selectedId: string | null;
  sessions: Array<{ id: string }>;
};

function isPayload(v: unknown): v is Payload {
  return (
    typeof v === "object" &&
    v !== null &&
    "content" in v &&
    typeof v.content === "string" &&
    "sessions" in v &&
    Array.isArray(v.sessions)
  );
}

async function get(query: string): Promise<Payload> {
  const res = await GET(new Request(`http://localhost/api/logs/sessions?${query}`));
  const data: unknown = await res.json();
  if (!isPayload(data)) {
    throw new Error(`会话响应形状不符：${JSON.stringify(data)}`);
  }
  return data;
}

function makeFile(name: string, content: string): void {
  fs.mkdirSync(servicesDir, { recursive: true });
  fs.writeFileSync(path.join(servicesDir, name), content, "utf8");
}

function makePack(
  name: string,
  files: Record<string, string>,
  lastSession?: Record<string, unknown>,
): void {
  const dir = path.join(runsDir, name);
  fs.mkdirSync(path.join(dir, "services"), { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, "services", file), content, "utf8");
  }
  if (lastSession !== undefined) {
    fs.writeFileSync(
      path.join(dir, "services", "comfyui-last-session.json"),
      JSON.stringify(lastSession),
      "utf8",
    );
  }
  fs.writeFileSync(
    path.join(dir, "run.json"),
    JSON.stringify({
      runId: name.slice(name.lastIndexOf("-") + 1),
      startedAt: new Date(2026, 11, 28, 14, 42, 47).toISOString(),
      crashed: true,
    }),
    "utf8",
  );
}

beforeEach(() => {
  fs.rmSync(path.join(logRoot, "current"), { recursive: true, force: true });
  fs.rmSync(runsDir, { recursive: true, force: true });
  fs.mkdirSync(servicesDir, { recursive: true });
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/* ── 保活移交：正文接回归档包里 ComfyUI 的真实输出 ─────────────────────── */
describe("保活移交的正文补全（等待循环随上一轮退出而中断）", () => {
  const runtimeHead = [
    "2026-12-28 14:39:48 ▶ ComfyUI 启动会话",
    "2026-12-28 14:39:48 [keepAlive-spawn] 完整输出重定向：" +
      "G://ComfyAPP//log//current//services//comfyui-keepalive-2026-12-28-14-39-48.out.log 与 " +
      "G://ComfyAPP//log//current//services//comfyui-keepalive-2026-12-28-14-39-48.err.log",
    "2026-12-28 14:39:48 ComfyUI 正在启动中，等待就绪…",
  ].join("\n");

  it("归档份正文只有启动命令 → 附上同包 keepalive 的 out/err 真实输出", async () => {
    makePack(
      "2026-12-28_144247-96cf3d",
      {
        "comfyui-runtime-20261228-143948.log": runtimeHead,
        "comfyui-keepalive-2026-12-28-14-39-48.out.log": "** Platform: Windows\n",
        "comfyui-keepalive-2026-12-28-14-39-48.err.log":
          "[INFO] Starting server\n[INFO] To see the GUI go to: http://127.0.0.1:8188\n",
      },
      { mode: "keepAlive", exited: null },
    );
    const data = await get("source=comfyui-runtime");
    expect(data.content).toContain("应用启动日志 · 本应用拉起过程");
    expect(data.content).toContain("ComfyUI 自身输出 · comfyui-keepalive-*.log");
    expect(data.content).toContain("ComfyUI 正在启动中，等待就绪…");
    expect(data.content).toContain("** Platform: Windows");
    expect(data.content).toContain("To see the GUI go to: http://127.0.0.1:8188");
    /* 下拉列表与 id 形态不变：keepalive 文件不单列为会话 */
    expect(data.sessions.map((s) => s.id)).toEqual([
      "2026-12-28_144247-96cf3d/comfyui-runtime-20261228-143948.log",
    ]);
  });

  it("等待循环已跟进 [out]/[err] → 不重复附加（正文保持原样）", async () => {
    const followed = `${runtimeHead}\n2026-12-28 14:40:00 [err] [INFO] Starting server`;
    makePack("2026-12-28_144247-96cf3d", {
      "comfyui-runtime-20261228-143948.log": followed,
      "comfyui-keepalive-2026-12-28-14-39-48.err.log": "[INFO] Starting server\n",
    });
    const data = await get("source=comfyui-runtime");
    expect(data.content).toBe(followed);
    /* 没有附加段头 = 没走补全分支 */
    expect(data.content).not.toContain("ComfyUI 自身输出");
  });

  it("本次运行目录里的保活份同样补全（未归档场景）", async () => {
    makeFile("comfyui-runtime-20261228-143948.log", runtimeHead);
    makeFile("comfyui-keepalive-2026-12-28-14-39-48.err.log", "[INFO] Starting server\n");
    const data = await get("source=comfyui-runtime");
    expect(data.content).toContain("[INFO] Starting server");
  });

  it("无重定向登记行（bound 模式）→ 正文原样返回", async () => {
    makeFile("comfyui-runtime-20261228-143948.log", "启动命令\n");
    makeFile("comfyui-keepalive-2026-12-28-14-39-48.err.log", "不应附加\n");
    const data = await get("source=comfyui-runtime");
    expect(data.content).toBe("启动命令\n");
  });
});
