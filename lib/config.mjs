/* ============================================================
 * lib/config.mjs —— 插件配置与统计（只写 ctx.dataPath）
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const 默认配置 = {
  // 全局总闸（保留兼容）。实际答题由下面「群开关[群ID]」决定：默认每群关闭，
  // 只有主人在群里发「答题开启/关闭」才切换本群开关。
  启用: false,
  群开关: {},             // { [群ID]: true/false }，缺省=关闭
  // 最高权限者 openid：只有他能通过聊天指令开关本群答题。可在控制台「设置」页修改。
  主人openid: '6E0B188704AC0611617425B687DB9034',
  // 小主人 openid：由最高主人设置，除「设置/查看/清除小主人」外其他主人权限相等。留空=未设置。
  小主人openid: '',
  // 出题机器人 openid：采集时主动 @ 它申请题目。默认 FBFF...，可修改。
  出题机器人openid: 'FBFFE6DF6BB68AF85B4B184ED1452271',
  // 答题目标 openid：出题机器人 @ 的人（真正被出题的对象）。
  // 只有题目是出给这个人的才作答/采集；出给别人的一律忽略（防其他用户玩法干扰）。
  答题目标openid: '6A511E72CB258111C323EBD3EE3A081B',
  // 回复方式（正常答题用）：1=问题+答案 2=问题+答案+选项 3=答案+选项 4=答案（默认）
  回复方式: 4,
  // 采集节奏（毫秒）：申请题目间隔 8 秒、每题作答间隔 3 秒 —— 太快出题机器人识别不过来会误判超时
  采集申请间隔: 8000,
  采集答题间隔: 3000,
  // 每群是否启用新题库 xiuxian_date.json（默认关，主人可开）。启用后同题优先查新题库
  群新题库: {},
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

/* ------------------------------ 统计 ------------------------------
 * 四象限统计：历史全局 / 历史本群 / 当日全局 / 当日本群。
 * 结构：{
 *   日期: 'YYYY-MM-DD',
 *   全局: { 历史: 计数, 今日: 计数 },
 *   群: { [群ID]: { 历史: 计数, 今日: 计数 } }
 * }
 * 兼容旧版 stats.json（顶层直接是 收到/命中…）：迁移到 全局.历史，不丢数据。
 * ------------------------------------------------------------------ */
function 统计路径(ctx) {
  return path.join(String(ctx?.dataPath || ''), 'stats.json');
}

function 今日() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function 空计数() {
  return { 收到: 0, 命中: 0, 未命中: 0, 排除: 0, 发送: 0, 失败: 0, 匹配方式: { 精确: 0, 包含: 0, 相似: 0 } };
}

function 规整计数(v) {
  const base = 空计数();
  if (!v || typeof v !== 'object') return base;
  const out = { ...base };
  for (const k of ['收到', '命中', '未命中', '排除', '发送', '失败']) out[k] = Number(v[k]) || 0;
  out.匹配方式 = { ...base.匹配方式 };
  for (const k of ['精确', '包含', '相似', '全文']) out.匹配方式[k] = Number(v.匹配方式?.[k]) || 0;
  return out;
}

function 空统计() {
  return { 日期: 今日(), 全局: { 历史: 空计数(), 今日: 空计数() }, 群: {} };
}

/** 归一化任意来源的统计文件 → 新结构；跨日时把「今日」并入「历史」，今日清零 */
function 规整统计(raw) {
  const s = 空统计();
  if (!raw || typeof raw !== 'object') return s;
  const 跨日 = raw.日期 !== undefined && raw.日期 !== s.日期;
  // 旧结构：顶层直接有「收到」等计数字段 → 作为历史全局
  if (raw.全局 === undefined && typeof raw.收到 === 'number') {
    s.全局.历史 = 规整计数(raw);
  } else if (raw.全局 && typeof raw.全局 === 'object') {
    s.全局.历史 = 规整计数(raw.全局.历史);
    s.全局.今日 = 跨日 ? 空计数() : 规整计数(raw.全局.今日);
  }
  // 群维度
  if (raw.群 && typeof raw.群 === 'object') {
    for (const [gid, g] of Object.entries(raw.群)) {
      s.群[gid] = {
        历史: 规整计数(g?.历史),
        今日: 跨日 ? 空计数() : 规整计数(g?.今日),
      };
    }
  }
  return s;
}

export function 读统计(ctx) {
  try {
    const f = 统计路径(ctx);
    if (!fs.existsSync(f)) return 空统计();
    return 规整统计(JSON.parse(fs.readFileSync(f, 'utf8')));
  } catch { return 空统计(); }
}

/** 对外快照：给状态文本/控制台用。s = 读统计(ctx)，gid = 本群ID（可空） */
export function 统计快照(s, gid = '') {
  const g = gid ? (s?.群?.[gid] || { 历史: 空计数(), 今日: 空计数() }) : null;
  return {
    日期: s?.日期 || 今日(),
    历史全局: 规整计数(s?.全局?.历史),
    当日全局: 规整计数(s?.全局?.今日),
    历史本群: g ? 规整计数(g.历史) : null,
    当日本群: g ? 规整计数(g.今日) : null,
    群列表: Object.keys(s?.群 || {}),
  };
}

/** 累加计数：字段为计数字段名，或 '匹配方式:精确' */
function 累加(计数, 字段, n) {
  if (字段.startsWith('匹配方式:')) {
    const k = 字段.slice(5);
    计数.匹配方式[k] = (计数.匹配方式[k] || 0) + n;
  } else if (字段 in 计数 && typeof 计数[字段] === 'number') {
    计数[字段] += n;
  }
}

/**
 * 加统计。gid 传入时同时更新全局与本群，都分历史+今日。
 * @param {string} 字段 计数字段名，如 收到/命中/未命中/排除/发送/失败/匹配方式:精确
 */
export function 加统计(ctx, 字段, n = 1, gid = '') {
  try {
    const f = 统计路径(ctx);
    const s = 读统计(ctx);
    const 目标 = [s.全局];
    if (gid) {
      if (!s.群[gid]) s.群[gid] = { 历史: 空计数(), 今日: 空计数() };
      目标.push(s.群[gid]);
    }
    for (const t of 目标) {
      累加(t.历史, 字段, n);   // 历史含今日（累计总数）
      累加(t.今日, 字段, n);
    }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(s, null, 2)}\n`, 'utf8');
    return s;
  } catch { return null; }
}

/** 兼容旧调用：记匹配方式(ctx, '精确', gid) */
export function 记匹配方式(ctx, 方式, gid = '') {
  return 加统计(ctx, `匹配方式:${方式}`, 1, gid);
}
