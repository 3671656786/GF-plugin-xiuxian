/* ============================================================
 * lib/commands.mjs —— 聊天指令解析与处理
 * ============================================================ */
import {
  检查更新 as 检查更新命令, 确认更新 as 确认更新命令,
  切换更新源, 设置令牌, 取消更新,
} from './update-commands.mjs?v=v1796382840704';
import { 当前版本 as 运行时版本 } from './update.mjs?v=v1796382840704';
import { 主菜单, 帮助文本, 状态文本 } from './ui.mjs?v=v1796382840704';
import { 主菜单按钮, 更新按钮 } from './reply.mjs?v=v1796382840704';
import { R, 群ID, 发送者, 发指令回复, 重载题库 } from './core.mjs?v=v1796382840704';
import { 取题库, 出题方缓存, 版本 } from './state.mjs?v=v1796382840704';
import { 读配置, 写配置, 读统计, 统计快照 } from './config.mjs?v=v1796382840704';

const 指令表 = {
  菜单: /^(?:修仙答题|答题菜单|答题助手|答题)$/u,
  状态: /^(?:修仙答题状态|答题状态|答题助手状态)$/u,
  重载: /^(?:修仙答题重载|答题重载|重载答题题库|刷新答题题库)$/u,
  开关: /^(?:答题开启|答题关闭|修仙答题开|修仙答题关)$/u,
  帮助: /^(?:答题帮助|修仙答题帮助|答题助手菜单)$/u,
  设出题方: /^(?:答题设置出题方|设置出题机器人)(?:#([A-Za-z0-9_-]+))?$/u,
  检查更新: /^(?:答题检查更新|答题版本)$/u,
  更新插件: /^答题更新插件$/u,
  // 更新类指令【强制带「答题」前缀】，避免与 wenda 的裸「确认更新」同时响应
  确认更新: /^答题确认更新(?:#([\s\S]+))?$/u,
  取消更新: /^答题取消更新$/u,
  更新源: /^(?:答题更新源|答题下载源)(?:#([A-Za-z0-9_-]+))?$/u,
  设置令牌: /^(?:答题设置令牌|答题令牌)(?:#([\s\S]+))?$/u,
};

/** @returns {boolean} 是否处理了指令 */
export async function 处理指令(ctx, event, cfg) {
  const 原文 = R(event?.content)
    .replace(/<qqbot-at-user[^>]*>/gi, '')
    .replace(/<@!?[A-Za-z0-9_-]+>/g, '')
    .replace(/^[\/\s]+/, '')
    .trim();
  if (!原文) return false;

  const 发送 = (文本) => 发指令回复(ctx, event, 文本, true, 更新按钮());

  // 在线更新类指令
  if (指令表.检查更新.test(原文) || 指令表.更新插件.test(原文)) { await 检查更新命令(ctx, event, 发送); return true; }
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
    const gid = 群ID(event);
    const snap = 统计快照(读统计(ctx), gid);
    回复 = 主菜单({
      启用: !!(cfg.群开关?.[gid]), 题库数: 取题库()?.题目数 || 0,
      今日命中: snap.当日全局.命中, 今日收到: snap.当日全局.收到,
      版本: 运行时版本(ctx, 版本),
    });
    用MD = true;
    键盘 = 主菜单按钮();
  } else if (指令表.状态.test(原文)) {
    const gid = 群ID(event);
    const snap = 统计快照(读统计(ctx), gid);
    const q = 取题库();
    回复 = 状态文本({
      题库数: q?.题目数 || 0, 题库文件数: q?.报告?.文件?.length || 0,
      题库错误: q?.报告?.错误?.length ? '⚠ ' + q.报告.错误.join('；') : '题库状态正常',
      本群开关: !!(cfg.群开关?.[gid]),
    }, snap);
    用MD = true;
  } else if (指令表.重载.test(原文)) {
    const r = 重载题库(ctx);
    回复 = `## 题库已重载\n> 共 **${r.题目数}** 题，来自 ${r.报告.文件.length} 个文件${r.报告.错误.length ? '\n> ⚠ ' + r.报告.错误.join('；') : ''}`;
  } else if (指令表.开关.test(原文)) {
    const 发送者id = 发送者(event);
    const 主人 = R(cfg.主人openid) || '6E0B188704AC0611617425B687DB9034';
    if (发送者id !== 主人) {
      await 发送('## 无权限\n> 本群答题开关仅最高权限者（主人）可切换。');
      return true;
    }
    const gid = 群ID(event);
    if (!gid) { await 发送('## 无法识别群\n> 请在群内发送此指令。'); return true; }
    const 开 = /开启|开$/.test(原文);
    const 群开关 = { ...(cfg.群开关 || {}) };
    群开关[gid] = 开;
    // 首次开启时联动打开全局总闸（总闸默认 false）。关闭本群不动总闸，避免影响其他群。
    const patch = { 群开关 };
    if (开 && !cfg.启用) patch.启用 = true;
    写配置(ctx, patch);
    const 题数 = Number(取题库()?.题目数) || 0;
    回复 = `## 本群答题已${开 ? '开启' : '关闭'}\n> 本群开关：${开 ? '运行中' : '已暂停'}\n> 题库：${题数 > 0 ? `✓ 已检测到 ${题数} 题` : '⚠ 未检测到题库 — 请放题库到 data/（文件名以 xiuxian_title 开头）并发「答题重载」'}`;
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
    if (!id) id = 出题方缓存.get(群ID(event)) || '';  // 只取本群缓存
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
