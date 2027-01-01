import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CODE } from "../scripts/ci/ci-github-mirror-push.mjs";
import {
  main,
  RELEASE_TAG,
  SHELL_ASSET_NAME,
  SHELL_BUILD_INFO_ASSET,
} from "../scripts/ci/ci-ga-desktop-relay.mjs";
import { shellInputsHash, shellInputTargets } from "../scripts/launcher-core/shell-inputs.mjs";

const tempRoots: Array<string> = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function makeRoot(): { root: string; shellAbs: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ga-desktop-shell-info-"));
  tempRoots.push(root);
  const shellAbs = path.join(root, "shell", "app.exe");
  fs.mkdirSync(path.dirname(shellAbs), { recursive: true });
  fs.writeFileSync(shellAbs, "SHELL");
  fs.mkdirSync(path.join(root, "src-tauri"), { recursive: true });
  fs.writeFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "{}");
  return { root, shellAbs };
}

function fakeCnbFetch(onShellInfoPut: (body: Buffer) => void): typeof fetch {
  return (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET" && url.endsWith(`/releases/tags/${RELEASE_TAG}`)) {
      return Promise.resolve(new Response(JSON.stringify({ data: { id: "99" } }), { status: 200 }));
    }
    if (method === "POST" && url.endsWith("/asset-upload-url")) {
      const raw: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      const name = isRecord(raw) && typeof raw["asset_name"] === "string" ? raw["asset_name"] : "";
      return Promise.resolve(
        new Response(
          JSON.stringify({
            upload_url: `https://asset.cnb.cool/${name}`,
            verify_url:
              `https://api.cnb.cool/moon-read/comfy-app-t3/-/releases/99/` +
              `asset-upload-confirmation/tok/${encodeURIComponent(name)}`,
          }),
          { status: 200 },
        ),
      );
    }
    if (method === "PUT") {
      if (init?.body instanceof Uint8Array) {
        const body = Buffer.from(init.body);
        if (
          body.toString("utf8").includes(SHELL_BUILD_INFO_ASSET) ||
          body.toString("utf8").includes("inputs_hash")
        ) {
          onShellInfoPut(body);
        }
      }
      return Promise.resolve(new Response("", { status: 200 }));
    }
    if (method === "POST" && url.includes("/asset-upload-confirmation/")) {
      return Promise.resolve(new Response("{}", { status: 200 }));
    }
    return Promise.reject(new Error(`unexpected request: ${method} ${url}`));
  };
}

describe("buildShellInfo 的 inputs_hash", () => {
  it("随构建信息附件回传当前检出壳输入的内容指纹", async () => {
    const { root, shellAbs } = makeRoot();
    let metaBody = "";
    const logLines: Array<string> = [];
    const code = await main({
      argv: [],
      cwd: root,
      env: {
        CNB_API_ENDPOINT: "https://api.cnb.cool",
        CNB_RELEASE_TOKEN: "release-token",
        CNB_REPO_SLUG: "moon-read/comfy-app-t3",
        DESKTOP_BUNDLE_DIR: path.join(root, "bundle"),
        DESKTOP_PORTABLE: path.join(root, "portable.zip"),
        DESKTOP_SHELL_EXE: shellAbs,
        GITHUB_RUN_ID: "4242",
        GITHUB_SHA: "a".repeat(40),
      },
      fetchImpl: fakeCnbFetch((body) => {
        metaBody = body.toString("utf8");
      }),
      log: (line) => logLines.push(line),
    });
    expect(code).toBe(CODE.OK);
    expect(logLines.join("\n")).toContain(SHELL_ASSET_NAME);
    const raw: unknown = JSON.parse(metaBody || "{}");
    const meta = isRecord(raw) ? raw : {};
    const expected = shellInputsHash(shellInputTargets(root), root);
    expect(expected).toMatch(/^[0-9a-f]{64}$/u);
    expect(meta["inputs_hash"]).toBe(expected);
  });
});
