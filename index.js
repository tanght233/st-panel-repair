/*
 * 神谕面板修复 / st-panel-repair
 * ------------------------------------------------------------------
 * 症状：编辑聊天消息文本后，原本应渲染成 iframe 的「前端代码块」
 *       （小猫之神·神谕面板、小猫之神-折叠栏等）退回成裸露的代码块。
 *
 * 机制：预设正则（regex_scripts[02] 思维链折叠 / [06] 前端综合面板）
 *       会把 <think_nya> 与 <options>/<summary>/<comment> 整段替换成
 *       「整份 HTML 文档 + 代码围栏」，交给酒馆助手（JS-Slash-Runner）
 *       升级成 <div class="TH-render"><iframe>。
 *
 *       ST 的 messageEditDone 会先 .mes_text.empty() 再重新 append，
 *       旧 iframe 连同 TH 的包裹一起被销毁；重建之后 TH 的接管有时跟不
 *       上，面板于是退化成代码块。
 *
 * 策略（两级，先礼后兵）：
 *   1) 先请酒馆助手自己重渲染：emit('TH_REQUEST_RENDER_MESSAGE', mesid)
 *      —— TH 官方为「楼层 DOM 被替换但没发渲染事件」准备的入口
 *         （见 JS-Slash-Runner src/panel/render/message_recovery.ts）。
 *   2) 若仍未被接管，则自行把 <pre> 换成 <div class="TH-render"><iframe srcdoc>。
 *      两套面板都是自包含 HTML 文档、内部 JS 纯 DOM 操作，且会主动
 *      parent.postMessage({type:'resizeIframe', height}) 报高度。
 */

const PREFIX = '[神谕面板修复]';
const uiLines = [];

const log = (...a) => {
  console.log(PREFIX, ...a);
  try {
    const line = a
      .map((x) => (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()))
      .join(' ');
    uiLines.push(line);
    while (uiLines.length > 6) uiLines.shift();
    const el = document.getElementById('so-repair-log');
    if (el) el.textContent = uiLines.join('\n');
  } catch { /* ignore */ }
};

let repairCount = 0;

function setStatus(text) {
  const el = document.getElementById('so-repair-status');
  if (el) el.textContent = text;
}

/** TH 的 isFrontend 判定（照抄 util/is_frontend.ts） */
const FE_MARKS = ['html>', '<head>', '<body'];
const isFrontend = (text) => FE_MARKS.some((m) => String(text || '').includes(m));

/** 首屏/切聊天时最多清扫多少楼（从最新往前） */
const MAX_SWEEP = 8;

let eventSource = null;
let eventTypes = null;

/* ------------------------------------------------------------------ *
 * 取 ST 上下文：优先动态 import，失败则退回 SillyTavern.getContext()
 * ------------------------------------------------------------------ */
async function resolveContext() {
  try {
    const mod = await import('../../../../script.js');
    if (mod?.eventSource) {
      eventSource = mod.eventSource;
      eventTypes = mod.event_types || mod.eventTypes;
      log('上下文：script.js 动态导入');
      return true;
    }
  } catch (e) {
    log('script.js 导入失败，改用 getContext()', e);
  }
  try {
    const ctx = window.SillyTavern?.getContext?.();
    if (ctx?.eventSource) {
      eventSource = ctx.eventSource;
      eventTypes = ctx.eventTypes || ctx.event_types;
      log('上下文：SillyTavern.getContext()');
      return true;
    }
  } catch (e) {
    log('getContext() 失败', e);
  }
  return false;
}

/* ------------------------------------------------------------------ *
 * 高度握手：面板内部会 parent.postMessage({ type: 'resizeIframe', height })
 * ------------------------------------------------------------------ */
const frameByWindow = new WeakMap();

window.addEventListener('message', (ev) => {
  const d = ev.data;
  if (!d || typeof d !== 'object' || d.type !== 'resizeIframe') return;
  const iframe = frameByWindow.get(ev.source);
  if (!iframe || !iframe.isConnected) return;
  const h = Number(d.height);
  if (Number.isFinite(h) && h > 20) iframe.style.height = `${Math.ceil(h) + 6}px`;
});

