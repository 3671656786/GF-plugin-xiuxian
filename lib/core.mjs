/* ============================================================
 * lib/core.mjs —— 核心能力：路径/发送器/题库重载
 * 只依赖底层模块，不引用指令与生命周期，避免循环依赖。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { 加载题库, 加载题库文件, 扫描题库文件 } from './bank.mjs?v=v1796452751298';
import { 艾特, 耗时后缀, 主菜单按钮, 更新按钮 } from './reply.mjs?v=v1796452751298';
import { 取题库, 设题库, 日志前缀, nextSeq } from './state.mjs?v=v1796452751298';
import { 读配置 } from './config.mjs?v=v1796452751298';

export function R(v) { return String(v ?? '').trim(); }

/** 插件目录：优先 ctx.pluginPath，兜底本文件所在目录的上一级（lib/ 的父目录） */
export function 插件目录(ctx) {
  const p = R(ctx?.pluginPath);
  if (p && fs.existsSync(p)) return p;
  try { return path.dirname(path.dirname(fileURLToPath(import.meta.url))); } catch { return ''; }
}

export function 发送者(event) {
  const a = (event && event.author) || {};
  return R(a.member_openid || a.user_openid || a.union_openid || a.id);
}

export function 群ID(event) {
  return R(event?.group_openid ?? event?.group_open_id);
}

/** 是否来自出题机器人：白名单优先，关键词兜底 */
export function 是出题消息(event, cfg) {
  const from = 发送者(event);
  const 白 = Array.isArray(cfg.出题机器人白名单) ? cfg.出题机器人白名单.map(R).filter(Boolean) : [];
  if (白.length && 白.includes(from)) return true;
  const 词 = Array.isArray(cfg.关键词) ? cfg.关键词.map(R).filter(Boolean) : ['请听题'];
  const content = String(event?.content || '');
  return 词.some((k) => content.includes(k));
}

/**
 * 重新加载题库。
 * 兼容两种放置位置（用户实测把题库放到了账号数据目录）：
 *   ① 插件目录 data/（权威位置，不被在线更新覆盖）
 *   ② ctx.dataPath（账号数据目录 data/<账号>/）
 * 两处都扫，合并题目；账号目录识别到的题库会【自动复制到插件 data 目录】，
 * 之后插件目录就是权威副本，用户无需手动搬。
 * 日志：只有真正异常（解析失败等）才 info 一次，高频加载走 debug，避免刷屏。
 */
export function 重载题库(ctx) {
  const 插件data = path.join(插件目录(ctx), 'data');
  const 账号data = R(ctx?.dataPath);
  const 有账号 = 账号data && fs.existsSync(账号data) && path.resolve(账号data) !== path.resolve(插件data);

  // ① 收集两处的题库文件，按【文件名】去重：账号目录优先（用户放置的源），
  //    插件目录是自动复制的副本；同名只保留账号版，避免题目重复加载。
  const 文件映射 = new Map();  // 文件名 -> {文件, 路径, 源}
  for (const f of 扫描题库文件(插件data)) 文件映射.set(f.文件, { ...f, 源: '插件' });
  if (有账号) for (const f of 扫描题库文件(账号data)) 文件映射.set(f.文件, { ...f, 源: '账号' }); // 覆盖同名插件版
  const 文件表 = [...文件映射.values()].sort((a, b) => a.文件.localeCompare(b.文件));

  const 合并 = {
    条目: [], 精确: new Map(), 报告: { 目录: [插件data, 有账号 ? 账号data : ''].filter(Boolean).join(' | '), 文件: [], 源文件: [], 题目数: 0, 错误: [] },
  };

  // ② 逐个文件加载（同名只加载一次）
  const 账号源题库 = [];
  for (const f of 文件表) {
    const r = 加载题库文件(f.路径);
    合并.条目.push(...r.条目);
    for (const [k, v] of r.精确) if (!合并.精确.has(k)) 合并.精确.set(k, v);
    合并.报告.文件.push({ 文件: f.文件, 题目数: r.报告.题目数, 源: f.源 });
    合并.报告.源文件.push({ 文件: f.文件, 路径: f.路径, 源: f.源 });
    if (f.源 === '账号' && r.报告.题目数 > 0) 账号源题库.push({ ...f, 有效题数: r.报告.题目数 });
    合并.报告.错误.push(...r.报告.错误.map((e) => `[${f.源}] ${e}`));
  }

  // ③ 账号目录识别到的题库 → 自动复制/覆盖到插件 data 目录。
  //    同名时内容不同就覆盖（用户更新账号题库后能生效），内容相同则跳过。
  let 已复制 = 0;
  let 已更新 = 0;
  if (账号源题库.length && 插件data) {
    try {
      fs.mkdirSync(插件data, { recursive: true });
      for (const src of 账号源题库) {
        const dst = path.join(插件data, path.basename(src.路径));
        if (path.resolve(src.路径) === path.resolve(dst)) continue;
        const 目标存在 = fs.existsSync(dst);
        const 需写入 = !目标存在 || !fs.readFileSync(dst).equals(fs.readFileSync(src.路径));
        if (需写入) {
          fs.copyFileSync(src.路径, dst);
          if (目标存在) 已更新 += 1; else 已复制 += 1;
        }
      }
    } catch (e) {
      合并.报告.错误.push(`[自动复制题库失败] ${e.message}`);
    }
  }

  合并.报告.题目数 = 合并.条目.length;
  合并.题目数 = 合并.条目.length;
  合并.文件 = 合并.报告.文件;
  合并.错误 = 合并.报告.错误;
  合并.已复制 = 已复制;
  合并.已更新 = 已更新;
  设题库(合并);
  // 日志降噪：正常加载走 debug；仅解析错误/复制失败才 info 一次
  let 调试开 = false;
  try { 调试开 = !!读配置(ctx).调试日志; } catch { /* 读不到配置时静默 */ }
  if (合并.报告.错误.length) ctx.logger?.info?.(`${日志前缀} 题库异常：${合并.报告.错误.join('；')}`);
  else if (调试开) ctx.logger?.debug?.(`${日志前缀} 题库加载：${合并.题目数} 题 / ${合并.报告.文件.length} 文件${已复制 + 已更新 ? `（自动同步 ${已复制 + 已更新} 个到插件目录）` : ''}`);
  return 合并;
}

