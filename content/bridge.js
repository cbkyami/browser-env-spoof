/*!
 * 隔离世界桥接脚本 (document_start)
 *
 * 职责：算出本 frame 实际生效的伪装配置（时区 / 语言 / 字体），
 *      通过 postMessage 下发给主世界的补丁脚本（主世界无法访问 chrome.* API）。
 *
 * 性能：优先直接读取 chrome.storage.local 并在本地解析规则，
 *       避免等待 Service Worker 冷启动；随后再用 SW 的权威结果校正
 *       （SW 能拿到标签页真实顶层地址，子 frame 的按站点规则更准确）。
 */
(() => {
  'use strict';

  if (window.__tzovBridgeInstalled__) return;
  window.__tzovBridgeInstalled__ = true;

  const STORAGE_KEY = 'settings';
  const hasRules = typeof TZRules !== 'undefined';

  /** 当前应下发的配置（null = 不生效） */
  let currentConfig = null;
  let currentKey = null;
  let announced = false;

  function post(cmd, config) {
    window.postMessage({ __tzOverride: 1, cmd, config }, '*');
  }

  /** 把解析结果压成主世界需要的最小结构 */
  function toWireConfig(cfg) {
    if (!cfg || !cfg.active) return null;
    const out = {};
    if (cfg.timezone) out.timezone = cfg.timezone;
    if (cfg.language && cfg.language.languages && cfg.language.languages.length) {
      out.languages = cfg.language.languages.slice();
    }
    if (cfg.fonts && cfg.fonts.families && cfg.fonts.families.length) {
      out.fontFamilies = cfg.fonts.families.slice();
    }
    if (cfg.webrtc) out.webrtc = cfg.webrtc;
    if (!out.timezone && !out.languages && !out.fontFamilies && !out.webrtc) return null;
    return out;
  }

  function announce(cfg) {
    const wire = toWireConfig(cfg);
    const key = wire ? JSON.stringify(wire) : null;
    if (announced && key === currentKey) return;
    currentConfig = wire;
    currentKey = key;
    announced = true;
    post(wire ? 'config' : 'clear', wire || undefined);
  }

  /** 主世界补丁晚于配置就位时，重发当前状态（不重复读存储） */
  function repost() {
    if (currentConfig) post('config', currentConfig);
    else post('clear');
  }

  /** 子 frame 里拿顶层页面地址的近似值（仅 origin） */
  function topUrlGuess() {
    try {
      const list = location.ancestorOrigins;
      if (list && list.length) return list[list.length - 1] + '/';
    } catch (e) {
      /* ignore */
    }
    return location.href;
  }

  function applyFromSettings(settings) {
    if (!hasRules) return;
    announce(TZRules.resolveConfig(settings, location.href, topUrlGuess()));
  }

  /** 快路径：直接读本地存储 */
  function fastPath() {
    if (!hasRules) return;
    try {
      chrome.storage.local.get(STORAGE_KEY, (data) => {
        if (chrome.runtime.lastError) return;
        applyFromSettings(TZRules.normalizeSettings(data ? data[STORAGE_KEY] : null));
      });
    } catch (e) {
      /* 扩展上下文失效 */
    }
  }

  /** 权威路径：由 SW 用标签页真实顶层地址解析 */
  function authoritativePath() {
    try {
      chrome.runtime.sendMessage({ type: 'tz:get-config' }, (res) => {
        if (chrome.runtime.lastError || !res) return;
        announce(res);
      });
    } catch (e) {
      /* ignore */
    }
  }

  function refresh() {
    announced = false;
    fastPath();
    authoritativePath();
  }

  // 主世界补丁就位后握手
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const data = ev.data;
    if (!data || data.__tzOverride !== 1) return;
    if (data.cmd === 'hello') repost();
  }, false);

  // 设置变更后实时生效，无需刷新页面
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      applyFromSettings(TZRules.normalizeSettings(changes.settings.newValue));
    });
  } catch (e) {
    /* ignore */
  }

  // SPA 站内跳转时按网站规则可能变化（只有顶层 frame 的地址会影响规则）
  if (window.top === window) {
    let lastUrl = location.href;
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        refresh();
      }
    }, 800);
  }

  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) refresh();
  }, false);

  fastPath();
  authoritativePath();
})();
