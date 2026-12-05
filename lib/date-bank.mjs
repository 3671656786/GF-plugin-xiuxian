/* ============================================================
 * lib/date-bank.mjs —— 采集题库（xiuxian_date.json）
 * ------------------------------------------------------------
 * 与旧题库 xiuxian_title.* 完全隔离的独立题库：
 *   · 文件名【严格锁定】为 xiuxian_date.json，其他题库绝不使用该名字；
 *   · 内容是标准 JSON 数组，键名仿照现有题库用英文：
 *       [{ "question": "题目？", "answer": "修仙答1", "options": ["A","B","C","D"] }, ...]
 *   · 放在 ctx.dataPath（账号数据目录），运行时可写，不被在线更新覆盖；
 *   · 只由「题目采集」功能写入，答题匹配时若本群启用则优先查这里。
 *
 * 为什么放 ctx.dataPath：采集是运行时持续写回，插件目录会被在线更新替换，
 * 写账号数据目录才能真正持久；且旧题库加载器只认 xiuxian_title 前缀，
 * 天然不会误读本文件，双向隔离。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';

/** 采集题库专用文件名，硬编码，不接受任何参数覆盖 */
export const 采集题库文件名 = 'xiuxian_date.json';

function 路径(ctx) {
  return path.join(String(ctx?.dataPath || ''), 采集题库文件名);
}

/** 归一化题干：与旧题库 bank.mjs 的归一化一致（避免同题两种写法） */
export function 归一化问题(value) {
  return String(value ?? '')
    .replace(/[\u3000\s]+/g, '')
    .replace(/[？?]/g, '?')
    .replace(/[，,]/g, ',')
    .replace(/[：:]/g, ':')
    .replace(/[（(]/g, '(')
    .replace(/[）)]/g, ')')
    .replace(/[「」『』“”"'‘’]/g, '')
    .replace(/[！!]/g, '!')
    .replace(/。/g, '.')
    .toLowerCase();
}

function 空库() { return { 题目: [] }; }

/** 读采集题库；文件不存在/损坏都返回空库，绝不抛错。兼容旧中文键读取 */
export function 读采集题库(ctx) {
  try {
    const f = 路径(ctx);
    if (!fs.existsSync(f)) return 空库();
    const raw = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) return 空库();
    const v = JSON.parse(raw);
    const 数组 = Array.isArray(v) ? v : (Array.isArray(v?.题目) ? v.题目 : Array.isArray(v?.data) ? v.data : []);
    const 题目 = [];
    for (const item of 数组) {
      if (!item || typeof item !== 'object') continue;
      // 主用英文键，兼容中文/旧键读取
      const question = String(item.question ?? item.问题 ?? item.q ?? item.key ?? '').trim();
      const answer = String(item.answer ?? item.答案 ?? item.result ?? item.a ?? '').trim();
      if (!question || !answer) continue;
      const opts = item.options ?? item.选项;
      const options = Array.isArray(opts) ? opts.map((x) => String(x ?? '').trim()) : [];
      题目.push({ question, answer, options });
    }
    return { 题目 };
  } catch { return 空库(); }
}

/** 写采集题库：落盘纯英文键 question/answer/options，标准 JSON 数组 */
export function 写采集题库(ctx, 题目) {
  try {
    const f = 路径(ctx);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const 落盘 = (Array.isArray(题目) ? 题目 : []).map((t) => ({
      question: String(t.question ?? t.问题 ?? ''),
      answer: String(t.answer ?? t.答案 ?? ''),
      options: Array.isArray(t.options ?? t.选项) ? (t.options ?? t.选项).map((x) => String(x ?? '')) : [],
    }));
    fs.writeFileSync(f, `${JSON.stringify(落盘, null, 2)}\n`, 'utf8');
    return { ok: true, 数量: 落盘.length };
  } catch (e) {
    return { ok: false, 原因: e?.message || String(e) };
  }
}

/**
 * 按题干匹配条目：精确（归一化）→ 双向包含。
 * @returns {{question,answer,options,方式}|null}
 */
export function 查采集题(库, question) {
  const 键 = 归一化问题(question);
  if (!键) return null;
  const 列表 = Array.isArray(库?.题目) ? 库.题目 : [];
  for (const t of 列表) if (归一化问题(t.question) === 键) return { ...t, 方式: '精确' };
  if (键.length >= 6) {
    for (const t of 列表) {
      const k2 = 归一化问题(t.question);
      if (k2.length >= 6 && (k2.includes(键) || 键.includes(k2))) return { ...t, 方式: '包含' };
    }
  }
  return null;
}

/**
 * 记录/更新一道采集题。已存在则按答案是否变化决定变更类型（选项取更全的一份）。
 * 只改内存并返回结果，落盘由调用方统一触发。
 * @returns {{变更:'新增'|'更新'|'不变', 库, 题目}}
 */
export function 记采集题(库, { question, answer, options = [] }) {
  const 列表 = Array.isArray(库?.题目) ? 库.题目.slice() : [];
  const 键 = 归一化问题(question);
  const idx = 列表.findIndex((t) => 归一化问题(t.question) === 键);
  const 条目 = {
    question: String(question ?? '').trim(),
    answer: String(answer ?? '').trim(),
    options: Array.isArray(options) ? options.map((x) => String(x ?? '').trim()) : [],
  };
  if (idx < 0) return { 变更: '新增', 库: { 题目: [...列表, 条目] }, 题目: 条目 };
  const 旧 = 列表[idx];
  const 答案变了 = 归一化问题(旧.answer) !== 归一化问题(条目.answer);
  const 选项更全 = 条目.options.length > (旧.options?.length || 0);
  const 合并 = {
    question: 旧.question || 条目.question,
    answer: 条目.answer,
    options: 选项更全 ? 条目.options : (旧.options || []),
  };
  列表[idx] = 合并;
  return { 变更: 答案变了 ? '更新' : '不变', 库: { 题目: 列表 }, 题目: 合并 };
}

/** 统计信息（供控制台展示） */
export function 采集题库概览(ctx) {
  const 库 = 读采集题库(ctx);
  return {
    文件名: 采集题库文件名,
    路径: 路径(ctx),
    题目数: 库.题目.length,
    有选项数: 库.题目.filter((t) => t.options?.length >= 2).length,
  };
}
