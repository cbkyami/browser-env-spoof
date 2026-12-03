'use strict';

const STORAGE_KEY = 'settings';

const el = {
  master: document.getElementById('master'),
  masterLabel: document.getElementById('masterLabel'),
  globalTz: document.getElementById('globalTz'),
  globalBadge: document.getElementById('globalBadge'),
  sysTzLine: document.getElementById('sysTzLine'),
  ruleRows: document.getElementById('ruleRows'),
  newPattern: document.getElementById('newPattern'),
  newTz: document.getElementById('newTz'),
  addRule: document.getElementById('addRule'),
  ruleErr: document.getElementById('ruleErr'),
  langEnabled: document.getElementById('langEnabled'),
  langList: document.getElementById('langList'),
  langPresets: document.getElementById('langPresets'),
  langHeader: document.getElementById('langHeader'),
  langErr: document.getElementById('langErr'),
  fontEnabled: document.getElementById('fontEnabled'),
  fontChips: document.getElementById('fontChips'),
  newFont: document.getElementById('newFont'),
  addFont: document.getElementById('addFont'),
  resetFonts: document.getElementById('resetFonts'),
  fontErr: document.getElementById('fontErr'),
  rtcList: document.getElementById('rtcList'),
  rtcStatus: document.getElementById('rtcStatus'),
  excludeChips: document.getElementById('excludeChips'),
  newExclude: document.getElementById('newExclude'),
  addExclude: document.getElementById('addExclude'),
  excludeErr: document.getElementById('excludeErr'),
  testUrl: document.getElementById('testUrl'),
  runTest: document.getElementById('runTest'),
  testOut: document.getElementById('testOut'),
  exportBtn: document.getElementById('exportBtn'),
  importBtn: document.getElementById('importBtn'),
  resetBtn: document.getElementById('resetBtn'),
  ioArea: document.getElementById('ioArea'),
  ioMsg: document.getElementById('ioMsg')
};

const LANG_PRESETS = [
  { label: '简体中文', value: 'zh-CN, zh' },
  { label: '繁體中文', value: 'zh-TW, zh' },
  { label: 'English (US)', value: 'en-US, en' },
  { label: 'English (UK)', value: 'en-GB, en' },
  { label: '日本語', value: 'ja-JP, ja' },
  { label: '한국어', value: 'ko-KR, ko' },
  { label: 'Deutsch', value: 'de-DE, de' },
  { label: 'Français', value: 'fr-FR, fr' }
];

const LANG_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8})*$/;

let settings = null;
let selfSaving = false;

/* ---------------------------- 数据 ---------------------------- */

async function loadSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  settings = TZRules.normalizeSettings(data ? data[STORAGE_KEY] : null);
}

async function save() {
  settings = TZRules.normalizeSettings(settings);
  selfSaving = true;
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
  setTimeout(() => { selfSaving = false; }, 500);
}

// 其他页面（如弹窗）改动设置时同步刷新，避免相互覆盖
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings || selfSaving) return;
    settings = TZRules.normalizeSettings(changes.settings.newValue);
    renderAll();
  });
} catch (e) {
  /* ignore */
}

/* ---------------------------- 选项构建 ---------------------------- */

let optionsFragment = null;

function getOptionsFragment() {
  if (optionsFragment) return optionsFragment;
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
  optionsFragment = frag;
  return frag;
}

function fillTzSelect(select, value) {
  select.innerHTML = '';
  select.appendChild(getOptionsFragment().cloneNode(true));
  select.value = value;
  if (select.value !== value) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = value;
    select.appendChild(o);
    select.value = value;
  }
}

/* ---------------------------- 渲染 ---------------------------- */

function renderGlobal() {
  el.master.checked = settings.enabled;
  el.masterLabel.textContent = settings.enabled ? '已启用' : '已关闭';
  fillTzSelect(el.globalTz, settings.timezone);
  const off = TZZones.formatOffset(settings.timezone);
  el.globalBadge.textContent = off ? off.replace('GMT', 'UTC') : '';
  el.globalBadge.title = settings.timezone;
  const sys = TZZones.systemTimeZone();
  el.sysTzLine.textContent = '本机系统时区：' + sys +
    '（' + TZZones.formatOffset(sys).replace('GMT', 'UTC') + '）· 扩展不会修改它';
}