/* ------------------------------------------------------------------ *
 * DOM 探针
 * ------------------------------------------------------------------ */
function findPending(mesid) {
  const textEl = document.querySelector(`#chat > .mes[mesid="${mesid}"] .mes_text`);
  if (!textEl) return null;

  const pres = Array.from(textEl.querySelectorAll('pre'));
  const pending = [];

  for (const pre of pres) {
    if (!isFrontend(pre.textContent)) continue;

    // 已被 TH（或本修复器）接管：父级是 div.TH-render 且里面有 iframe
    const parent = pre.parentElement;
    if (parent && parent.classList.contains('TH-render') && parent.querySelector('iframe')) continue;
    if (pre.closest('.so-repair-panel')) continue;

    pending.push(pre);
  }

  return { textEl, total: pres.length, pending };
}

/* ------------------------------------------------------------------ *
 * 手动挂载
 * ------------------------------------------------------------------ */
function mountOne(pre) {
  const codeEl = pre.querySelector('code');
  const code = codeEl ? codeEl.textContent : pre.textContent;
  if (!isFrontend(code)) return false;

  const wrap = document.createElement('div');
  wrap.className = 'TH-render so-repair-panel';

  const iframe = document.createElement('iframe');
  iframe.className = 'so-repair-frame';
  iframe.setAttribute('frameborder', '0');
  iframe.setAttribute('loading', 'lazy');
  iframe.setAttribute('scrolling', 'no');
  iframe.name = `so-repair-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  wrap.appendChild(iframe);
  pre.replaceWith(wrap);

  iframe.srcdoc = code;
  try {
    if (iframe.contentWindow) frameByWindow.set(iframe.contentWindow, iframe);
  } catch { /* ignore */ }

  const fit = () => {
    try {
      if (iframe.contentWindow) frameByWindow.set(iframe.contentWindow, iframe);
      const doc = iframe.contentDocument;
      if (!doc) return;
      const h = Math.max(
        doc.documentElement ? doc.documentElement.scrollHeight : 0,
        doc.body ? doc.body.scrollHeight : 0,
      );
      if (h > 20 && Math.abs(iframe.offsetHeight - h) > 8) iframe.style.height = `${h + 6}px`;
    } catch { /* 未就绪，忽略 */ }
  };

  iframe.addEventListener('load', () => {
    fit();
    setTimeout(fit, 180);
    setTimeout(fit, 700);
    setTimeout(fit, 1800);
  });

  repairCount += 1;
  return true;
}

/* ------------------------------------------------------------------ *
 * 两级修复
 * ------------------------------------------------------------------ */
const timers = new Map();
const thRequested = new Set();

function schedule(mesid, attempt) {
  const id = Number(mesid);
  if (!Number.isFinite(id) || id < 0) return;
  clearTimeout(timers.get(id));
  const delay = attempt === 0 ? 320 : 900;
  timers.set(id, setTimeout(() => run(id, attempt), delay));
}

function run(mesid, attempt) {
  const probe = findPending(mesid);
  if (!probe) return;

  if (!probe.pending.length) {
    if (thRequested.has(mesid)) log(`mesid=${mesid} 酒馆助手已自行重渲染，收工`);
    thRequested.delete(mesid);
    return;
  }

  log(`mesid=${mesid} attempt=${attempt} 未接管的前端代码块 ${probe.pending.length}/${probe.total}`);

  if (attempt === 0) {
    // 第一级：请 TH 自己来
    if (!eventSource) return;
    try {
      thRequested.add(mesid);
      eventSource.emit('TH_REQUEST_RENDER_MESSAGE', mesid);
      log(`mesid=${mesid} → 已发出 TH_REQUEST_RENDER_MESSAGE`);
    } catch (e) {
      log(`mesid=${mesid} 请求 TH 失败：`, e);
    }
    schedule(mesid, 1);
    return;
  }

  // 第二级：自己挂
  let n = 0;
  for (const pre of probe.pending) if (mountOne(pre)) n += 1;
  log(`mesid=${mesid} → 手动挂载 ${n} 个面板`);
  thRequested.delete(mesid);
}

/* ------------------------------------------------------------------ *
 * 全量清扫（刷新后 / 切聊天后的兜底）
 * ------------------------------------------------------------------ */
function sweep(reason) {
  const nodes = Array.from(document.querySelectorAll('#chat > .mes')).slice(-MAX_SWEEP);
  let n = 0;
  for (const el of nodes) {
    const id = Number(el.getAttribute('mesid'));
    if (!Number.isFinite(id)) continue;
    const probe = findPending(id);
    if (!probe || !probe.pending.length) continue;
    for (const pre of probe.pending) if (mountOne(pre)) n += 1;
  }
  if (n > 0) log(`清扫(${reason}) 挂载 ${n} 个面板，扫描 ${nodes.length} 楼`);
}

/* ------------------------------------------------------------------ *
 * 设置面板：让它出现在「扩展」列表里，并把运行状态摆在明面上
 * ------------------------------------------------------------------ */
function buildSettingsUI() {
  if (document.getElementById('so-repair-settings')) return true;

  const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
  if (!host) return false;

  const wrap = document.createElement('div');
  wrap.className = 'extension_container';
  wrap.id = 'so-repair-settings';
  wrap.innerHTML = `
    <div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>神谕面板修复</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content" style="display:none">
        <small>编辑消息后，把退化成代码块的神谕面板 / 折叠栏重新挂成 iframe。只改显示，不动聊天数据。</small>
        <div style="margin-top:10px"><b id="so-repair-status">初始化中…</b></div>
        <div class="menu_button" id="so-repair-sweep" style="margin-top:8px;width:fit-content">立即扫描最后 8 楼</div>
        <pre id="so-repair-log" style="margin-top:10px;font-size:12px;opacity:.85;white-space:pre-wrap;max-height:130px;overflow:auto"></pre>
      </div>
    </div>`;
  host.appendChild(wrap);

  const toggle = wrap.querySelector('.inline-drawer-toggle');
  const content = wrap.querySelector('.inline-drawer-content');
  const icon = wrap.querySelector('.inline-drawer-icon');
  toggle?.addEventListener('click', () => {
    const open = content.style.display !== 'none';
    content.style.display = open ? 'none' : 'block';
    if (icon) {
      icon.classList.toggle('down', !open);
      icon.classList.toggle('up', open);
    }
  });

  wrap.querySelector('#so-repair-sweep')?.addEventListener('click', () => {
    sweep('manual');
    setStatus(`手动扫描完成 · 累计修复 ${repairCount} 次`);
  });

  const logEl = document.getElementById('so-repair-log');
  if (logEl) logEl.textContent = uiLines.join('\n');
  return true;
}

function ensureSettingsUI(retries = 20) {
  if (buildSettingsUI()) return;
  if (retries <= 0) {
    log('设置面板挂载失败：找不到 extensions_settings2 容器');
    return;
  }
  setTimeout(() => ensureSettingsUI(retries - 1), 500);
}

/* ------------------------------------------------------------------ *
 * 启动
 * ------------------------------------------------------------------ */
const HOOKS = ['MESSAGE_UPDATED', 'MESSAGE_EDITED', 'MESSAGE_SWIPED'];

(async () => {
  const ok = await resolveContext();
  if (!ok) {
    log('未拿到 eventSource，修复器未启用');
    return;
  }

  let hooked = 0;
  for (const name of HOOKS) {
    const evt = eventTypes?.[name];
    if (!evt) {
      log(`事件缺失：${name}`);
      continue;
    }
    eventSource.on(evt, (id) => {
      log(`事件 ${name} mesid=${id}`);
      schedule(id, 0);
    });
    hooked += 1;
  }
  log(`已挂钩 ${hooked}/${HOOKS.length} 个事件`);

  // 刷新后兜底：给酒馆助手 4 秒先手，避免抢它已渲染的面板
  setTimeout(() => sweep('boot'), 4000);
  for (const e of ['chatChanged', 'chatLoaded']) {
    eventSource.on(e, () => setTimeout(() => sweep(e), 2000));
  }

  ensureSettingsUI();
  setStatus(`已挂钩 ${hooked}/${HOOKS.length} 个事件 · 累计修复 ${repairCount} 次`);
})();
