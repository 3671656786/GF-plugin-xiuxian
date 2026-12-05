/* ============================================================
 * 修仙答题助手 · 控制台内嵌页面（webui/remote.js）
 * 设计系统：与 GF-plugin-wenda / GF-plugin-xjyl / GF-kzt 同源
 *   · 青绿渐变底 + 半透明毛玻璃卡片 + 220px 侧边栏 + 顶部 Toast
 *   · 响应式：手机(<=820) / 平板(821-1180) / 桌面(1181-1599) / 大屏(>=1600)
 *   · 手机侧栏转底部 TabBar；桌面主面板铺满可用区域，绝不限宽居中
 * 契约：React 由宿主 importmap 注入；默认导出组件收到
 *   { apiBase, moduleBase, fetch, navigate, pluginId, accountKey, pagePath }
 * ============================================================ */
import React, { useCallback, useEffect, useState } from 'react';

const h = React.createElement;
const 令牌键 = 'xiuxian-token';

const CSS = `.xx-admin{--ink:#0b1220;--text:#0f172a;--heading:#1e293b;--muted:#64748b;--accent:#0f766e;--accent-2:#0d9488;--accent-soft:rgba(15,118,110,.12);--ok:#059669;--warn:#b45309;--fail:#dc2626;--card:rgba(255,255,255,.52);--radius:16px;--radius-sm:10px;--font:"Manrope","PingFang SC","Microsoft YaHei",sans-serif;--mono:ui-monospace,Consolas,monospace;--sidebar-w:220px;--mobile-nav-h:4.25rem;--safe-bottom:env(safe-area-inset-bottom,0px);box-sizing:border-box;display:flex;min-height:100%;height:100%;max-height:none;overflow:hidden;color:var(--text);font-family:var(--font);font-size:13px;line-height:1.55;background:radial-gradient(900px 520px at 8% -6%,rgba(45,212,191,.28),transparent 55%),radial-gradient(780px 480px at 96% 4%,rgba(56,189,248,.2),transparent 52%),linear-gradient(155deg,#e0f2fe,#ecfeff 42%,#e0f7f4)}
.xx-admin *,.xx-admin *:before,.xx-admin *:after{box-sizing:border-box}
.xx-admin .sidebar{width:var(--sidebar-w);flex-shrink:0;display:flex;flex-direction:column;gap:4px;padding:18px 12px;background:#ffffff4d;backdrop-filter:blur(16px);border-right:1px solid rgba(255,255,255,.4);overflow:auto}
.xx-admin .brand{font-weight:800;font-size:1.25rem;padding:8px 10px 18px;line-height:1.2;color:var(--heading)}
.xx-admin .brand small{display:block;margin-top:6px;font-size:10px;font-weight:500;letter-spacing:.08em;color:#475569a6}
.xx-admin .nav-item{display:flex;align-items:center;gap:8px;width:100%;padding:10px 12px;border-radius:12px;border:1px solid transparent;background:transparent;color:#334155d1;font:inherit;font-size:13px;font-weight:600;text-align:left;cursor:pointer;transition:.2s;min-height:44px}
.xx-admin .nav-item:hover{background:#ffffff73;color:var(--heading)}
.xx-admin .nav-item.active{background:#14b8a633;border-color:rgba(45,212,191,.4);color:#0f766e}
.xx-admin .main{flex:1 1 auto;min-width:0;min-height:0;overflow:auto;padding:20px 22px 28px}
.xx-admin .page-title{margin:0 0 4px;font-weight:800;font-size:1.45rem;color:var(--heading)}
.xx-admin .page-sub{margin:0 0 16px;font-size:12px;color:var(--muted)}
.xx-admin .btn{font:inherit;font-size:13px;font-weight:600;border-radius:var(--radius-sm);padding:9px 13px;cursor:pointer;transition:.2s;min-height:44px}
.xx-admin .btn:hover:not(:disabled){transform:translateY(-1px)}
.xx-admin .btn:disabled{opacity:.5;cursor:not-allowed}
.xx-admin .btn-ghost{background:transparent;border:1px solid rgba(255,255,255,.55);color:#0f766e}
.xx-admin .btn-secondary{background:#fff3;border:1px solid rgba(255,255,255,.4);color:var(--text)}
.xx-admin .chip.group{background:rgba(224,242,254,.75);color:#0369a1}
.xx-admin .btn-solid{background:linear-gradient(135deg,var(--accent),var(--accent-2));color:#fff;border:0}
.xx-admin .btn-danger{background:#dc26261f;border:1px solid #dc262655;color:var(--fail)}
.xx-admin .stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:14px}
.xx-admin .stat-card,.xx-admin .panel{background:#fff3;border:1px solid rgba(255,255,255,.4);border-radius:1rem;padding:16px;backdrop-filter:blur(16px)}
.xx-admin .stat-card{display:flex;flex-direction:column;gap:4px}
.xx-admin .stat-card .label{color:#475569;font-size:13px;font-weight:600}
.xx-admin .stat-card .value{font-size:1.5rem;font-weight:800;color:#0d9488;font-variant-numeric:tabular-nums;line-height:1.2}
.xx-admin .inline-label{color:#475569;font-size:13px;font-weight:600;white-space:nowrap}
.xx-admin .stat-table{display:flex;flex-direction:column;gap:6px;margin-top:10px}
.xx-admin .stat-row{display:flex;gap:10px;align-items:flex-start;padding:8px 10px;background:#0f172a08;border-radius:8px;font-size:12px;line-height:1.6}
.xx-admin .stat-row .stat-label{flex:0 0 76px;font-weight:700;color:#0d9488}
.xx-admin .stat-row .stat-val{flex:1;color:#475569;word-break:break-all}
@media(max-width:820px){.xx-admin .stat-row{flex-direction:column;gap:2px}.xx-admin .stat-row .stat-label{flex:none}}
.xx-admin .panel h3{margin:0 0 12px;font-size:1.02rem;font-weight:700;color:#1e293b}
.xx-admin .row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px}
.xx-admin .quote{color:var(--muted);background:#0f172a0d;border-left:3px solid var(--accent-2);padding:8px 10px;border-radius:0 8px 8px 0;font-size:12px;line-height:1.6}
.xx-admin .chip{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:var(--accent-soft);color:var(--accent-2)}
.xx-admin .chip.ok{background:#0596691f;color:var(--ok)}
.xx-admin .chip.warn{background:#b453091f;color:var(--warn)}
.xx-admin .chip.fail{background:#dc26261f;color:var(--fail)}
.xx-admin input,.xx-admin select,.xx-admin textarea{border:1px solid rgba(255,255,255,.45);background:#fff3;border-radius:10px;padding:8px 10px;font:inherit;font-size:13px;color:var(--text);outline:none}
.xx-admin input:focus,.xx-admin select:focus,.xx-admin textarea:focus{box-shadow:0 0 0 2px #14b8a647}
.xx-admin .toast{position:absolute;top:14px;left:50%;transform:translateX(-50%);z-index:60;padding:10px 18px;border-radius:12px;font-size:13px;font-weight:600;color:#fff;box-shadow:0 10px 30px #0f172a33;max-width:90vw}
.xx-admin .toast.ok{background:#059669}.xx-admin .toast.fail{background:#dc2626}
.xx-admin.login-wrap{display:block;min-height:100vh;width:100%;overflow:auto}
.xx-admin .login{display:flex;align-items:center;justify-content:center;min-height:100vh;width:100%;padding:20px}
.xx-admin .login .card{background:#ffffff8c;border:1px solid rgba(255,255,255,.5);border-radius:18px;padding:28px;width:min(400px,92vw);backdrop-filter:blur(18px)}
.xx-admin .login input{width:100%;margin:12px 0;font-size:16px;min-height:44px}
.xx-admin .mobile-tabbar{display:none}
.xx-admin .switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer;min-height:44px}
.xx-admin .switch input{width:38px;height:22px;accent-color:var(--accent);min-height:0}
.xx-admin .progress{height:10px;border-radius:999px;background:#0f172a12;overflow:hidden;border:1px solid rgba(255,255,255,.35);margin:10px 0}
.xx-admin .progress>i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--accent),#2dd4bf);transition:width .3s}
.xx-admin .progress.fail>i{background:linear-gradient(90deg,#b91c1c,#dc2626)}
.xx-admin .progress.done>i{background:linear-gradient(90deg,#047857,#10b981)}
.xx-admin .sign-ok{color:var(--ok);font-weight:700}
.xx-admin .sign-warn{color:var(--warn);font-weight:700}
.xx-admin .helpbox{background:linear-gradient(135deg,#0f766e14,#0d948814);border:1px solid #0f766e33;border-radius:12px;padding:12px 14px;font-size:12px;line-height:1.8;color:var(--heading)}
.xx-admin .helpbox .pathline{display:block;padding:5px 10px;margin:5px 0;background:#0f172a0d;border-radius:8px;font-family:var(--mono);font-size:12px;color:var(--accent);word-break:break-all;min-height:28px}
@media(max-width:1280px){.xx-admin .stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:1180px){.xx-admin .main{padding:16px}}
@media(max-width:820px){
  /* 插件页宿主 PluginHostPage 容器 h-full+overflow:hidden 自己不滚，
     插件必须内部滚动——root 锁 100%+overflow:hidden，main 自己 overflow-y:auto。
     旧写法 height:auto+min-height:100vh+overflow:visible 依赖宿主滚动 → 手机端滚不动（仿 wenda v1.5.8 修复）。 */
  .xx-admin{flex-direction:column;width:100%;max-width:100%;height:100%;min-height:0;max-height:none;overflow:hidden}
  .xx-admin .sidebar{display:none}
  .xx-admin .main{flex:1 1 auto;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:14px 12px calc(var(--mobile-nav-h) + var(--safe-bottom) + 1.75rem)}
  .xx-admin .page-title{font-size:1.2rem}
  .xx-admin .mobile-tabbar{position:fixed;left:1rem;right:1rem;bottom:calc(.75rem + var(--safe-bottom));z-index:40;display:flex;border-radius:1.25rem;padding:.45rem;gap:.25rem;justify-content:space-around;background:#ffffff47;backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,.42)}
  .xx-admin .mobile-tab{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;border:0;background:transparent;border-radius:.9rem;padding:.6rem .25rem;min-height:44px;font:inherit;font-size:10px;font-weight:600;color:#64748b;cursor:pointer}
  .xx-admin .mobile-tab.active{color:#0f766e;background:#14b8a633}
  .xx-admin input,.xx-admin select,.xx-admin textarea{font-size:16px;min-height:44px}
  .xx-admin .toast{font-size:14px;max-width:92vw}
  .xx-admin .row>.btn{flex:1 1 auto}
}
@media(max-width:600px){
  .xx-admin .stats{grid-template-columns:minmax(0,1fr)}
  .xx-admin .stat-card .value{font-size:1.35rem}
  .xx-admin .panel{padding:14px}
  .xx-admin .mobile-tabbar{left:.5rem;right:.5rem}
  .xx-admin .mobile-tab{font-size:9px}
}
@media(max-height:520px) and (max-width:820px){
  .xx-admin .mobile-tabbar{padding:.25rem;bottom:.35rem}
  .xx-admin .mobile-tab{padding:.35rem .2rem;min-height:38px}
}
@media(min-width:1600px){.xx-admin .main{padding:26px 32px}.xx-admin .stats{gap:18px}}
`;

