/* ============================================================
 * GF-plugin-xiuxian —— 修仙答题助手 v1.1.3
 * ------------------------------------------------------------
 * 逻辑：监听「出题机器人」发出的题目消息 → 从本地题库匹配答案 →
 *       自动回复「@被@的用户 修仙答N」，奖励由出题机器人算到该用户头上。
 *
 * 关键约定（用户明确）：
 *   - 回复时 @ 出题机器人 @ 的那个用户（mentions[0]），
 *     绝不 @ 出题机器人本人 —— 否则会被当成「申请题目」。
 *   - 题库不随插件发布，由用户手动放到插件目录 data/*.json。
 *   - 多用户同时使用：会话 key = 群ID + 被@用户openid。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { 加载题库, 匹配题干 } from './lib/bank.mjs';
import { 提取题目, 取目标用户 } from './lib/extract.mjs';
import { 是重复消息, 已答过, 记作答, 指纹 } from './lib/session.mjs';
import { 读配置, 写配置, 读统计, 加统计, 记匹配方式 } from './lib/config.mjs';
import { 注册网页后台 } from './lib/web-console.mjs';
import { 主菜单, 帮助文本, 状态文本 } from './lib/ui.mjs';
import {
  标记请求开始, 耗时后缀, 艾特, 主菜单按钮, 更新按钮,
} from './lib/reply.mjs';
import {
  检查更新 as 检查更新命令, 确认更新 as 确认更新命令,
  切换更新源, 设置令牌, 取消更新,
} from './lib/update-commands.mjs';
import { 当前版本 as 运行时版本 } from './lib/update.mjs';

const 版本 = '1.1.3';
const 日志前缀 = '[修仙答题]';
const GROUP_TYPES = ['GROUP_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE'];

let 题库 = null;
// 按【群】隔离的最近出题方缓存：绝不能用全局单值，否则 A 群的出题方会串到 B 群的
// 「答题设置出题方」指令上，造成跨群泄露。
const 出题方缓存 = new Map();  // 群ID -> 出题机器人 openid
const seqByMsg = new Map();

function R(v) { return String(v ?? '').trim(); }

/** 插件目录：优先 ctx.pluginPath，兜底本文件所在目录 */
function 插件目录(ctx) {
  const p = R(ctx?.pluginPath);
  if (p && fs.existsSync(p)) return p;
  try { return path.dirname(fileURLToPath(import.meta.url)); } catch { return ''; }
}

/** 发送者 openid（出题机器人） */
function 发送者(event) {
  const a = (event && event.author) || {};
  return R(a.member_openid || a.user_openid || a.union_openid || a.id);
}

function 群ID(event) {
  return R(event?.group_openid ?? event?.group_open_id);
}

/** 被动回复的 msg_seq：同一 msg_id 递增 */
function nextSeq(msgId) {
  const n = (seqByMsg.get(msgId) || 0) + 1;
  seqByMsg.set(msgId, n);
  if (seqByMsg.size > 500) seqByMsg.clear();
  return n;
}

/** 是否来自出题机器人：白名单优先，其次关键词兜底 */
function 是出题消息(event, cfg) {
  const author = event?.author || {};
  const from = 发送者(event);
  const 白 = Array.isArray(cfg.出题机器人白名单) ? cfg.出题机器人白名单.map(R).filter(Boolean) : [];
  if (白.length && 白.includes(from)) return true;
  // 关键词兜底（白名单为空，或未命中白名单时也不拒绝——由题干提取做二次过滤）
  const 词 = Array.isArray(cfg.关键词) ? cfg.关键词.map(R).filter(Boolean) : ['请听题'];
  const content = String(event?.content || '');
  return 词.some((k) => content.includes(k));
}

/**
 * 发送答案：Markdown 格式 @目标用户 + 修仙答N。
 * 官方 <qqbot-at-user> 只在 Markdown（msg_type=2）生效。
 * 绝不 @ 出题机器人本人。
 */
