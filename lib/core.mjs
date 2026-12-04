/* ============================================================
 * lib/core.mjs —— 核心能力：路径/发送器/题库重载
 * 只依赖底层模块，不引用指令与生命周期，避免循环依赖。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { 加载题库 } from './bank.mjs?v=v1796362044786';
import { 艾特, 耗时后缀, 主菜单按钮, 更新按钮 } from './reply.mjs?v=v1796362044786';
import { 取题库, 设题库, 日志前缀, nextSeq } from './state.mjs?v=v1796362044786';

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

/** 重新加载题库 */
export function 重载题库(ctx) {
  const dir = path.join(插件目录(ctx), 'data');
  const r = 加载题库(dir);
  设题库(r);
  ctx.logger?.info?.(`${日志前缀} 题库加载：${r.题目数} 题 / ${r.报告.文件.length} 文件${r.报告.错误.length ? '（' + r.报告.错误.join('；') + '）' : ''}`);
  return r;
}

/** 发答案：Markdown @目标用户 + 修仙答N + 耗时后缀。绝不 @ 出题机器人。 */
export async function 发答案(ctx, event, 目标openid, 答案) {
  const gid = 群ID(event);
  const target = gid ? `/v2/groups/${gid}/messages` : `/v2/users/${R(event?.author?.user_openid)}/messages`;
  const at标签 = 艾特(目标openid);
  const 内容 = `${at标签 ? at标签 + ' ' : ''}${答案}${耗时后缀(event.id)}`;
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
