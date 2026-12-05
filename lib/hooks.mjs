/* ============================================================
 * lib/hooks.mjs —— 生命周期与消息主循环
 * ============================================================ */
import { 提取题目含选项, 提取题目, 取目标用户 } from './extract.mjs?v=v1796457725231';
import { 处理采集消息 } from './collect.mjs?v=v1796457725231';
import { 查采集题, 读采集题库 } from './date-bank.mjs?v=v1796457725231';
import { 匹配题干 } from './bank.mjs?v=v1796457725231';
import { 是重复消息, 已答过, 记作答, 指纹 } from './session.mjs?v=v1796457725231';
import { 读配置, 写配置, 读统计, 统计快照, 加统计, 记匹配方式 } from './config.mjs?v=v1796457725231';
import { 注册网页后台 } from './web-console.mjs?v=v1796457725231';
import { 标记请求开始 } from './reply.mjs?v=v1796457725231';
import { 处理指令 } from './commands.mjs?v=v1796457725231';
import {
  R, 发送者, 群ID, 是出题消息, 发答案, 重载题库,
} from './core.mjs?v=v1796457725231';
import {
  版本, 日志前缀, GROUP_TYPES, 取题库, 出题方缓存, seqByMsg, 清空运行态, 采集态,
} from './state.mjs?v=v1796457725231';
import { 当前版本 as 运行时版本 } from './update.mjs?v=v1796457725231';

/** 采集循环与超时由 collect.mjs 内部按群 setTimeout 调度（仿 wenda loop.mjs），无需全局巡检 */

export async function plugin_init(ctx) {
  const cfg = 读配置(ctx);
  重载题库(ctx);
  if (cfg.调试日志) ctx.logger?.debug?.(`${日志前缀} v${运行时版本(ctx, 版本)} 已加载，自动答题：${cfg.启用 ? '开' : '关'}`);
  try {
    注册网页后台(ctx, {
      当前版本: () => 运行时版本(ctx, 版本),
      题库: () => 取题库(),
      重载题库: () => 重载题库(ctx),
      读配置: () => 读配置(ctx),
      写配置: (p) => 写配置(ctx, p),
      读统计: () => 读统计(ctx),
      统计快照: (gid) => 统计快照(读统计(ctx), gid),
    });
  } catch (e) {
    ctx.logger?.warn?.(`${日志前缀} 控制台注册失败：${e?.message || e}`);
  }
}

export async function plugin_cleanup(ctx) {
  seqByMsg.clear();
  清空运行态();
  try { if (读配置(ctx).调试日志) ctx.logger?.debug?.(`${日志前缀} 已卸载`); } catch { /* 卸载时不强求 */ }
}

