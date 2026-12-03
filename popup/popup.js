'use strict';

const STORAGE_KEY = 'settings';

const el = {
  master: document.getElementById('master'),
  targetTime: document.getElementById('targetTime'),
  targetDate: document.getElementById('targetDate'),
  localTime: document.getElementById('localTime'),
  tzBadge: document.getElementById('tzBadge'),
  clockCard: document.getElementById('clockCard'),
  globalTz: document.getElementById('globalTz'),
  siteName: document.getElementById('siteName'),
  siteBadge: document.getElementById('siteBadge'),
  siteTz: document.getElementById('siteTz'),
  siteExclude: document.getElementById('siteExclude'),
  excludeWrap: document.getElementById('excludeWrap'),
  siteHint: document.getElementById('siteHint'),
  langValue: document.getElementById('langValue'),
  langToggle: document.getElementById('langToggle'),
  fontValue: document.getElementById('fontValue'),
  fontToggle: document.getElementById('fontToggle'),
  openOptions: document.getElementById('openOptions')
};

let settings = null;
let tabUrl = '';
let host = '';
let supported = false;
let timer = null;

/* ---------------------------- 数据 ---------------------------- */

async function loadSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  settings = TZRules.normalizeSettings(data ? data[STORAGE_KEY] : null);
}

async function saveSettings() {
  settings = TZRules.normalizeSettings(settings);
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
}

function parseHost(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'chrome:' || u.protocol === 'edge:' || u.protocol === 'about:' ||
        u.protocol === 'chrome-extension:' || u.protocol === 'devtools:' ||
        u.protocol === 'view-source:' || u.protocol === 'chrome-search:') {
      return { host: '', supported: false, label: '浏览器内部页面' };
    }
    if (u.protocol === 'file:') {
      return { host: '', supported: false, label: '本地文件' };
    }
    return { host: u.hostname, supported: !!u.hostname, label: u.hostname };
  } catch (e) {
    return { host: '', supported: false, label: '未知页面' };
  }
}

/* ---------------------------- 选项构建 ---------------------------- */

function buildOptions() {
  const frag = document.createDocumentFragment();
  for (const g of TZZones.buildGroups()) {
    const og = document.createElement('optgroup');
    og.label = g.label;
    for (const z of g.zones) {
      const o = document.createElement('option');
      o.value = z;
      o.textContent = TZZones.displayName(z);
      og.appendChild(o);
    }
    frag.appendChild(og);
  }
  return frag;
}

function fillGlobalSelect() {
  el.globalTz.innerHTML = '';
  el.globalTz.appendChild(buildOptions());
  el.globalTz.value = settings.timezone;
  if (el.globalTz.value !== settings.timezone) {
    const o = document.createElement('option');
    o.value = settings.timezone;
    o.textContent = settings.timezone;
    el.globalTz.appendChild(o);
    el.globalTz.value = settings.timezone;
  }
}

function fillSiteSelect() {
  el.siteTz.innerHTML = '';
  const follow = document.createElement('option');
  follow.value = '';
  follow.textContent = '跟随全局（' + settings.timezone + '）';
  el.siteTz.appendChild(follow);
  el.siteTz.appendChild(buildOptions());

  const rule = TZRules.findRule(settings.rules, tabUrl);
  el.siteTz.value = rule ? rule.timezone : '';
  if (rule && el.siteTz.value !== rule.timezone) el.siteTz.value = '';
}

/* ---------------------------- 渲染 ---------------------------- */

