import { createHash } from "node:crypto";

import { BUILD_INFO_ASSET, DEFAULT_ASSET } from "../../scripts/devtools/fetch-daily-shell.mjs";

/** 构造与给定 exe 正文匹配的构建信息附件（大小与 sha256 均对得上）。 */
export function shellInfoBody(exe: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    asset: DEFAULT_ASSET,
    built_at: "2026-11-16T02:41:12Z",
    commit: "a".repeat(40),
    run_id: "4242",
    sha256: createHash("sha256").update(exe).digest("hex"),
    size: exe.length,
    tag: "nightly",
    ...overrides,
  });
}

/** 按附件名分流的假 fetch：exe 与构建信息各回各的正文。 */
export function routeShellFetch(
  exe: string,
  info: { body: string; status?: number } = { body: shellInfoBody(exe) },
): typeof fetch {
  return (url: string | URL | Request) => {
    const target = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (target.endsWith(`/${BUILD_INFO_ASSET}`)) {
      return Promise.resolve(new Response(info.body, { status: info.status ?? 200 }));
    }
    return Promise.resolve(new Response(exe, { status: 200 }));
  };
}