/**
 * 组装正常答题的回复正文（4 种方式）。
 * 1=问题+答案 2=问题+答案+选项 3=答案+选项 4=选项（默认）
 * 匹配不到答案时由调用方传 答案=''，此时降级为只发选项。
 */
export function 组装回复(方式, question = '', answer = '', options = []) {
  const w = Number(方式) || 4;
  const 题 = R(question);
  const 答 = R(answer);
  const 选项文本 = (Array.isArray(options) ? options : []).map((o, i) => `${i + 1}、${R(o)}`).filter((x) => x.length > 2).join('\n');
  if (w === 1) return [题, 答].filter(Boolean).join('\n');
  if (w === 2) return [题, 答, 选项文本].filter(Boolean).join('\n');
  if (w === 3) return [答, 选项文本].filter(Boolean).join('\n');
  return 选项文本 || [题, 答].filter(Boolean).join('\n'); // 方式4=选项；无选项时退回题+答
}

/** 发答案：Markdown @目标用户 + 正文 + 耗时后缀。绝不 @ 出题机器人。
 *  传 配置={question,options,回复方式} 时按方式组装；不传则保持旧的纯答案行为（兼容采集等调用）。 */
export async function 发答案(ctx, event, 目标openid, 答案, 配置 = null) {
  const gid = 群ID(event);
  const target = gid ? `/v2/groups/${gid}/messages` : `/v2/users/${R(event?.author?.user_openid)}/messages`;
  const at标签 = 艾特(目标openid);
  const 正文 = 配置 && (配置.question || 配置.options)
    ? 组装回复(配置.回复方式, 配置.question, 答案, 配置.options)
    : 答案;
  const 内容 = `${at标签 ? at标签 + ' ' : ''}${正文}${耗时后缀(event.id)}`;
  const 体 = {
    content: '1', msg_type: 2, markdown: { content: 内容 },
    msg_id: event.id, msg_seq: nextSeq(event.id),
  };
  try {
    await ctx.actions.call(target, 体);
    return true;
  } catch (e) {
    ctx.logger?.warn?.(`${日志前缀} 被动回复失败，降级主动：${e?.message || e}`);
    try {
      await ctx.actions.call(target, { content: '1', msg_type: 2, markdown: { content: 内容 } });
      return true;
    } catch (e2) {
      ctx.logger?.error?.(`${日志前缀} 主动发送也失败：${e2?.message || e2}`);
      return false;
    }
  }
}

/** 通用指令发送器：菜单/帮助走 Markdown，带耗时后缀与底部按钮 */
export async function 发指令回复(ctx, event, 文本, 用MD = false, 键盘 = null) {
  const gid = 群ID(event);
  const target = gid ? `/v2/groups/${gid}/messages` : `/v2/users/${R(event?.author?.user_openid)}/messages`;
  // 蓝色艾特：指令回复 @ 发指令的人（与 wenda/xjyl 一致）
  const 触发者 = R(event?.author?.member_openid || event?.author?.user_openid || '');
  const at前缀 = 触发者 ? 艾特(触发者) + '\n' : '';
  const 正文 = at前缀 + 文本 + 耗时后缀(event.id);
  // 所有指令文案都用了 Markdown 语法（## /**/ > 灰块），必须一律走 msg_type=2，
  // 否则客户端把「##」「>」当普通字符显示（用户截图反馈的问题）。
  const md = true;
  const 体 = md
    ? { content: '1', msg_type: 2, markdown: { content: 正文 }, msg_id: event.id, msg_seq: nextSeq(event.id) }
    : { content: 正文, msg_type: 0, msg_id: event.id, msg_seq: nextSeq(event.id) };
  // 官方 keyboard 必须包一层 { content: ... }，直接放键盘对象客户端不显示按钮
  if (键盘) 体.keyboard = { content: 键盘 };
  try {
    await ctx.actions.call(target, 体);
    return true;
  } catch (e) {
    ctx.logger?.warn?.(`${日志前缀} 指令回复失败：${e?.message || e}`);
    try {
      delete 体.msg_id; delete 体.msg_seq; delete 体.keyboard;
      await ctx.actions.call(target, 体);
      return true;
    } catch (e2) {
      ctx.logger?.error?.(`${日志前缀} 指令回复降级也失败：${e2?.message || e2}`);
      return false;
    }
  }
}

export { 取题库, 主菜单按钮, 更新按钮 };
