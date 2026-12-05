/* ============================================================
 * lib/collect-stats.mjs —— 采集累计全局统计（xiuxian_stats.json）
 * ------------------------------------------------------------
 * · 跨所有采集会话累计，持久化在 ctx.dataPath（更新插件不会被覆盖）。
 * · v1.3.7 起才开始记录：旧采集数据不计入；文件首次创建时记下开始时间。
 * · 结构：{ 版本, 开始时间, 回答, 新增, 更正 }
 *   - 回答：实际作答题目数（答对答错都算）
 *   - 新增：采集收录的新题数
 *   - 更正：采集更正的题目数
 *   「当前题目」不在这里，读 xiuxian_date.json 的题库总数即可。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const 文件名 = 'xiuxian_stats.json';
const 起始版本 = '1.3.7';

function 路径(ctx) {
  return path.join(String(ctx?.dataPath || ''), 文件名);
}

function 本地时间串(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function 空统计() {
  return { 版本: 起始版本, 开始时间: 本地时间串(), 回答: 0, 新增: 0, 更正: 0 };
}

/** 读累计统计；文件不存在/损坏都返回带开始时间的空统计（不抛错） */
export function 读累计统计(ctx) {
  try {
    const f = 路径(ctx);
    if (!fs.existsSync(f)) return 空统计();
    const raw = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) return 空统计();
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return 空统计();
    return {
      版本: String(v.版本 || 起始版本),
      开始时间: String(v.开始时间 || 本地时间串()),
      回答: Math.max(0, Number(v.回答) || 0),
      新增: Math.max(0, Number(v.新增) || 0),
      更正: Math.max(0, Number(v.更正) || 0),
    };
  } catch { return 空统计(); }
}

/**
 * 累加本次采集统计到全局并落盘。
 * @param 本次 { 回答, 新增, 更正 }
 * @returns 累加后的全局统计
 */
export function 累加累计统计(ctx, 本次 = {}) {
  const 当前 = 读累计统计(ctx);
  // 首次累加时若文件不存在，把开始时间定到「现在」（更新后首次采集才是真正起点）
  const f = 路径(ctx);
  if (!fs.existsSync(f)) 当前.开始时间 = 本地时间串();
  当前.回答 += Math.max(0, Number(本次.回答) || 0);
  当前.新增 += Math.max(0, Number(本次.新增) || 0);
  当前.更正 += Math.max(0, Number(本次.更正) || 0);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(当前, null, 2)}\n`, 'utf8');
  } catch (e) {
    ctx?.logger?.warn?.(`[修仙答题] 累计统计落盘失败：${e?.message || e}`);
  }
  return 当前;
}
