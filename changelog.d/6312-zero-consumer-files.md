## Fixed

- 删除 4 个整文件零引用（ISSUE #6312）：`src/components/studio/hooks/use-offline-gate.ts`（迟滞本体早由两个 store 直接调用）、`src/components/workshop/api-channel-settings-config.ts`（视图删除后无消费方）、`src/server/codefilm/render-backend.ts`（预留接口无消费方）、`src/server/better-auth/client.ts`（鉴权实际走 `~/server/better-auth/{server,config}`）。同步清掉三处指向已删文件的注释，并在规范 §12.16 / §17.5.1 登记门禁盲区：`src/components/**` / `src/server/**` 的整文件零引用由 `pnpm deps:unused` 的 `files` 维度补读，零消费硬闸刻意只扫地基层。
