/* ============================================================
 * lib/config.mjs —— 插件配置与统计（只写 ctx.dataPath）
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const 默认配置 = {
  // 识别题目默认【关闭】，必须由用户发「答题开启」或控制台手动打开。
  // 这是用户明确要求：避免插件装上就自动答题、误判其他群消息。
  启用: false,
  出题机器人白名单: [],   // openid 数组；为空时靠关键词兜底
  关键词: ['请听题', '游戏开始啦'],
  相似度阈值: 0.85,
  只答群: [],             // 为空表示所有群
  排除群: [],
  // 高频答题日志（命中/未命中/重复/未找到目标用户）默认【不输出】，
  // 框架控制台连 DEBUG 也会刷屏。排查时在控制台「设置」页打开。
  调试日志: false,
};

export function 配置路径(ctx) {
  return path.join(String(ctx?.dataPath || ''), 'config.json');
}

export function 读配置(ctx) {
  try {
    const f = 配置路径(ctx);
    if (!fs.existsSync(f)) return { ...默认配置 };
    const v = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { ...默认配置, ...(v && typeof v === 'object' ? v : {}) };
  } catch { return { ...默认配置 }; }
}

export function 写配置(ctx, patch) {
  try {
    const f = 配置路径(ctx);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const next = { ...读配置(ctx), ...(patch || {}) };
    fs.writeFileSync(f, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    return next;
  } catch { return null; }
}

export function 默认() { return { ...默认配置 }; }

/* ------------------------------ 统计 ------------------------------ */
function 统计路径(ctx) {
  return path.join(String(ctx?.dataPath || ''), 'stats.json');
}

function 今日() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function 空统计() {
  return { 日期: 今日(), 收到: 0, 命中: 0, 未命中: 0, 排除: 0, 发送: 0, 失败: 0, 匹配方式: { 精确: 0, 包含: 0, 相似: 0 } };
}

export function 读统计(ctx) {
  try {
    const f = 统计路径(ctx);
    if (!fs.existsSync(f)) return 空统计();
    const v = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (v?.日期 !== 今日()) return { ...空统计(), 历史: v };
    return { ...空统计(), ...v, 匹配方式: { ...空统计().匹配方式, ...(v?.匹配方式 || {}) } };
  } catch { return 空统计(); }
}

export function 加统计(ctx, 字段, n = 1) {
  try {
    const f = 统计路径(ctx);
    const s = 读统计(ctx);
    if (字段 === '匹配方式') return s;
    if (字段 in s && typeof s[字段] === 'number') s[字段] += n;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(s, null, 2)}\n`, 'utf8');
    return s;
  } catch { return null; }
}

export function 记匹配方式(ctx, 方式) {
  try {
    const f = 统计路径(ctx);
    const s = 读统计(ctx);
    if (!s.匹配方式) s.匹配方式 = {};
    s.匹配方式[方式] = (s.匹配方式[方式] || 0) + 1;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(s, null, 2)}\n`, 'utf8');
    return s;
  } catch { return null; }
}