async function 发答案(ctx, event, 目标openid, 答案) {
  const gid = 群ID(event);
  const target = gid ? `/v2/groups/${gid}/messages` : `/v2/users/${R(event?.author?.user_openid)}/messages`;
  const at标签 = 艾特(目标openid);
  // 耗时后缀（响应用时/回复耗时）仿 wenda/xjyl；答案保持极简，不抢答题窗口
  const 内容 = `${at标签 ? at标签 + ' ' : ''}${答案}${耗时后缀(event.id)}`;

  const 体 = {
    content: '1',
    msg_type: 2,
    markdown: { content: 内容 },
    msg_id: event.id,
    msg_seq: nextSeq(event.id),
  };

  try {
    await ctx.actions.call(target, 体);
    return true;
  } catch (e) {
    // 被动回复失败（msg_id 过期/无效）→ 降级为主动消息，不带 msg_id
    ctx.logger?.warn?.(`${日志前缀} 被动回复失败，降级主动：${e?.message || e}`);
    try {
      const 主动体 = { content: '1', msg_type: 2, markdown: { content: 内容 } };
      await ctx.actions.call(target, 主动体);
      return true;
    } catch (e2) {
      ctx.logger?.error?.(`${日志前缀} 主动发送也失败：${e2?.message || e2}`);
      return false;
    }
  }
}

/** 重新加载题库 */
export function 重载题库(ctx) {
  const dir = path.join(插件目录(ctx), 'data');
  const r = 加载题库(dir);
  题库 = r;
  ctx.logger?.info?.(`${日志前缀} 题库加载：${r.题目数} 题 / ${r.报告.文件.length} 文件${r.报告.错误.length ? '（' + r.报告.错误.join('；') + '）' : ''}`);
  return r;
}

