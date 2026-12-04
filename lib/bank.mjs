/* ============================================================
 * lib/bank.mjs —— 题库加载与三级匹配
 * ------------------------------------------------------------
 * 题库由用户手动放到插件目录 data/*.json（发布包不含题库）。
 * 兼容两种常见格式：
 *   [{ "key": "题干？", "result": "修仙答1" }, ...]
 *   [{ "题目": "题干？", "答案": "修仙答1" }, ...]
 * 三级匹配：
 *   1) 归一化后精确查 Map —— O(1)
 *   2) 双向 includes —— 应对手动复制时多了/少了前后缀、换行
 *   3) 编辑距离相似度 >= 0.85 —— 应对标点、错字、全半角差异
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const 相似度阈值 = 0.85;
const 最短模糊长度 = 6; // 题干太短时杜绝误匹配

/**
 * 题库文件前缀识别：data/ 下可放多个题库，只认带指定前缀的文件。
 * 用户题库截图里的文件是 xiuxian_title.da...，故前缀定为 xiuxian_title。
 * 支持 xiuxian_title.json / xiuxian_title_2.json / xiuxian_title.dat 等，
 * 扩展名 .json / .dat 都按 JSON 解析；其他 json 一律忽略，避免误加载。
 */
export const 题库前缀 = 'xiuxian_title';
export const 推荐题库文件名 = 'xiuxian_title.json';

/**
 * 归一化题干：抹平手动复制带来的差异。
 * 不去标点本身（保留区分度），只统一全半角、空白、引号、问号。
 */
export function 归一化(value) {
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

/** 从题目对象里取题干与答案，兼容多种键名 */
function 读条目(item) {
  if (!item || typeof item !== 'object') return null;
  const 题干 = item.key ?? item.题目 ?? item.question ?? item.q ?? item.题干;
  const 答案 = item.result ?? item.答案 ?? item.answer ?? item.a ?? item.结果;
  if (!题干 || !答案) return null;
  return { 题干: String(题干), 答案: String(答案) };
}

/** 把任意答案写法规范成「修仙答N」；已是则原样返回 */
export function 规范答案(value) {
  const s = String(value ?? '').trim();
  // 取末尾的数字（兼容「修仙答3」「答案：3」「3」「修仙答 3」）
  const m = s.match(/(\d{1,2})\s*$/);
  if (!m) return '';
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 1 || n > 10) return '';
  return `修仙答${n}`;
}

/** 编辑距离（Levenshtein），用于相似度兜底 */
function 编辑距离(a, b) {
  if (a === b) return 0;
  const n = a.length, m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev = new Array(m + 1);
  let cur = new Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;
  for (let i = 1; i <= n; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= m; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m];
}

function 相似度(a, b) {
  if (!a || !b) return 0;
  const max = Math.max(a.length, b.length);
  return 1 - 编辑距离(a, b) / max;
}

/** 扫描目录里所有符合前缀的题库文件，返回 [{文件, 路径}]，不解析内容 */
export function 扫描题库文件(目录) {
  if (!目录 || !fs.existsSync(目录)) return [];
  try {
    return fs.readdirSync(目录)
      .filter((f) => f.toLowerCase().startsWith(题库前缀.toLowerCase())
        && /\.(json|dat)$/i.test(f))
      .sort()
      .map((f) => ({ 文件: f, 路径: path.join(目录, f) }));
  } catch { return []; }
}

/**
 * 解析单个题库文件 → {条目, 精确, 报告:{文件,题目数,错误}}
 * 供 core.mjs 按文件去重后逐个加载（同名文件只加载一次）。
 */
export function 加载题库文件(file) {
  const 条目 = [];
  const 精确 = new Map();
  const 报告 = { 文件: path.basename(String(file || '')), 路径: String(file || ''), 题目数: 0, 错误: [] };
  try {
    const 原文 = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!原文) return { 条目, 精确, 报告 };
    const 解析 = JSON.parse(原文);
    const 数组 = Array.isArray(解析) ? 解析 : (Array.isArray(解析?.题库) ? 解析.题库 : Array.isArray(解析?.data) ? 解析.data : [解析]);
    let 有效 = 0;
    for (const raw of 数组) {
      const item = 读条目(raw);
      if (!item) continue;
      const 答案 = 规范答案(item.答案);
      if (!答案) continue;
      const 键 = 归一化(item.题干);
      if (!键) continue;
      const rec = { 题干: item.题干, 答案, 键 };
      条目.push(rec);
      if (!精确.has(键)) 精确.set(键, rec);
      有效 += 1;
    }
    报告.题目数 = 有效;
  } catch (e) {
    报告.错误.push(`${path.basename(file)} 解析失败：${e.message}`);
  }
  return { 条目, 精确, 报告 };
}