function renderRules() {
  el.ruleRows.innerHTML = '';

  if (!settings.rules.length) {
    const empty = document.createElement('div');
    empty.className = 'rule-row';
    empty.innerHTML = '<span class="empty-tip" style="grid-column:1/-1">暂无网站规则，所有网站使用全局时区。</span>';
    el.ruleRows.appendChild(empty);
    return;
  }

  settings.rules.forEach((rule) => {
    const row = document.createElement('div');
    row.className = 'rule-row' + (rule.enabled === false ? ' is-off' : '');

    const patternInput = document.createElement('input');
    patternInput.className = 'input';
    patternInput.value = rule.pattern;
    patternInput.spellcheck = false;
    patternInput.addEventListener('change', async () => {
      const v = patternInput.value.trim();
      if (!v) {
        patternInput.value = rule.pattern;
        return;
      }
      rule.pattern = v;
      await save();
    });

    const tzSelect = document.createElement('select');
    tzSelect.className = 'input';
    fillTzSelect(tzSelect, rule.timezone);
    tzSelect.addEventListener('change', async () => {
      if (!TZZones.isValidZone(tzSelect.value)) return;
      rule.timezone = tzSelect.value;
      await save();
    });

    const center = document.createElement('div');
    center.className = 'center';
    const toggle = document.createElement('label');
    toggle.className = 'switch';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = rule.enabled !== false;
    cb.addEventListener('change', async () => {
      rule.enabled = cb.checked;
      row.classList.toggle('is-off', !cb.checked);
      await save();
    });
    const track = document.createElement('span');
    track.className = 'track';
    toggle.appendChild(cb);
    toggle.appendChild(track);
    center.appendChild(toggle);

    const del = document.createElement('button');
    del.className = 'icon-btn';
    del.title = '删除规则';
    del.innerHTML = '&times;';
    del.addEventListener('click', async () => {
      settings.rules = settings.rules.filter((r) => r.id !== rule.id);
      await save();
      renderRules();
    });

    row.appendChild(patternInput);
    row.appendChild(tzSelect);
    row.appendChild(center);
    row.appendChild(del);
    el.ruleRows.appendChild(row);
  });
}

function renderLanguage() {
  const lang = settings.language;
  el.langEnabled.checked = lang.enabled;
  el.langList.value = lang.languages.join(', ');
  el.langHeader.checked = lang.spoofHeader;

  el.langPresets.innerHTML = '';
  for (const p of LANG_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.textContent = p.label;
    btn.addEventListener('click', async () => {
      const list = parseLangList(p.value);
      if (!list) return;
      settings.language.languages = list;
      el.langList.value = list.join(', ');
      el.langErr.textContent = '';
      await save();
      renderLanguage();
    });
    el.langPresets.appendChild(btn);
  }
}

function renderFonts() {
  el.fontEnabled.checked = settings.fonts.enabled;
  el.fontChips.innerHTML = '';

  if (!settings.fonts.families.length) {
    const tip = document.createElement('span');
    tip.className = 'empty-tip';
    tip.textContent = '列表为空，未屏蔽任何字体。';
    el.fontChips.appendChild(tip);
    return;
  }

  settings.fonts.families.forEach((family) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const label = document.createElement('span');
    label.textContent = family;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = '移除';
    btn.innerHTML = '&times;';
    btn.addEventListener('click', async () => {
      settings.fonts.families = settings.fonts.families.filter((f) => f !== family);
      await save();
      renderFonts();
    });
    chip.appendChild(label);
    chip.appendChild(btn);
    el.fontChips.appendChild(chip);
  });
}

const RTC_PREF_TEXT = {
  default: '浏览器默认（可能泄露公网 IP）',
  'default_public_interface_only': '仅隐藏本机地址（公网 IP 仍可能暴露）',
  'disable_non_proxied_udp': '阻断非代理 UDP'
};

const RTC_LEVEL_TEXT = {
  controlled_by_this_extension: '',
  controllable_by_this_extension: '（当前未被本扩展控制）',
  not_controllable: '（被其他程序或企业策略锁定）'
};

async function renderRtcStatus() {
  const net = chrome.privacy && chrome.privacy.network;
  const policy = net && net.webRTCIPHandlingPolicy;
  if (!policy) {
    el.rtcStatus.textContent = '当前浏览器不支持 WebRTC 策略接口，仅页面级禁用可用。';
    return;
  }
  try {
    const d = await policy.get({});
    const value = d && d.value ? d.value : 'default';
    const level = d && d.levelOfControl ? (RTC_LEVEL_TEXT[d.levelOfControl] || '') : '';
    el.rtcStatus.textContent = '当前浏览器策略：' + (RTC_PREF_TEXT[value] || value) + level;
  } catch (e) {
    el.rtcStatus.textContent = '无法读取浏览器策略。';
  }
}