/* ------------------------------ 指令 ------------------------------ */
const 指令表 = {
  菜单: /^(?:修仙答题|答题菜单|答题助手|答题)$/u,
  状态: /^(?:修仙答题状态|答题状态|答题助手状态)$/u,
  重载: /^(?:修仙答题重载|答题重载|重载答题题库|刷新答题题库)$/u,
  开关: /^(?:答题开启|答题关闭|修仙答题开|修仙答题关)$/u,
  帮助: /^(?:答题帮助|修仙答题帮助|答题助手菜单)$/u,
  设出题方: /^(?:答题设置出题方|设置出题机器人)(?:#([A-Za-z0-9_-]+))?$/u,
  检查更新: /^(?:答题检查更新|答题版本)$/u,
  更新插件: /^答题更新插件$/u,
  // 更新类指令【强制带「答题」前缀】，否则裸「确认更新/取消更新」会和问答系统(wenda)的同时响应
  确认更新: /^答题确认更新(?:#([\s\S]+))?$/u,
  取消更新: /^答题取消更新$/u,
  更新源: /^(?:答题更新源|答题下载源)(?:#([A-Za-z0-9_-]+))?$/u,
  设置令牌: /^(?:答题设置令牌|答题令牌)(?:#([\s\S]+))?$/u,
};

/** 通用指令发送器：菜单/帮助类走 Markdown（蓝链可点），其余纯文本；带耗时后缀与底部按钮 */
async function 发指令回复(ctx, event, 文本, 用MD = false, 键盘 = null) {
  const gid = 群ID(event);
  const target = gid ? `/v2/groups/${gid}/messages` : `/v2/users/${R(event?.author?.user_openid)}/messages`;
  const 正文 = 文本 + 耗时后缀(event.id);
  const md = 用MD || /<qqbot-cmd-input|<qqbot-at-user/.test(正文);
  const 体 = md
    ? { content: '1', msg_type: 2, markdown: { content: 正文 }, msg_id: event.id, msg_seq: nextSeq(event.id) }
    : { content: 正文, msg_type: 0, msg_id: event.id, msg_seq: nextSeq(event.id) };
  if (键盘) 体.keyboard = 键盘;
  try { await ctx.actions.call(target, 体); return true; }
  catch (e) {
    ctx.logger?.warn?.(`${日志前缀} 指令回复失败：${e?.message || e}`);
    // 降级：去掉 msg_id 与 keyboard 重试一次
    try {
      delete 体.msg_id; delete 体.msg_seq; delete 体.keyboard;
      await ctx.actions.call(target, 体);
      return true;
    } catch (e2) { ctx.logger?.error?.(`${日志前缀} 指令回复降级也失败：${e2?.message || e2}`); return false; }
  }
}

async function 处理指令(ctx, event, cfg) {
  const 原文 = R(event?.content)
    .replace(/<qqbot-at-user[^>]*>/gi, '')
    .replace(/<@!?[A-Za-z0-9_-]+>/g, '')
    .replace(/^[\/\s]+/, '')
    .trim();
  if (!原文) return false;

  // 在线更新类指令：交给 update-commands 处理（自己发消息），带更新按钮
  const 发送 = (文本) => 发指令回复(ctx, event, 文本, true, 更新按钮());
  if (指令表.检查更新.test(原文)) { await 检查更新命令(ctx, event, 发送); return true; }
  if (指令表.更新插件.test(原文)) { await 检查更新命令(ctx, event, 发送); return true; }
  if (指令表.确认更新.test(原文)) {
    const m = 指令表.确认更新.exec(原文);
    await 确认更新命令(ctx, event, 发送, m?.[1] || '');
    return true;
  }
  if (指令表.取消更新.test(原文)) { 取消更新(ctx, event); await 发送('## 已取消更新\n> 待确认状态已清除。'); return true; }
  if (指令表.更新源.test(原文)) {
    const m = 指令表.更新源.exec(原文);
    await 切换更新源(ctx, event, 发送, m?.[1] || '');
    return true;
  }
  if (指令表.设置令牌.test(原文)) {
    const m = 指令表.设置令牌.exec(原文);
    await 设置令牌(ctx, event, 发送, m?.[1] || '');
    return true;
  }

  let 回复 = '';
  let 用MD = false;
  let 键盘 = null;
  if (指令表.菜单.test(原文)) {
    const s = 读统计(ctx);
    回复 = 主菜单({
      启用: cfg.启用, 题库数: 题库?.题目数 || 0,
      今日命中: s.命中, 今日收到: s.收到,
      版本: 运行时版本(ctx, 版本),
    });
    用MD = true;
    键盘 = 主菜单按钮();
  } else if (指令表.状态.test(原文)) {
    const s = 读统计(ctx);
    回复 = 状态文本({ 题库数: 题库?.题目数 || 0, 题库文件数: 题库?.报告?.文件?.length || 0, 题库错误: 题库?.报告?.错误?.length ? '⚠ ' + 题库.报告.错误.join('；') : '题库状态正常' }, s);
    用MD = true;
  } else if (指令表.重载.test(原文)) {
    const r = 重载题库(ctx);
    回复 = `## 题库已重载\n> 共 **${r.题目数}** 题，来自 ${r.报告.文件.length} 个文件${r.报告.错误.length ? '\n> ⚠ ' + r.报告.错误.join('；') : ''}`;
  } else if (指令表.开关.test(原文)) {
    const 开 = /开启|开$/.test(原文);
    写配置(ctx, { 启用: 开 });
    const 题数 = Number(题库?.题目数) || 0;
    回复 = `## 答题已${开 ? '开启' : '关闭'}\n> 自动答题：${开 ? '运行中' : '已暂停'}\n> 题库：${题数 > 0 ? `✓ 已检测到 ${题数} 题` : '⚠ 未检测到题库 — 请先放题库到 data/ 并发「答题重载」'}`;
  } else if (指令表.帮助.test(原文)) {
    回复 = 帮助文本();
    用MD = true;
    键盘 = 主菜单按钮();
  } else if (指令表.设出题方.test(原文)) {
    const m = 指令表.设出题方.exec(原文);
    let id = m && m[1] ? R(m[1]) : '';
    if (!id) {
      const mentions = Array.isArray(event?.mentions) ? event.mentions : [];
      id = R(mentions.find((x) => x?.bot === true)?.member_openid || mentions[0]?.member_openid);
    }
    // 只取【本群】的出题方缓存，杜绝跨群串数据
    if (!id) id = 出题方缓存.get(群ID(event)) || '';
    if (!id) {
      回复 = '> 请 @ 出题机器人后发此指令，或附上 openid：`答题设置出题方#openid`';
    } else {
      const 白 = Array.isArray(cfg.出题机器人白名单) ? cfg.出题机器人白名单.slice() : [];
      if (!白.includes(id)) 白.push(id);
      写配置(ctx, { 出题机器人白名单: 白 });
      回复 = `## 出题方已绑定\n> openid：\`${id}\`\n> 白名单共 ${白.length} 个`;
    }
  } else {
    return false;
  }
  await 发指令回复(ctx, event, 回复, 用MD, 键盘);
  return true;
}

/* ------------------------------ 生命周期 ------------------------------ */
async function plugin_init(ctx) {
  const cfg = 读配置(ctx);
  重载题库(ctx);
  ctx.logger?.info?.(`${日志前缀} v${版本} 已加载，自动答题：${cfg.启用 ? '开' : '关'}`);
  try {
    注册网页后台(ctx, {
      当前版本: () => 运行时版本(ctx, 版本),
      题库: () => 题库,
      重载题库: () => 重载题库(ctx),
      读配置: () => 读配置(ctx),
      写配置: (p) => 写配置(ctx, p),
      读统计: () => 读统计(ctx),
    });
  } catch (e) {
    ctx.logger?.warn?.(`${日志前缀} 控制台注册失败：${e?.message || e}`);
  }
}

async function plugin_cleanup(ctx) {
  seqByMsg.clear();
  ctx.logger?.info?.(`${日志前缀} 已卸载`);
}

async function plugin_onmessage(ctx, event) {
  if (!event || typeof event !== 'object') return;
  try {
    const t = String(event.t || '');
    if (!GROUP_TYPES.includes(t)) return;
    // 登记耗时起点（按 msg_id 隔离，多用户并发不串）
    标记请求开始(event);

    // 注意：这里【不能】过滤 author.bot===true —— 出题机器人正是我们要监听的对象。
    // 只排除「自己」发的消息，防止自问自答。
    const from = 发送者(event);
    const 自己 = R(ctx?.botOpenId || ctx?.selfOpenId || ctx?.account?.openid || ctx?.robot?.openid);
    if (自己 && from === 自己) return;

    if (是重复消息(event.id)) return;

    const cfg = 读配置(ctx);
    // 用户指令先行（普通用户发的），避免被当成题目
    if (!event.author?.bot && await 处理指令(ctx, event, cfg)) return;
    if (!cfg.启用) return;

    // 群过滤
    const gid = 群ID(event);
    const 只答群 = Array.isArray(cfg.只答群) ? cfg.只答群.map(R) : [];
    const 排除群 = Array.isArray(cfg.排除群) ? cfg.排除群.map(R) : [];
    if (只答群.length && !只答群.includes(gid)) return;
    if (排除群.includes(gid)) return;

    // 来源识别
    if (!是出题消息(event, cfg)) { 加统计(ctx, '排除'); return; }
    出题方缓存.set(gid, from);

    加统计(ctx, '收到');

    // 提取题干
    const 题 = 提取题目(event.content);
    if (!题) { 加统计(ctx, '排除'); return; }

    // 取被 @ 的目标用户（mentions[0]，排除出题机器人本人）
    const 目标用户 = 取目标用户(event, 自己 || from);
    if (!目标用户) {
      ctx.logger?.warn?.(`${日志前缀} 未找到被@的目标用户，跳过第${题.题号}题`);
      return;
    }

    // 会话去重：同一群 + 同一目标用户 + 同一题号 + 同一题干 只答一次
    const fp = 指纹(题.题干);
    if (已答过(gid, 目标用户, 题.题号, fp)) {
      ctx.logger?.info?.(`${日志前缀} 重复题目已跳过：群${gid} 用户${目标用户} 第${题.题号}题`);
      return;
    }

    // 三级匹配
    const hit = 匹配题干(题.题干, 题库);
    if (!hit) {
      加统计(ctx, '未命中');
      ctx.logger?.warn?.(`${日志前缀} 未命中：第${题.题号}题「${题.题干.slice(0, 40)}」`);
      return;
    }

    // 发送答案：@目标用户 + 修仙答N，绝不 @ 出题机器人
    const ok = await 发答案(ctx, event, 目标用户, hit.答案);
    if (ok) {
      记作答(gid, 目标用户, 题.题号, fp);
      加统计(ctx, '命中');
      加统计(ctx, '发送');
      记匹配方式(ctx, hit.方式);
      ctx.logger?.info?.(`${日志前缀} 第${题.题号}题 → ${hit.答案}（${hit.方式}${hit.相似度 < 1 ? ' ' + hit.相似度 : ''}）→ 群${gid} 用户${目标用户}`);
    } else {
      加统计(ctx, '失败');
    }
  } catch (e) {
    ctx.logger?.error?.(`${日志前缀} 处理失败：${e?.message || e}`);
  }
}

export { plugin_init, plugin_onmessage, plugin_cleanup };
