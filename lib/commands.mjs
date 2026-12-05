/* ============================================================
 * lib/commands.mjs —— 聊天指令解析与处理
 * ============================================================ */
import {
  检查更新 as 检查更新命令, 确认更新 as 确认更新命令,
  切换更新源, 设置令牌, 取消更新,
} from './update-commands.mjs?v=v1796477125443';
import { 当前版本 as 运行时版本 } from './update.mjs?v=v1796477125443';
import { 主菜单, 自动答题页, 帮助文本, 状态文本 } from './ui.mjs?v=v1796477125443';
import { 主菜单按钮, 自动答题按钮, 更新按钮 } from './reply.mjs?v=v1796477125443';
import { R, 群ID, 发送者, 发指令回复, 重载题库 } from './core.mjs?v=v1796477125443';
import { 取题库, 出题方缓存, 版本, 取采集态 } from './state.mjs?v=v1796477125443';
import { 读配置, 写配置, 读统计, 统计快照 } from './config.mjs?v=v1796477125443';
import { 开始采集, 停止采集, 读累计统计 } from './collect.mjs?v=v1796477125443';
import { 采集题库概览 } from './date-bank.mjs?v=v1796477125443';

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
  // 采集类指令（仅主人）
  开始采集: /^(?:开始采集题目|答题开始采集)$/u,
  停止采集: /^(?:停止采集题目|答题停止采集)$/u,
  回复方式: /^(?:答题回复方式)(?:#(\d))?$/u,
  新题库开关: /^(?:答题新题库)(?:#(开|关|开启|关闭))?$/u,
  采集状态: /^(?:答题采集状态)$/u,
  // 小主人（仅最高权限者可设置/查看/清除）
  设小主人: /^(?:设置小主人)(?:#([A-Za-z0-9_-]+))?$/u,
  查小主人: /^(?:查看小主人)$/u,
  清小主人: /^(?:清除小主人|取消小主人)$/u,
  // 自动答题分界面入口
  自动答题页: /^(?:自动答题|答题采集菜单|采集菜单)$/u,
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

  // ── 权限判断 ──
  const gid = 群ID(event);
  const from = 发送者(event);
  const 是最高主人 = () => from === (R(cfg.主人openid) || '6E0B188704AC0611617425B687DB9034');
  const 是小主人 = () => { const x = R(cfg.小主人openid); return !!x && from === x; };
  // 采集/设置类指令：最高主人与小主人权限相等（唯独小主人设置类只有最高主人能操作）
  const 有管理权限 = () => 是最高主人() || 是小主人();

  if (指令表.设小主人.test(原文) || 指令表.查小主人.test(原文) || 指令表.清小主人.test(原文)) {
    if (!是最高主人()) { await 发送('## 无权限\n> 设置/查看/清除小主人仅最高权限者（主人）可用。'); return true; }
    if (指令表.查小主人.test(原文)) {
      const x = R(cfg.小主人openid);
      await 发送(x ? `## 当前小主人\n> ${x}` : '## 未设置小主人\n> 用法：设置小主人#openid');
      return true;
    }
    if (指令表.清小主人.test(原文)) {
      const old = R(cfg.小主人openid);
      写配置(ctx, { 小主人openid: '' });
      await 发送(old ? `## 已清除小主人\n> 原小主人：${old}` : '## 未设置小主人\n> 无需清除。');
      return true;
    }
    const m = 指令表.设小主人.exec(原文);
    const v = R(m?.[1]);
    if (!v) { await 发送('## 参数错误\n> 用法：设置小主人#openid'); return true; }
    写配置(ctx, { 小主人openid: v });
    await 发送(`## 小主人已设置\n> ${v}\n> 小主人除不能设置小主人外，其他主人权限相等。`);
    return true;
  }
  if (指令表.开始采集.test(原文) || 指令表.停止采集.test(原文) || 指令表.回复方式.test(原文)
    || 指令表.新题库开关.test(原文) || 指令表.采集状态.test(原文)) {
    if (!有管理权限()) { await 发送('## 无权限\n> 此指令仅主人或小主人可用。'); return true; }
    if (!gid) { await 发送('## 无法识别群\n> 请在群内发送此指令。'); return true; }
  }
  if (指令表.开始采集.test(原文)) {
    if (!cfg.启用 || cfg.群开关?.[gid] !== true) {
      await 发送('## 请先开启答题\n> 采集需要先在本群发「答题开启」打开答题开关。');
      return true;
    }
    const r = await 开始采集(ctx, event, cfg);
    await 发送(r.ok
      ? '## 已开始采集题目\n> 已向出题机器人申请题目，循环采集中；主人发「停止采集题目」可停止。'
      : `## 启动失败\n> ${r.原因 || '未知错误'}`);
    return true;
  }
  if (指令表.停止采集.test(原文)) {
    const 态 = 取采集态(gid);
    await 停止采集(ctx, event, '主人手动停止', false);
    await 发送(态 ? '## 已停止采集\n> 本群采集已关闭。' : '## 当前未在采集\n> 无需停止。');
    return true;
  }
  if (指令表.回复方式.test(原文)) {
    const m = 指令表.回复方式.exec(原文);
    if (!m?.[1]) {
      await 发送(`## 当前回复方式：${cfg.回复方式 || 4}\n> 1=问题+答案 2=问题+答案+选项 3=答案+选项 4=答案（默认）\n> 用法：答题回复方式#数字`);
      return true;
    }
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > 4) { await 发送('## 参数错误\n> 回复方式只能是 1-4。'); return true; }
    const next = 写配置(ctx, { 回复方式: n });
    await 发送(`## 回复方式已设为 ${n}\n> ${['', '问题+答案', '问题+答案+选项', '答案+选项', '答案'][n]}`);
    return true;
  }
  if (指令表.新题库开关.test(原文)) {
    const m = 指令表.新题库开关.exec(原文);
    const 群新题库 = { ...(cfg.群新题库 || {}) };
    const 开 = !m?.[1] ? 群新题库[gid] !== true : /开/.test(m[1]);
    群新题库[gid] = 开;
    写配置(ctx, { 群新题库 });
    const 概览 = 采集题库概览(ctx);
    await 发送(`## 本群新题库已${开 ? '开启' : '关闭'}\n> 启用后同题优先查新题库（当前 ${概览.题目数} 题），未命中再查旧题库。`);
    return true;
  }
  if (指令表.采集状态.test(原文)) {
    const 态 = 取采集态(gid);
    const 概览 = 采集题库概览(ctx);
    const 行 = [
      `## 采集状态`,
      `> 采集中：${态?.运行中 ? '是' : '否'}　本轮：${态?.轮次 || 0}`,
      `> 新题库：${概览.题目数} 题（含选项 ${概览.有选项数}）`,
      `> 本群新题库：${cfg.群新题库?.[gid] ? '开启' : '关闭'}　回复方式：${cfg.回复方式 || 4}`,
      `> 出题机器人：${R(cfg.出题机器人openid) || '默认'}`,
    ];
    await 发送(行.join('\n'));
    return true;
  }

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
  } else if (指令表.自动答题页.test(原文)) {
    const gid = 群ID(event);
    const 态 = 取采集态(gid);
    const 概览 = 采集题库概览(ctx);
    const 累计 = 读累计统计(ctx);
    回复 = 自动答题页({
      采集中: !!态?.运行中,
      当前进度: 态 ? `第${态.轮次 + 1}轮` : '—',
      本群新题库: cfg.群新题库?.[gid] === true,
      新题库题数: 概览.题目数,
      回复方式: cfg.回复方式 || 4,
      出题机器人: R(cfg.出题机器人openid) || '默认 FBFFE6DF...',
      答题目标: R(cfg.答题目标openid) || '默认 6A511E72...',
      小主人: R(cfg.小主人openid) || '未设置',
      累计回答: 累计.回答, 累计新增: 累计.新增, 累计更正: 累计.更正, 累计开始: 累计.开始时间,
    });
    用MD = true;
    键盘 = 自动答题按钮();
  } else if (指令表.状态.test(原文)) {
    const gid = 群ID(event);
    const snap = 统计快照(读统计(ctx), gid);
    const q = 取题库();
    const 概览 = 采集题库概览(ctx);
    回复 = 状态文本({
      题库数: q?.题目数 || 0, 题库文件数: q?.报告?.文件?.length || 0,
      题库错误: q?.报告?.错误?.length ? '⚠ ' + q.报告.错误.join('；') : '题库状态正常',
      本群开关: !!(cfg.群开关?.[gid]),
      采集中: !!取采集态(gid)?.运行中,
      本群新题库: cfg.群新题库?.[gid] === true,
      新题库题数: 概览.题目数,
      新题库选项数: 概览.有选项数,
      回复方式: cfg.回复方式 || 4,
    }, snap);
    用MD = true;
  } else if (指令表.重载.test(原文)) {
    const r = 重载题库(ctx);
    回复 = `## 题库已重载\n> 共 **${r.题目数}** 题，来自 ${r.报告.文件.length} 个文件${r.报告.错误.length ? '\n> ⚠ ' + r.报告.错误.join('；') : ''}`;
  } else if (指令表.开关.test(原文)) {
    if (!有管理权限()) {
      await 发送('## 无权限\n> 本群答题开关仅主人或小主人可切换。');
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