function renderWebRTC() {
  const mode = settings.webrtc.mode;
  const inputs = el.rtcList.querySelectorAll('input[name="rtcMode"]');
  for (let i = 0; i < inputs.length; i++) {
    inputs[i].checked = inputs[i].value === mode;
  }
  renderRtcStatus();
}

function renderExcluded() {
  el.excludeChips.innerHTML = '';
  if (!settings.excluded.length) {
    const tip = document.createElement('span');
    tip.className = 'empty-tip';
    tip.textContent = '排除列表为空。';
    el.excludeChips.appendChild(tip);
    return;
  }
  settings.excluded.forEach((pattern) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const label = document.createElement('span');
    label.textContent = pattern;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = '移除';
    btn.innerHTML = '&times;';
    btn.addEventListener('click', async () => {
      settings.excluded = settings.excluded.filter((p) => p !== pattern);
      await save();
      renderExcluded();
    });
    chip.appendChild(label);
    chip.appendChild(btn);
    el.excludeChips.appendChild(chip);
  });
}

function renderAll() {
  renderGlobal();
  renderRules();
  renderLanguage();
  renderFonts();
  renderWebRTC();
  renderExcluded();
}

/* ---------------------------- 语言 ---------------------------- */

function parseLangList(text) {
  const parts = String(text || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  for (const p of parts) {
    if (!LANG_RE.test(p)) return null;
  }
  return parts;
}

el.langEnabled.addEventListener('change', async () => {
  settings.language.enabled = el.langEnabled.checked;
  await save();
});

el.langList.addEventListener('change', async () => {
  const list = parseLangList(el.langList.value);
  if (!list) {
    el.langErr.textContent = '语言标签格式不正确，例如 en-US、zh-TW、ja-JP。';
    el.langList.value = settings.language.languages.join(', ');
    return;
  }
  el.langErr.textContent = '';
  settings.language.languages = list;
  await save();
  el.langList.value = list.join(', ');
});

el.langHeader.addEventListener('change', async () => {
  settings.language.spoofHeader = el.langHeader.checked;
  await save();
});

/* ---------------------------- 字体 ---------------------------- */

el.fontEnabled.addEventListener('change', async () => {
  settings.fonts.enabled = el.fontEnabled.checked;
  await save();
});

el.addFont.addEventListener('click', async () => {
  el.fontErr.textContent = '';
  const name = el.newFont.value.trim();
  if (!name) {
    el.fontErr.textContent = '请填写字体族名称。';
    return;
  }
  if (settings.fonts.families.some((f) => f.toLowerCase() === name.toLowerCase())) {
    el.fontErr.textContent = '该字体已在列表中。';
    return;
  }
  settings.fonts.families.push(name);
  await save();
  el.newFont.value = '';
  renderFonts();
});

el.resetFonts.addEventListener('click', async () => {
  settings.fonts.families = TZRules.DEFAULT_FONT_FAMILIES.slice();
  await save();
  renderFonts();
});

el.rtcList.addEventListener('change', async (e) => {
  const input = e.target;
  if (!input || input.name !== 'rtcMode') return;
  settings.webrtc.mode = input.value;
  await save();
  setTimeout(renderRtcStatus, 400);
});

/* ---------------------------- 其余交互 ---------------------------- */

el.master.addEventListener('change', async () => {
  settings.enabled = el.master.checked;
  await save();
  renderGlobal();
});

el.globalTz.addEventListener('change', async () => {
  if (!TZZones.isValidZone(el.globalTz.value)) return;
  settings.timezone = el.globalTz.value;
  await save();
  renderGlobal();
});

el.addRule.addEventListener('click', async () => {
  el.ruleErr.textContent = '';
  const pattern = el.newPattern.value.trim();
  const tz = el.newTz.value;
  if (!pattern) {
    el.ruleErr.textContent = '请填写网站地址或域名。';
    return;
  }
  if (!TZZones.isValidZone(tz)) {
    el.ruleErr.textContent = '请选择有效的时区。';
    return;
  }
  if (settings.rules.some((r) => r.pattern.toLowerCase() === pattern.toLowerCase())) {
    el.ruleErr.textContent = '该网站已存在规则，请直接修改原规则。';
    return;
  }
  settings.rules.push({ id: TZRules.genId(), pattern, timezone: tz, enabled: true });
  await save();
  el.newPattern.value = '';
  renderRules();
});

el.addExclude.addEventListener('click', async () => {
  el.excludeErr.textContent = '';
  const pattern = el.newExclude.value.trim();
  if (!pattern) {
    el.excludeErr.textContent = '请填写网站地址或域名。';
    return;
  }
  if (!TZRules.parsePattern(pattern)) {
    el.excludeErr.textContent = '格式无法识别，请填写如 bank.com 或 *.example.com。';
    return;
  }
  if (settings.excluded.some((p) => p.toLowerCase() === pattern.toLowerCase())) {
    el.excludeErr.textContent = '该网站已在排除列表中。';
    return;
  }
  settings.excluded.push(pattern);
  await save();
  el.newExclude.value = '';
  renderExcluded();
});

/* ---------------------------- 效果检测 ---------------------------- */

function fmtNow(tz) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
      weekday: 'short'
    }).format(Date.now());
  } catch (e) {
    return '--';
  }
}