export async function plugin_onmessage(ctx, event) {
  if (!event || typeof event !== 'object') return;
  try {
    const t = String(event.t || '');
    if (!GROUP_TYPES.includes(t)) return;
    // 登记耗时起点（按 msg_id 隔离，多用户并发不串）
    标记请求开始(event);

    // 注意：不能过滤 author.bot===true —— 出题机器人正是监听对象。
    // 只排除自己发的消息，防止自问自答。
    const from = 发送者(event);
    const cfg0 = 读配置(ctx);
    const 自己 = R(ctx?.botOpenId || ctx?.selfOpenId || ctx?.account?.openid || ctx?.robot?.openid);
    // 采集诊断：仅「调试日志」开启时输出，用于定位「运行几分钟后出题机器人消息被丢弃」
    const 诊断 = (msg) => { if (cfg0.调试日志) ctx.logger?.info?.(`[采集诊断] ${msg}`); };
    const gid0 = 群ID(event);
    诊断(`收到 t=${t} id=${event?.id} from=${from} 群=${gid0} 采集=${!!采集态.get(gid0)?.运行中} bot=${!!event.author?.bot} contentlen=${String(event?.content || '').length}`);
    if (自己 && from === 自己) { 诊断('丢弃：自己发的消息'); return; }  // 绝不处理自己发的消息（防自问自答/自采集）

    if (是重复消息(event.id)) { 诊断(`丢弃：重复消息 id=${event?.id}`); return; }

    const cfg = cfg0;
    // 高频日志默认静默：框架控制台连 DEBUG 都刷屏，只有显式开启「调试日志」才输出
    const 调试 = (msg) => { if (cfg.调试日志) ctx.logger?.debug?.(msg); };
    // 用户指令先行（普通用户发的），避免被当成题目
    if (!event.author?.bot && await 处理指令(ctx, event, cfg)) return;

    const gid = 群ID(event);
    // 本群开关默认关闭，只有主人在群里发「答题开启」才置 true；全局启用作为总闸
    if (!cfg.启用 || cfg.群开关?.[gid] !== true) { 诊断(`丢弃：群开关关闭 启用=${cfg.启用} 群开关=${cfg.群开关?.[gid]}`); return; }

    const 只答群 = Array.isArray(cfg.只答群) ? cfg.只答群.map(R) : [];
    const 排除群 = Array.isArray(cfg.排除群) ? cfg.排除群.map(R) : [];
    if (只答群.length && !只答群.includes(gid)) { 诊断('丢弃：不在只答群'); return; }
    if (排除群.includes(gid)) { 诊断('丢弃：在排除群'); return; }

    // 采集态只「接管出题机器人本人的题目/判定消息」；其他用户正常发消息/答题不受影响，
    // 继续走下面的正常答题链路。collect.mjs 内部已按发送者+被出题人双重过滤。
    const 采集运行 = !!采集态.get(gid)?.运行中;
    const 出题方ID = R(cfg.出题机器人openid) || 'FBFFE6DF6BB68AF85B4B184ED1452271';
    if (采集运行 && from === 出题方ID) {
      诊断(`进入采集引擎 from=${from} 匹配出题方=${出题方ID}`);
      // 出题机器人发的消息一律交给采集引擎判定并吞掉：
      // 属于目标本人的题→作答采集；其他玩法的题→忽略。绝不落到正常答题链路造成干扰。
      const 结果 = await 处理采集消息(ctx, event, cfg, {
        旧匹配: (q) => 匹配题干(q, 取题库())?.答案 || null,
      });
      诊断(`采集引擎返回 ${JSON.stringify(结果)}`);
      return;
    }
    if (采集运行) 诊断(`采集运行中但 from=${from} ≠ 出题方=${出题方ID}，走正常答题链路`);
    // 注意：这里没有 return 的情况下（普通用户发的消息）继续走正常答题/指令链路，
    // 保证其他用户正常使用本机器人答题不受采集模式影响。

    if (!是出题消息(event, cfg)) { 加统计(ctx, '排除', 1, gid); return; }
    出题方缓存.set(gid, from);
    加统计(ctx, '收到', 1, gid);

    const 题 = 提取题目含选项(event.content);
    if (!题 || !题.题干) { 加统计(ctx, '排除', 1, gid); return; }

    // @ 出题机器人 @ 的目标用户（mentions[0]），绝不 @ 出题机器人本人
    const 目标用户 = 取目标用户(event, 自己 || from);
    if (!目标用户) {
      调试(`${日志前缀} 未找到被@的目标用户，跳过第${题.题号}题`);
      return;
    }
    // 正常答题保持原有艾特逻辑：@ 出题机器人 @ 的目标用户，不做采集目标的校验。
    // 采集目标（6A511E72...）只在采集流程里用于判断「题是否出给采集目标本人」。

    const fp = 指纹(题.题干);
    if (已答过(gid, 目标用户, 题.题号, fp)) {
      调试(`${日志前缀} 重复题目已跳过：群${gid} 用户${目标用户} 第${题.题号}题`);
      return;
    }

    // 找答案：本群启用新题库时【同时找两个题库】—— 新题库优先，未命中再查旧题库
    let 答案 = '';
    let 方式 = '';
    if (cfg.群新题库?.[gid] === true) {
      const newHit = 查采集题(读采集题库(ctx), 题.题干);
      if (newHit?.answer) { 答案 = newHit.answer; 方式 = `新题库-${newHit.方式}`; }
    }
    if (!答案) {
      const hit = 匹配题干(题.题干, 取题库());
      if (hit) { 答案 = hit.答案; 方式 = hit.方式; }  // bank.mjs 返回中文字段「答案」
    }

    const 回复配置 = { question: 题.题干, options: 题.选项 || [], 回复方式: cfg.回复方式 || 4 };
    if (!答案) {
      // 匹配不到 → 降级为只发选项，让用户自己选；没有选项则跳过
      加统计(ctx, '未命中', 1, gid);
      if ((题.选项 || []).length) await 发答案(ctx, event, 目标用户, '', 回复配置);
      调试(`${日志前缀} 未命中：第${题.题号}题「${题.题干.slice(0, 40)}」`);
      return;
    }

    const ok = await 发答案(ctx, event, 目标用户, 答案, 回复配置);
    if (ok) {
      记作答(gid, 目标用户, 题.题号, fp);
      加统计(ctx, '命中', 1, gid);
      加统计(ctx, '发送', 1, gid);
      记匹配方式(ctx, 方式.startsWith('新题库') ? '精确' : 方式, gid);
      调试(`${日志前缀} 第${题.题号}题 → ${答案}（${方式}）→ 群${gid} 用户${目标用户}`);
    } else {
      加统计(ctx, '失败', 1, gid);
    }
  } catch (e) {
    ctx.logger?.error?.(`${日志前缀} 处理失败：${e?.message || e}`);
  }
}