const 页签 = [
  { key: 'overview', label: '总览' },
  { key: 'config', label: '设置' },
  { key: 'update', label: '更新' },
  { key: 'account', label: '账号' },
];

export default function XiuxianConsole(props) {
  const base = String(props.apiBase || '').replace(/\/$/, '') + '/xiuxian';
  const [令牌, set令牌] = useState(() => { try { return localStorage.getItem(令牌键) || ''; } catch { return ''; } });
  const [已登录, set已登录] = useState(false);
  const [初始密码, set初始密码] = useState(true);
  const [密码, set密码] = useState('');
  const [当前页, set当前页] = useState('overview');
  const [数据, set数据] = useState(null);
  const [选中群, set选中群] = useState('');   // 统计下拉选中的群，''=仅全局
  const [toast, setToast] = useState(null);

  const 提示 = useCallback((msg, ok = true) => {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const api = useCallback(async (路径, 方法 = 'GET', body = null) => {
    const 头 = { 'Content-Type': 'application/json' };
    if (令牌) 头['X-Xiuxian-Token'] = 令牌;
    const res = await fetch(base + 路径, {
      method: 方法, headers: 头,
      body: body === null ? undefined : JSON.stringify(body),
    });
    let json = {};
    try { json = await res.json(); } catch {}
    if (res.status === 401) { set已登录(false); try { localStorage.removeItem(令牌键); } catch {} }
    return { ok: res.ok && json.code === 0, data: json.data, error: json.message || `HTTP ${res.status}` };
  }, [base, 令牌, fetch]);

  const 刷新 = useCallback(async () => {
    const r = await api('/overview');
    if (r.ok) set数据(r.data);
    else 提示(r.error, false);
  }, [api, 提示]);

  useEffect(() => {
    (async () => {
      const r = await api('/auth/status');
      if (r.ok) { set已登录(!!r.data.已登录); set初始密码(!!r.data.初始密码); }
      if (r.ok && r.data.已登录) 刷新();
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const 登录 = async () => {
    const r = await api('/auth/login', 'POST', { password: 密码 });
    if (r.ok) {
      set令牌(r.data.token);
      try { localStorage.setItem(令牌键, r.data.token); } catch {}
      set已登录(true); set密码(''); 刷新();
      提示('登录成功');
    } else 提示(r.error, false);
  };

  if (!已登录) {
    return h('div', { className: 'xx-admin login-wrap' }, h('style', null, CSS),
      h('div', { className: 'login' },
        h('div', { className: 'card' },
          h('h2', { className: 'page-title' }, '修仙答题助手'),
          h('p', { className: 'page-sub' }, '管理控制台登录' + (初始密码 ? ' · 初始密码 12345678' : '')),
          h('input', { type: 'password', value: 密码, placeholder: '请输入密码',
            onChange: (e) => set密码(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') 登录(); } }),
          h('button', { className: 'btn btn-solid', onClick: 登录, disabled: !密码 }, '登录')
        )
      )
    );
  }

  const 侧栏 = h('aside', { className: 'sidebar' },
    h('div', { className: 'brand' }, '修仙答题', h('small', null, 'quiz assistant')),
    ...页签.map((t) => h('button', {
      key: t.key, className: 'nav-item' + (当前页 === t.key ? ' active' : ''),
      onClick: () => set当前页(t.key),
    }, t.label))
  );

  const 底部导航 = h('nav', { className: 'mobile-tabbar' },
    ...页签.map((t) => h('button', {
      key: t.key, className: 'mobile-tab' + (当前页 === t.key ? ' active' : ''),
      onClick: () => set当前页(t.key),
    }, t.label))
  );

  let 内容 = null;
  if (当前页 === 'overview') {
    const snap = 数据?.统计快照 || {};
    const 群列表 = snap.群列表 || [];
    const 群快照 = 选中群 ? (数据?.群快照?.[选中群] || {}) : null;
    const 显示 = 群快照 || snap;
    const c = (x) => x || {};
    内容 = h('div', null,
      h('h1', { className: 'page-title' }, '总览'),
      h('p', { className: 'page-sub' }, '题库与答题统计（历史全局 / 历史本群 / 当日全局 / 当日本群）'),
      h('div', { className: 'stats' },
        ...[
          ['题库题数', 数据?.题库数 || 0],
          ['历史全局·命中', c(snap.历史全局).命中 || 0],
          ['当日全局·命中', c(snap.当日全局).命中 || 0],
          ['当日本群·命中', c(群快照?.当日本群).命中 || 0],
        ].map(([label, v]) => h('div', { className: 'stat-card', key: label },
          h('span', { className: 'label' }, label), h('span', { className: 'value' }, String(v))))
      ),
      h('div', { className: 'panel' },
        h('h3', null, '答题统计'),
        h('div', { className: 'row' },
          h('label', { className: 'inline-label' }, '查看群：'),
          h('select', { value: 选中群, onChange: (e) => set选中群(e.target.value) },
            h('option', { value: '' }, '全局（不含本群维度）'),
            ...群列表.map((gid) => h('option', { key: gid, value: gid }, gid.slice(0, 12) + '…')))
        ),
        h('div', { className: 'stat-table' },
          ...[
            ['历史全局', snap.历史全局], ['当日全局', snap.当日全局],
            ['历史本群', 群快照?.历史本群], ['当日本群', 群快照?.当日本群],
          ].map(([label, x]) => h('div', { className: 'stat-row', key: label },
            h('span', { className: 'stat-label' }, label),
            h('span', { className: 'stat-val' }, x
              ? `收到 ${c(x).收到 || 0} · 命中 ${c(x).命中 || 0} · 未命中 ${c(x).未命中 || 0} · 发送 ${c(x).发送 || 0} · 失败 ${c(x).失败 || 0}`
              : '—（未选择群）')))
        ),
        h('div', { className: 'quote', style: { marginTop: 8 } },
          `统计日期 ${snap.日期 || '—'}　·　记录群数 ${群列表.length}`)
      ),
      h('div', { className: 'panel' },
        h('h3', null, '题库放置位置（重要）'),
        h('div', { className: 'helpbox' },
          h('div', null, '题库文件不随插件发布，需手动放置。放到以下任一位置均可（插件会自动扫描两处）：'),
          h('div', { className: 'pathline' }, '① 插件目录：plugins/GF-plugin-xiuxian/data/'),
          h('div', { className: 'pathline' }, '② 账号数据目录：data/<你的账号>/  （即 ctx.dataPath 根目录）'),
          h('div', null, '文件名必须以 xiuxian_title 开头，如 xiuxian_title.json、xiuxian_title_2.dat；可放多个，扩展名 .json / .dat 都按 JSON 解析。'),
          h('div', null, '放好后点右下角「重载题库」。')
        ),
        h('h3', { style: { marginTop: 14 } }, '题库状态'),
        (数据?.题库数 || 0) > 0
          ? h('div', { className: 'quote', style: { color: 'var(--ok)' } }, `✓ 已检测到题库：${数据.题库数} 题`)
          : h('div', { className: 'quote', style: { color: 'var(--warn)' } }, '⚠ 未检测到题库，请按上方说明放置后重载。'),
        (数据?.题库文件?.length ? 数据.题库文件 : ['（没有题库文件）']).map((f, i) => h('div', { className: 'quote', key: i }, f)),
        (数据?.已复制题库 ? h('div', { className: 'quote', style: { color: 'var(--ok)' } }, `✓ 已自动同步 ${数据.已复制题库} 个题库到插件 data 目录`) : null),
        (数据?.题库错误?.length ? h('div', { className: 'quote' }, '⚠ ' + 数据.题库错误.join('；')) : null),
        h('div', { className: 'row' },
          h('button', { className: 'btn btn-ghost', onClick: 刷新 }, '刷新'),
          h('button', { className: 'btn btn-solid', onClick: async () => {
            const r = await api('/reload-bank', 'POST');
            提示(r.ok ? `已重载 ${r.data.题目数} 题${r.data.已复制 ? ` · 已自动同步 ${r.data.已复制} 个题库到插件目录` : ''}` : r.error, r.ok); 刷新();
          } }, '重载题库')
        )
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '匹配明细（当日全局）'),
        h('div', { className: 'quote' },
          `精确 ${c(snap.当日全局?.匹配方式).精确 || 0} · 包含 ${c(snap.当日全局?.匹配方式).包含 || 0} · 相似 ${c(snap.当日全局?.匹配方式).相似 || 0} · 全文 ${c(snap.当日全局?.匹配方式).全文 || 0}`),
        h('div', { className: 'quote' }, `发送 ${c(snap.当日全局).发送 || 0} · 失败 ${c(snap.当日全局).失败 || 0}`)
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '采集题库（xiuxian_date.json）'),
        h('div', { className: 'quote' },
          `题目 ${数据?.采集题库?.题目数 || 0} 题 · 含选项 ${数据?.采集题库?.有选项数 || 0} 题 · 回复方式 ${数据?.配置?.回复方式 || 4}`),
        h('div', { className: 'quote' }, '由「开始采集题目」自动写入；本群开启新题库后，答题优先查这里再查旧题库。')
      )
    );
  } else if (当前页 === 'config') {
    const cfg = 数据?.配置 || {};
    内容 = h('div', null,
      h('h1', { className: 'page-title' }, '设置'),
      h('p', { className: 'page-sub' }, '答题开关与来源识别'),
      h('div', { className: 'panel' },
        h('h3', null, '自动答题'),
        h('label', { className: 'switch' },
          h('input', { type: 'checkbox', checked: cfg.启用 !== false,
            onChange: async (e) => {
              const r = await api('/config', 'POST', { 启用: e.target.checked });
              提示(r.ok ? '已保存' : r.error, r.ok); 刷新();
            } }), '启用自动答题'),
        h('div', { className: 'quote' }, '关闭后插件只响应指令，不自动作答。')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '出题机器人白名单'),
        h('div', { className: 'quote' },
          (cfg.出题机器人白名单?.length ? cfg.出题机器人白名单.join(', ') : '（空 · 靠关键词兜底识别）')),
        h('div', { className: 'quote' }, '聊天里发「答题设置出题方#openid」可添加。')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '识别关键词'),
        h('div', { className: 'quote' }, (cfg.关键词 || []).join(' / ') || '请听题 / 游戏开始啦')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '最高权限者（主人）'),
        h('div', { className: 'row' },
          h('input', { id: 'ownerOpenid', defaultValue: cfg.主人openid || '', placeholder: '主人 openid', style: { flex: 1 } }),
          h('button', { className: 'btn btn-solid', onClick: async () => {
            const v = (document.getElementById('ownerOpenid')?.value || '').trim();
            const r = await api('/config', 'POST', { 主人openid: v });
            提示(r.ok ? '最高权限者已保存' : r.error, r.ok); 刷新();
          } }, '保存')
        ),
        h('div', { className: 'quote' }, '只有此 openid 能在群里发「答题开启/关闭」「开始采集题目」等主人指令。留空则恢复默认值。')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '出题机器人（采集目标）'),
        h('div', { className: 'row' },
          h('input', { id: 'botOpenid', defaultValue: cfg.出题机器人openid || '', placeholder: '出题机器人 openid', style: { flex: 1 } }),
          h('button', { className: 'btn btn-solid', onClick: async () => {
            const v = (document.getElementById('botOpenid')?.value || '').trim();
            const r = await api('/config', 'POST', { 出题机器人openid: v });
            提示(r.ok ? '出题机器人已保存' : r.error, r.ok); 刷新();
          } }, '保存')
        ),
        h('div', { className: 'quote' }, '采集时主动 @ 此机器人发「开始答题」申请题目。默认 FBFFE6DF6BB68AF85B4B184ED1452271，留空恢复默认。')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '答题目标（出题机器人 @ 的人）'),
        h('div', { className: 'row' },
          h('input', { id: 'targetOpenid', defaultValue: cfg.答题目标openid || '', placeholder: '答题目标 openid', style: { flex: 1 } }),
          h('button', { className: 'btn btn-solid', onClick: async () => {
            const v = (document.getElementById('targetOpenid')?.value || '').trim();
            const r = await api('/config', 'POST', { 答题目标openid: v });
            提示(r.ok ? '答题目标已保存' : r.error, r.ok); 刷新();
          } }, '保存')
        ),
        h('div', { className: 'quote' }, '采集时只采集「出题机器人 @ 此人」的题目，出给别人的一律忽略。默认 6A511E72CB258111C323EBD3EE3A081B，留空恢复默认。')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '采集节奏（间隔）'),
        h('div', { className: 'row' },
          h('input', { id: 'applyGap', type: 'number', min: 0, defaultValue: cfg.采集申请间隔 ?? 8000, placeholder: '申请间隔毫秒', style: { flex: 1 } }),
          h('input', { id: 'answerGap', type: 'number', min: 0, defaultValue: cfg.采集答题间隔 ?? 3000, placeholder: '答题间隔毫秒', style: { flex: 1 } }),
          h('button', { className: 'btn btn-solid', onClick: async () => {
            const a = Number(document.getElementById('applyGap')?.value) || 0;
            const b = Number(document.getElementById('answerGap')?.value) || 0;
            const r = await api('/config', 'POST', { 采集申请间隔: a, 采集答题间隔: b });
            提示(r.ok ? '采集间隔已保存' : r.error, r.ok); 刷新();
          } }, '保存')
        ),
        h('div', { className: 'quote' }, '每轮【开始答题】申请间隔默认 8000 毫秒（8 秒），每题作答间隔默认 3000 毫秒（3 秒）。太快出题机器人识别不过来会误判超时。')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '回复方式'),
        h('div', { className: 'row' },
          h('select', { value: String(cfg.回复方式 || 4), onChange: async (e) => {
            const r = await api('/config', 'POST', { 回复方式: Number(e.target.value) });
            提示(r.ok ? '回复方式已保存' : r.error, r.ok); 刷新();
          } },
            h('option', { value: '1' }, '1 · 问题+答案'),
            h('option', { value: '2' }, '2 · 问题+答案+选项'),
            h('option', { value: '3' }, '3 · 答案+选项'),
            h('option', { value: '4' }, '4 · 答案（默认）')),
        ),
        h('div', { className: 'quote' }, '正常答题时的回复格式（方式4只发答案）；匹配不到答案时自动降级为只发选项。也可用聊天指令「答题回复方式#N」设置。')
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, '调试日志'),
        h('label', { className: 'switch' },
          h('input', { type: 'checkbox', checked: cfg.调试日志 === true,
            onChange: async (e) => {
              const r = await api('/config', 'POST', { 调试日志: e.target.checked });
              提示(r.ok ? (e.target.checked ? '调试日志已开启，控制台会输出每题详情' : '调试日志已关闭') : r.error, r.ok); 刷新();
            } }), '输出高频答题日志'),
        h('div', { className: 'quote' }, '默认关闭：命中/未命中/重复跳过等高频日志不输出，避免框架控制台刷屏。排查问题时临时开启。')
      )
    );
  } else if (当前页 === 'update') {
    内容 = h(UpdatePanel, { api, 提示, 版本: 数据?.当前版本 });
  } else {
    内容 = h('div', null,
      h('h1', { className: 'page-title' }, '账号'),
      h('p', { className: 'page-sub' }, '控制台登录与安全'),
      h('div', { className: 'panel' },
        h('h3', null, '修改密码'),
        h('div', { className: 'row' },
          h('input', { id: 'oldPwd', type: 'password', placeholder: '原密码' }),
          h('input', { id: 'newPwd', type: 'password', placeholder: '新密码（≥6位）' }),
          h('button', { className: 'btn btn-solid', onClick: async () => {
            const oldPassword = document.getElementById('oldPwd')?.value || '';
            const newPassword = document.getElementById('newPwd')?.value || '';
            const r = await api('/auth/password', 'POST', { oldPassword, newPassword });
            提示(r.ok ? '密码已修改' : r.error, r.ok);
          } }, '保存')
        )
      ),
      h('div', { className: 'panel', style: { marginTop: 14 } },
        h('h3', null, 'GitHub Token'),
        h('div', { className: 'quote' }, '填写 token 可解除未认证 API 的 60 次/小时限流。'),
        h('div', { className: 'row' },
          h('input', { id: 'ghToken', type: 'password', placeholder: 'ghp_...' }),
          h('button', { className: 'btn btn-ghost', onClick: async () => {
            const token = document.getElementById('ghToken')?.value || '';
            const r = await api('/settings/token', 'POST', { token });
            提示(r.ok ? 'Token 已保存' : r.error, r.ok);
          } }, '保存')
        )
      ),
      h('div', { className: 'row' },
        h('button', { className: 'btn btn-ghost', onClick: async () => {
          await api('/auth/logout', 'POST');
          try { localStorage.removeItem(令牌键); } catch {}
          set令牌(''); set已登录(false);
        } }, '退出登录')
      )
    );
  }

  return h('div', { className: 'xx-admin' }, h('style', null, CSS),
    侧栏,
    h('main', { className: 'main' }, 内容),
    底部导航,
    toast && h('div', { className: 'toast ' + (toast.ok ? 'ok' : 'fail') }, toast.msg)
  );
}