function render() {
  el.master.checked = settings.enabled;

  el.siteName.textContent = supported ? host : parseHost(tabUrl).label;

  const cfg = supported
    ? TZRules.resolveConfig(settings, tabUrl, tabUrl)
    : { active: false, reason: 'unsupported', timezone: null };

  el.siteBadge.className = 'badge';
  if (!supported) {
    el.siteBadge.textContent = '不可用';
  } else if (!settings.enabled) {
    el.siteBadge.textContent = '总开关已关闭';
  } else if (cfg.reason === 'excluded') {
    el.siteBadge.textContent = '已排除';
    el.siteBadge.classList.add('off');
  } else if (cfg.source === 'site') {
    el.siteBadge.textContent = '按网站规则';
    el.siteBadge.classList.add('ok');
  } else if (cfg.source === 'global') {
    el.siteBadge.textContent = '全局生效';
    el.siteBadge.classList.add('ok');
  } else {
    el.siteBadge.textContent = '未启用';
  }

  // 站点控件
  const rule = supported ? TZRules.findRule(settings.rules, tabUrl) : null;
  const excluded = supported ? TZRules.isExcluded(settings.excluded, tabUrl) : false;
  el.siteTz.disabled = !supported;
  el.siteExclude.checked = excluded;
  el.siteExclude.disabled = !supported;
  el.excludeWrap.classList.toggle('is-disabled', !supported);

  const hints = [];
  if (!supported) {
    hints.push('浏览器内部页面（如设置页、扩展页）无法注入脚本，属于正常限制。');
  } else if (excluded) {
    hints.push('该站点在排除列表中，时区、语言与字体均保持系统默认。');
  } else if (rule && rule.pattern !== host) {
    hints.push('当前匹配规则：' + rule.pattern + '。修改本站时区会新增一条更精确的规则。');
  }
  el.siteHint.textContent = hints.join(' ');

  // 语言 / 字体
  const langOn = settings.language.enabled && settings.language.languages.length > 0;
  el.langToggle.checked = langOn;
  el.langValue.textContent = langOn
    ? settings.language.languages.join(' / ')
    : '未启用';
  el.langValue.title = langOn ? settings.language.languages.join(', ') : '';

  const fontOn = settings.fonts.enabled && settings.fonts.families.length > 0;
  el.fontToggle.checked = fontOn;
  el.fontValue.textContent = fontOn ? '已屏蔽 ' + settings.fonts.families.length + ' 项' : '未启用';

  // 时钟
  const tz = cfg.timezone || TZZones.systemTimeZone();
  el.clockCard.classList.toggle('is-off', !cfg.timezone);
  el.tzBadge.className = 'badge' + (cfg.timezone ? ' ok' : '');
  el.tzBadge.textContent = (cfg.timezone ? '' : '本机 ') + shortTz(tz);
  el.tzBadge.title = tz;
  updateClock(tz);
}

function shortTz(tz) {
  const city = TZZones.cityName(tz);
  const off = TZZones.formatOffset(tz);
  return (city ? city.split(' / ')[0] : tz) + (off ? ' · ' + off.replace('GMT', 'UTC') : '');
}

function updateClock(tz) {
  const now = Date.now();
  try {
    el.targetTime.textContent = new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz, hourCycle: 'h23',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).format(now);
    el.targetDate.textContent = new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz, month: 'long', day: 'numeric', weekday: 'short'
    }).format(now);
  } catch (e) {
    el.targetTime.textContent = '--:--:--';
    el.targetDate.textContent = '--';
  }
  try {
    el.localTime.textContent = new Intl.DateTimeFormat('zh-CN', {
      hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).format(now);
  } catch (e) {
    el.localTime.textContent = '--:--:--';
  }
}

/* ---------------------------- 交互 ---------------------------- */

el.master.addEventListener('change', async () => {
  settings.enabled = el.master.checked;
  await saveSettings();
  render();
});

el.globalTz.addEventListener('change', async () => {
  const v = el.globalTz.value;
  if (!TZZones.isValidZone(v)) return;
  settings.timezone = v;
  await saveSettings();
  fillSiteSelect();
  render();
});

el.siteTz.addEventListener('change', async () => {
  if (!supported) return;
  const v = el.siteTz.value;
  settings.rules = settings.rules.filter((r) => r.pattern !== host);
  if (v) {
    settings.rules.push({
      id: TZRules.genId(),
      pattern: host,
      timezone: v,
      enabled: true
    });
  }
  await saveSettings();
  render();
});

el.siteExclude.addEventListener('change', async () => {
  if (!supported) return;
  if (el.siteExclude.checked) {
    if (!TZRules.isExcluded(settings.excluded, tabUrl)) settings.excluded.push(host);
  } else {
    settings.excluded = settings.excluded.filter((p) => !TZRules.matchPattern(p, tabUrl));
  }
  await saveSettings();
  render();
});

el.langToggle.addEventListener('change', async () => {
  settings.language.enabled = el.langToggle.checked;
  await saveSettings();
  render();
});

el.fontToggle.addEventListener('change', async () => {
  settings.fonts.enabled = el.fontToggle.checked;
  await saveSettings();
  render();
});

el.openOptions.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

/* ---------------------------- 启动 ---------------------------- */

(async function init() {
  await loadSettings();

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  tabUrl = (tab && tab.url) || '';
  const info = parseHost(tabUrl);
  host = info.host;
  supported = info.supported;

  fillGlobalSelect();
  fillSiteSelect();
  render();

  clearInterval(timer);
  timer = setInterval(() => {
    const cfg = supported ? TZRules.resolveConfig(settings, tabUrl, tabUrl) : { timezone: null };
    updateClock(cfg.timezone || TZZones.systemTimeZone());
  }, 500);
})();
