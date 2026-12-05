/* ============================================================
 * lib/reply.mjs —— 消息发送增强（仿 GF-plugin-wenda / GF-plugin-xjyl）
 *   · 响应用时 = 服务器处理用时（收到事件 → 完成回复）
 *   · 回复用时 = 端到端延时（QQ 发送 → 完成回复），含网络+排队
 *   · 底部菜单按钮（官方 inline keyboard，点击填入指令）
 *   · 蓝色艾特 = <qqbot-at-user>（在 ui.mjs 的蓝链基础上，发送侧统一）
 *
 * 并发安全：耗时起点按 msg_id 存 Map，不用全局变量——
 * 避免 wenda/xjyl 那种全局「本次请求开始」在多用户同时答题时串数据。
 * ============================================================ */

const 起点表 = new Map();   // msg_id -> { 服务器, 消息发送 }
const 起点上限 = 500;

/** 收到事件时登记起点（在 plugin_onmessage 最前面调用） */
export function 标记请求开始(event) {
  const now = Date.now();
  let 消息发送 = 0;
  try {
    const 候选 = [event?.timestamp, event?.d?.timestamp, event?.data?.timestamp];
    for (const v of 候选) {
      if (v === undefined || v === null || v === '') continue;
      let ms = 0;
      if (typeof v === 'number' || /^\d+$/.test(String(v))) {
        const ts = Number(v);
        if (!Number.isFinite(ts) || ts <= 0) continue;
        ms = ts < 1e12 ? ts * 1000 : ts;
      } else {
        const parsed = Date.parse(String(v));
        if (Number.isFinite(parsed)) ms = parsed;
      }
      if (ms && ms <= now + 2000 && now - ms <= 5 * 60 * 1000) { 消息发送 = ms; break; }
    }
  } catch {}
  if (!消息发送) 消息发送 = now;
  const id = String(event?.id || `${now}-${Math.random()}`);
  起点表.set(id, { 服务器: now, 消息发送 });
  if (起点表.size > 起点上限) {
    const first = 起点表.keys().next().value;
    if (first) 起点表.delete(first);
  }
  return id;
}

function 合法耗时(起点) {
  if (!起点) return null;
  const 差 = Date.now() - 起点;
  return Number.isFinite(差) && 差 >= 0 && 差 <= 60000 ? 差 : null;
}

/** 生成耗时后缀（灰色引用块），按 msg_id 取起点，取完即删 */
export function 耗时后缀(msgId) {
  const rec = 起点表.get(String(msgId)) || {};
  起点表.delete(String(msgId));
  const 用 = 合法耗时(rec.服务器);
  let 回 = 合法耗时(rec.消息发送);
  if (回 === null && 用 !== null) 回 = 用;
  let s = '';
  if (用 !== null) s += `\n\n> 响应用时: ${用}ms`;
  if (回 !== null) s += `\n> 回复耗时: ${回}ms`;
  return s;
}

/** 蓝色艾特标签（官方新语法，Markdown 生效） */
export function 艾特(openid) {
  const id = String(openid || '').trim();
  return id ? `<qqbot-at-user id="${id}" />` : '';
}

/** 底部菜单按钮（inline keyboard） */
export function 按钮(id, label, data, style = 1) {
  const t = String(label || '').slice(0, 20) || '按钮';
  return {
    id: String(id),
    render_data: { label: t, visited_label: t, style },
    action: {
      type: 2,
      permission: { type: 2 },
      data: String(data || '').slice(0, 100),
      enter: false,
      unsupport_tips: '当前客户端不支持此操作',
    },
  };
}

export function 键盘(rows) {
  const r = (Array.isArray(rows) ? rows : []).filter((x) => Array.isArray(x) && x.length).slice(0, 5);
  if (!r.length) return undefined;
  return { rows: r.map((row) => ({ buttons: row.slice(0, 5) })) };
}

/** 主菜单底部按钮组 */
export function 主菜单按钮() {
  return 键盘([
    [
      按钮('xx_btn_auto', '自动答题', '自动答题'),
      按钮('xx_btn_menu', '答题菜单', '修仙答题'),
    ],
    [
      按钮('xx_btn_status', '答题状态', '答题状态'),
      按钮('xx_btn_help', '帮助', '答题帮助', 0),
    ],
  ]);
}

/** 自动答题（采集）页底部按钮组 */
export function 自动答题按钮() {
  return 键盘([
    [
      按钮('xx_btn_ac_start', '开始采集', '开始采集题目'),
      按钮('xx_btn_ac_stop', '停止采集', '停止采集题目'),
    ],
    [
      按钮('xx_btn_ac_status', '采集状态', '答题采集状态'),
      按钮('xx_btn_ac_menu', '答题菜单', '修仙答题'), 0,
    ],
  ]);
}

/** 更新页底部按钮组 */
export function 更新按钮() {
  return 键盘([[
    按钮('xx_btn_check', '检查更新', '答题检查更新'),
    按钮('xx_btn_update', '更新插件', '答题更新插件'),
  ]]);
}