function testResolve() {
  const url = el.testUrl.value.trim();
  if (!url) {
    el.testOut.innerHTML = '<span class="empty-tip">请输入网址，例如 https://www.google.com</span>';
    return;
  }
  let normalized = url;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(normalized)) normalized = 'https://' + normalized;

  const cfg = TZRules.resolveConfig(settings, normalized, normalized);
  const rows = [];
  const add = (k, v) => rows.push('<div class="line"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>');

  if (!cfg.active) {
    const reasonText = {
      disabled: '总开关已关闭',
      excluded: '该网站位于排除列表',
      'no-config': '未启用任何伪装'
    }[cfg.reason] || '未启用';
    add('结果', '不生效 — ' + reasonText);
    add('时区', TZZones.systemTimeZone() + '（系统默认）');
    add('语言', '系统默认');
    add('字体', '不屏蔽');
    add('WebRTC', settings.webrtc.mode === 'off' ? '不处理' : '仅浏览器级策略生效');
  } else {
    add('结果', '生效');
    add('来源', cfg.source === 'site' ? '网站规则：' + cfg.pattern : (cfg.timezone ? '全局设置' : '全局伪装'));

    if (cfg.timezone) {
      add('时区', cfg.timezone + (TZZones.cityName(cfg.timezone) ? ' · ' + TZZones.cityName(cfg.timezone) : '') +
        '（' + TZZones.formatOffset(cfg.timezone).replace('GMT', 'UTC') + '）');
      add('该时区当前时间', fmtNow(cfg.timezone));
    } else {
      add('时区', '不覆盖（' + TZZones.systemTimeZone() + '）');
    }

    add('语言', cfg.language ? cfg.language.languages.join(', ') : '不伪装');
    add('字体', cfg.fonts ? '屏蔽 ' + cfg.fonts.families.length + ' 个字体族' : '不屏蔽');
    add('WebRTC', cfg.webrtc === 'block'
      ? '本页禁用 RTCPeerConnection'
      : (settings.webrtc.mode === 'off' ? '不处理' : '仅全局策略，本页不额外处理'));
    add('本机当前时间', fmtNow(TZZones.systemTimeZone()));
  }
  el.testOut.innerHTML = rows.join('');
}

el.runTest.addEventListener('click', testResolve);
el.testUrl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') testResolve();
});

/* ---------------------------- 备份与迁移 ---------------------------- */

el.exportBtn.addEventListener('click', () => {
  el.ioArea.value = JSON.stringify(settings, null, 2);
  el.ioMsg.textContent = '';
  el.ioArea.select();
});

el.importBtn.addEventListener('click', async () => {
  el.ioMsg.textContent = '';
  const text = el.ioArea.value.trim();
  if (!text) {
    el.ioMsg.textContent = '请先粘贴配置 JSON。';
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    el.ioMsg.textContent = 'JSON 解析失败：' + e.message;
    return;
  }
  settings = TZRules.normalizeSettings(parsed);
  await save();
  renderAll();
  el.ioMsg.textContent = '导入成功。';
});

el.resetBtn.addEventListener('click', async () => {
  if (!confirm('确定恢复默认设置？现有的网站规则、排除列表与伪装配置将被重置。')) return;
  settings = TZRules.normalizeSettings(null);
  await save();
  renderAll();
  el.ioMsg.textContent = '已恢复默认设置。';
});

/* ---------------------------- 启动 ---------------------------- */

(async function init() {
  await loadSettings();
  fillTzSelect(el.newTz, settings.timezone);
  renderAll();
  el.testUrl.value = '';
})();
