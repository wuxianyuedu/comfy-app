// ── 「测试模型能力」页签的纯逻辑 / 常量（#3590）──────────────────────────
// 这页的定位：用工坊同款通道（/api/workshop-api/generate，远端模型按
// remoteModel 表 + 模式适配器直连）直接试已配置的模型。输入与输出都走
// 工坊那一条链 —— 下列几份只放纯函数与常量，DOM / 网络分居视图与 hook。
//
// #6444 拆件：契约与常量（`-contract`）/ 候选与输入行（`-candidates`）/
// 请求组装与视图派生（`-request`）三份。

export * from "./model-test-config-candidates";
export * from "./model-test-config-contract";
export * from "./model-test-config-request";