/**
 * 解析题库目录里所有 json 文件。
 * @param {string} 目录 题库目录绝对路径
 * @returns {{条目:Array, 精确:Map, 报告:object}}
 */
export function 加载题库(目录) {
  const 报告 = { 目录: String(目录 || ''), 文件: [], 源文件: [], 题目数: 0, 错误: [] };
  const 条目 = [];
  const 精确 = new Map();
  const 打包 = () => ({ 条目, 精确, 报告, 题目数: 条目.length, 文件: 报告.文件, 错误: 报告.错误 });
  if (!目录 || !fs.existsSync(目录)) return 打包();

  const 文件表 = 扫描题库文件(目录);
  if (!文件表.length) {
    报告.错误.push(`未找到题库文件：请在插件 data/ 下放 ${推荐题库文件名}（文件名需以 ${题库前缀} 开头）`);
    return 打包();
  }

  for (const { 路径: file } of 文件表) {
    const r = 加载题库文件(file);
    条目.push(...r.条目);
    for (const [k, v] of r.精确) if (!精确.has(k)) 精确.set(k, v);
    报告.文件.push({ 文件: path.basename(file), 题目数: r.报告.题目数 });
    报告.源文件.push({ 文件: path.basename(file), 路径: file });
    报告.错误.push(...r.报告.错误);
  }
  报告.题目数 = 条目.length;
  return 打包();
}

/**
 * 三级匹配题干 → 答案。
 * @returns {{答案:string, 题干:string, 方式:'精确'|'包含'|'相似', 相似度:number}|null}
 */
export function 匹配题干(题干原, 题库) {
  if (!题干原 || !题库 || !题库.条目.length) return null;
  const 键 = 归一化(题干原);
  if (!键) return null;

  // 1) 精确
  const exact = 题库.精确.get(键);
  if (exact) return { 答案: exact.答案, 题干: exact.题干, 方式: '精确', 相似度: 1 };

  if (键.length < 最短模糊长度) return null;

  // 2) 双向包含（取最接近长度的，避免过长题干覆盖短题干）
  let 包含命中 = null;
  for (const rec of 题库.条目) {
    if (rec.键.includes(键) || 键.includes(rec.键)) {
      if (!包含命中 || Math.abs(rec.键.length - 键.length) < Math.abs(包含命中.键.length - 键.length)) {
        包含命中 = rec;
      }
    }
  }
  if (包含命中) return { 答案: 包含命中.答案, 题干: 包含命中.题干, 方式: '包含', 相似度: 1 };

  // 3) 相似度兜底：先用长度粗筛，减少编辑距离计算量
  const 下限 = Math.floor(键.length * (1 - (1 - 相似度阈值) * 2));
  const 上限 = Math.ceil(键.length / (1 - (1 - 相似度阈值) * 2));
  let 最佳 = null;
  let 最佳分 = 0;
  for (const rec of 题库.条目) {
    if (rec.键.length < 下限 || rec.键.length > 上限) continue;
    const 分 = 相似度(键, rec.键);
    if (分 > 最佳分) { 最佳分 = 分; 最佳 = rec; }
  }
  if (最佳 && 最佳分 >= 相似度阈值) {
    return { 答案: 最佳.答案, 题干: 最佳.题干, 方式: '相似', 相似度: Number(最佳分.toFixed(3)) };
  }
  return null;
}

/**
 * 整条消息子串匹配（借鉴原版脚本 item["key"] in content）。
 * 当题干提取失败/变形时，直接用归一化后的整条消息去找题库 key（题库 key 是消息的子串）。
 * 取最长的 key 命中（最具体），避免短题干误匹配。
 */
export function 整条消息匹配(消息全文, 题库) {
  if (!消息全文 || !题库 || !题库.条目.length) return null;
  const 全文 = 归一化(消息全文);
  let 命中 = null;
  for (const rec of 题库.条目) {
    if (rec.键.length >= 6 && 全文.includes(rec.键)) {
      if (!命中 || rec.键.length > 命中.键.length) 命中 = rec;
    }
  }
  if (!命中) return null;
  return { 答案: 命中.答案, 题干: 命中.题干, 方式: '全文', 相似度: 1 };
}
