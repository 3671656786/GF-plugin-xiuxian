// GF-plugin-xiuxian —— 修仙答题助手 v1.2.1 —— 装配入口
// 仿 GF-plugin-xjyl：入口只做模块装配与导出，具体实现全在 lib/ 子模块。
// 这样单个模块出问题时不会把所有逻辑挤在一起，便于定位与隔离。
//   lib/state.mjs    共享状态（题库/缓存/seq）
//   lib/core.mjs     路径/发送器/题库重载
//   lib/commands.mjs 聊天指令
//   lib/hooks.mjs    生命周期与消息主循环
//   lib/bank/extract/session/config/ui/reply/update* /web-console  各职能模块
export * from './lib/state.mjs?v=v1796380597504';
export * from './lib/core.mjs?v=v1796380597504';
export * from './lib/commands.mjs?v=v1796380597504';
export * from './lib/hooks.mjs?v=v1796380597504';