function UpdatePanel({ api, 提示, 版本 }) {
  const [info, setInfo] = useState(null);
  const [check, setCheck] = useState(null);
  const [源, set源] = useState('');
  const [busy, setBusy] = useState(false);
  const [sign, setSign] = useState(null);
  const [progress, setProgress] = useState(null);
  const [跟踪更新, set跟踪更新] = useState(false);

  const 载入 = useCallback(async () => {
    const r = await api('/update/status');
    if (r.ok) { setInfo(r.data); set源(r.data.当前源 || ''); }
    else 提示(r.error, false);
  }, [api, 提示]);
  useEffect(() => { 载入(); }, [载入]);

  // 实时进度轮询（仿 wenda 400ms）：
  // 关键坑——安装后后端可能还没把状态置为「进行中」，若首轮拉到旧的 false 就停止，
  // 进度条会永远卡住。改用「跟踪更新」显式启动，强制连续轮询直到看到完成/失败或超时。
  useEffect(() => {
    if (!跟踪更新) return;
    let 活着 = true;
    let timer = null;
    let 次数 = 0;
    const 拉 = async () => {
      const r = await api('/update/progress');
      if (!活着) return;
      if (r.ok) setProgress(r.data);
      次数 += 1;
      const 已结束 = r.ok && !r.data?.进行中 && /完成|失败/.test(r.data?.阶段 || '');
      if (!已结束 && 次数 < 150) timer = setTimeout(拉, 400); // 最多 ~60 秒
      else set跟踪更新(false);
    };
    拉();
    return () => { 活着 = false; if (timer) clearTimeout(timer); };
  }, [跟踪更新, api]);

  const 安装 = async (acceptRisk) => {
    setBusy(true);
    const r = await api('/update/install', 'POST', { version: check?.版本, acceptRisk });
    setBusy(false);
    if (r.ok && r.需要风险确认) 提示('签名未通过，请确认风险后再更新', false);
    else 提示(r.ok ? '更新已开始，正在跟踪进度…' : r.error, r.ok);
    if (r.ok && !r.需要风险确认) set跟踪更新(true); // 启动强制轮询，避免首轮状态未就绪就停
  };

  // 进行中显示实时进度；完成/失败后 8 秒内保留完成态（仿 wenda，让用户看到结果）；
  // 更早的历史 status 一律不显示，避免打开页面就看到旧的满格进度条。
  const 进行中 = !!progress?.进行中;
  const 刚结束 = !进行中 && /完成|失败/.test(progress?.阶段 || '') && (Date.now() - Number(progress?.更新时间 || 0)) < 8000;
  const 显示进度 = 进行中 || 刚结束;
  const 百分比 = 显示进度 ? Math.max(0, Math.min(100, Number(progress?.百分比 || 0))) : 0;
  const 进度状态 = 显示进度 ? (progress?.阶段 || '') : '';
  const 进度说明 = 进行中 ? (progress?.说明 || `${进度状态} · ${百分比}%`)
    : 刚结束 ? (progress?.错误 || `${progress?.阶段} · ${progress?.说明 || ''}`)
      : '当前没有进行中的更新';

  const 当前版 = 版本 || info?.当前版本 || '1.2.9';
  const 有新版 = !!(check?.版本 && check.版本 !== 当前版);

  return h('div', null,
    h('h1', { className: 'page-title' }, '在线更新'),
    h('p', { className: 'page-sub' }, '检查 GitHub Release · 官方签名验证 · 备份回滚'),

    // 版本检查（仿 wenda：版本徽章 + 检查/安装按钮）
    h('div', { className: 'panel' },
      h('h3', null, '版本检查'),
      h('div', { className: 'row' },
        h('span', { className: 'chip' }, `当前 v${当前版}`),
        h('span', { className: 'chip group' }, `最新 ${check?.版本 ? 'v' + check.版本 : '—'}`),
        h('span', { className: `chip ${有新版 ? 'warn' : 'ok'}` }, check ? (有新版 ? '发现新版本' : '已是最新') : '未检查')
      ),
      h('div', { className: 'row' },
        h('button', { className: 'btn btn-solid', disabled: busy, onClick: async () => {
          setBusy(true);
          const r = await api('/update/check', 'POST');
          setBusy(false);
          if (r.ok) { setCheck(r.data); setSign(r.data?.签名 || null); 提示(r.data.版本 ? `最新 v${r.data.版本}` : '检查完成'); }
          else 提示(r.error, false);
        } }, busy ? '检查中…' : '检查更新'),
        h('button', { className: 'btn btn-secondary', disabled: busy || !有新版, onClick: () => 安装(false) }, '安装更新'),
        check?.版本 && h('button', { className: 'btn btn-ghost', disabled: busy, onClick: async () => {
          setBusy(true);
          const r = await api('/update/verify', 'POST', { version: check.版本 });
          setBusy(false);
          if (r.ok) { setSign(r.data); 提示(r.data?.官方已验证 ? '官方签名已验证' : '签名未通过', !!r.data?.官方已验证); }
          else 提示(r.error, false);
        } }, '验证签名')
      ),
      check?.版本 && h('div', { className: 'quote', style: { marginTop: 12 } },
        `发布时间：${String(check.发布时间 || '—').slice(0, 10)}　包大小：${check.资产大小 ? Math.round(check.资产大小 / 1024) + ' KB' : '—'}`)
    ),

    // 官方签名（仿 wenda 独立卡片 + chip）
    h('div', { className: 'panel', style: { marginTop: 14 } },
      h('h3', null, '官方签名'),
      sign
        ? h('div', { className: 'row' },
          h('span', { className: `chip ${sign.官方已验证 ? 'ok' : 'warn'}` }, sign.官方已验证 ? 'GitHub 已验证官方签名' : '官方签名未通过'),
          h('span', { className: 'quote' }, sign.官方已验证 ? `提交 ${String(sign.sha || '').slice(0, 7)}` : (sign.原因 || '')))
        : h('div', { className: 'quote' }, '点「检查更新」或「验证签名」后显示签名信息。')
    ),

    // 实时进度（仅进行中显示）
    显示进度 && h('div', { className: 'panel', style: { marginTop: 14 } },
      h('h3', null, '更新进度'),
      h('div', { className: 'progress' + (进度状态 === '失败' ? ' fail' : 进度状态 === '完成' ? ' done' : '') },
        h('i', { style: { width: 百分比 + '%' } })),
      h('div', { className: 'quote' }, 进度说明)
    ),

    h('div', { className: 'panel', style: { marginTop: 14 } },
      h('h3', null, '下载源'),
      h('div', { className: 'row' },
        h('select', { value: 源, onChange: (e) => set源(e.target.value) },
          ...(info?.下载源表 || []).map((x) => h('option', { key: x.键, value: x.键 }, x.名))),
        h('button', { className: 'btn btn-ghost', onClick: async () => {
          const r = await api('/update/source', 'POST', { source: 源 });
          提示(r.ok ? '下载源已切换' : r.error, r.ok); 载入();
        } }, '保存')
      ),
      h('div', { className: 'quote', style: { marginTop: 10 } }, `发布页：github.com/${info?.仓库 || '3671656786/GF-plugin-xiuxian'}/releases`)
    ),

    有新版 && h('div', { className: 'panel', style: { marginTop: 14 } },
      h('h3', null, `安装 v${check.版本}`),
      h('div', { className: 'quote' }, '更新会替换插件文件并自动重载，题库与数据不会丢失。'),
      h('div', { className: 'row' },
        h('button', { className: 'btn btn-solid', disabled: busy, onClick: () => 安装(false) }, busy ? '更新中…' : '确认更新'),
        h('button', { className: 'btn btn-danger', disabled: busy, onClick: () => 安装(true) }, '承担风险更新')
      )
    )
  );
}
