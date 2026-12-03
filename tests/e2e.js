// 端到端测试：真实 Chrome + Extensions.loadUnpacked 加载本扩展
// 运行： node tests/e2e.js    （可用 CHROME_PATH 指定 Chrome 可执行文件）
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EXT = path.resolve(__dirname, '..');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT_HTTP = 8787;
const PORT_CDP = 9333;

const TEST_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>tz test</title>
<script>
  window.__early = {
    hours: new Date().getHours(),
    offset: new Date().getTimezoneOffset(),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    str: String(new Date())
  };
</script>
</head>
<body>
<h1>时区测试页</h1>
<pre id="out">waiting</pre>
<script>
  window.__iceTest = function () {
    return new Promise(function (resolve) {
      var cands = [];
      var pc;
      try { pc = new RTCPeerConnection({ iceServers: [] }); }
      catch (e) { resolve({ error: String(e), count: -1 }); return; }
      var done = false;
      function finish() {
        if (done) return;
        done = true;
        try { pc.close(); } catch (e) {}
        resolve({ count: cands.length, cands: cands });
      }
      pc.onicecandidate = function (e) {
        if (e.candidate) cands.push(e.candidate.candidate);
        else finish();
      };
      try { pc.createDataChannel('t'); } catch (e) {}
      pc.createOffer().then(function (o) { return pc.setLocalDescription(o); })
        .catch(function (e) { resolve({ error: String(e), count: -1 }); });
      setTimeout(finish, 1200);
    });
  };

  window.__probeFonts = function () {
    var c = document.createElement('canvas');
    var ctx = c.getContext('2d');
    function m(font, text) {
      ctx.font = font;
      return Math.round(ctx.measureText(text).width * 100) / 100;
    }
    var off = new OffscreenCanvas(10, 10).getContext('2d');
    function om(font, text) {
      off.font = font;
      return Math.round(off.measureText(text).width * 100) / 100;
    }
    function dm(family, text) {
      var s = document.createElement('span');
      s.style.cssText = 'position:absolute;left:-9999px;white-space:nowrap;font-size:48px;font-family:' + family;
      s.textContent = text;
      document.body.appendChild(s);
      var w = s.getBoundingClientRect().width;
      s.remove();
      return Math.round(w * 100) / 100;
    }
    var latin = 'mmmmmmmmmmlli';
    var cjk = '中文字体测试';
    ctx.font = '48px "Microsoft YaHei", monospace';
    var before = ctx.font;
    ctx.measureText(latin);
    var after = ctx.font;
    return {
      latin: { yahei: m('48px "Microsoft YaHei", monospace', latin), base: m('48px monospace', latin) },
      cjk: { yahei: m('48px "Microsoft YaHei", monospace', cjk), base: m('48px monospace', cjk) },
      offscreen: { yahei: om('48px "Microsoft YaHei", monospace', latin), base: om('48px monospace', latin) },
      arial: m('48px "Arial", monospace', latin),
      dom: { yahei: dm('"Microsoft YaHei", monospace', latin), base: dm('monospace', latin) },
      check: document.fonts.check('16px "Microsoft YaHei"'),
      fontRestored: before === after
    };
  };
</script>
<script>
  setTimeout(function () {
    window.__late = {
      hours: new Date().getHours(),
      offset: new Date().getTimezoneOffset(),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      str: String(new Date(0)),
      locale: new Date(0).toLocaleString('en-US'),
      constructed: new Date(2026, 0, 1, 9, 0, 0).toISOString(),
      roundTrip: (function () { var d = new Date(2026, 0, 1, 9, 0, 0); return d.getHours() + ':' + d.getMinutes(); })(),
      day: new Date(2026, 0, 1, 9, 0, 0).getDay(),
      tf: new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date(0))
    };
    document.getElementById('out').textContent = JSON.stringify(window.__late, null, 2);
  }, 400);
</script>
</body></html>`;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function getJSON(url) { return (await fetch(url)).json(); }
async function newTab(url) {
  return (await fetch(`http://127.0.0.1:${PORT_CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', () => reject(new Error('ws error')));
    });
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }
      }, 40000);
    });
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('eval error: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (e) {} }
}

(async () => {
  let chrome;
  const server = http.createServer((req, res) => {
    if (req.url.indexOf('/headers') === 0) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ al: req.headers['accept-language'] || null }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(TEST_HTML);
  });
  await new Promise(r => server.listen(PORT_HTTP, '127.0.0.1', r));

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tzov-'));
  const results = [];
  const check = (label, cond, detail) => {
    results.push({ label, ok: !!cond, detail });
    console.log((cond ? '  ✓ ' : '  ✗ ') + label + (detail ? '  → ' + detail : ''));
  };
  const note = (label, detail) => console.log('  · ' + label + (detail ? '  → ' + detail : ''));

  try {
    chrome = spawn(CHROME, [
      '--headless=new',
      `--remote-debugging-port=${PORT_CDP}`,
      `--user-data-dir=${userDataDir}`,
      '--enable-unsafe-extension-debugging',
      '--host-resolver-rules=MAP tz-test.example 127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1200,900',
      `http://127.0.0.1:${PORT_HTTP}/`
    ], { stdio: 'ignore' });

    let version = null;
    for (let i = 0; i < 60; i++) {
      try { version = await getJSON(`http://127.0.0.1:${PORT_CDP}/json/version`); break; }
      catch (e) { await sleep(250); }
    }
    if (!version) throw new Error('Chrome CDP 未就绪');
    console.log('Chrome:', version.Browser);
    const SYS_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
    console.log('宿主机时区:', SYS_TZ);

    // 用 CDP 加载未打包扩展（新版 Chrome 已禁用 --load-extension）
    const browser = new CDP(version.webSocketDebuggerUrl);
    await browser.ready;
    const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT });
    const EXT_ID = loaded.id;
    check('扩展加载成功', !!EXT_ID, 'ID=' + EXT_ID);
    await sleep(1200);

    // 配置页（扩展页面拥有完整 API 权限）
    const optT = await newTab(`chrome-extension://${EXT_ID}/options/options.html`);
    const opt = new CDP(optT.webSocketDebuggerUrl);
    await opt.ready;
    await sleep(600);
    const canAccess = await opt.evaluate('typeof chrome !== "undefined" && !!chrome.storage');
    check('扩展页面可用', canAccess === true, 'options.html');
    const setSettings = (s) => opt.evaluate(`chrome.storage.local.set({settings:${JSON.stringify(s)}}).then(()=> 'ok')`);
    const defaultSettings = await opt.evaluate('chrome.storage.local.get("settings").then(d=>JSON.stringify(d.settings||null))');
    console.log('    初始设置:', defaultSettings);

    // 打开测试页（新导航才会注入内容脚本）
    const pageT = (await getJSON(`http://127.0.0.1:${PORT_CDP}/json/list`)).find(t => t.type === 'page' && t.url.includes('127.0.0.1'));
    const page = new CDP(pageT.webSocketDebuggerUrl);
    await page.ready;
    await page.send('Page.enable');

    const waitFor = async (expr, ms = 6000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        try { if (await page.evaluate(expr)) return true; } catch (e) {}
        await sleep(150);
      }
      return false;
    };

    // ---- 场景 1：全局时区（选与宿主不同的时区，排除假阳性） ----
    console.log('\n[场景1] 全局 Asia/Tokyo（宿主是 ' + SYS_TZ + '）');
    await setSettings({ enabled: true, timezone: 'Asia/Tokyo', rules: [], excluded: [] });
    await page.send('Page.reload');
    await waitFor('!!window.__late');
    const e1 = JSON.parse(await page.evaluate('JSON.stringify(window.__early)'));
    const l1 = JSON.parse(await page.evaluate('JSON.stringify(window.__late)'));
    console.log('    首屏内联脚本:', JSON.stringify(e1));
    note('首屏内联脚本读到', e1.tz + '（已知限制：配置约 5ms 后下发）');
    check('延迟读取生效', l1.tz === 'Asia/Tokyo', l1.tz);
    const utcHour = new Date().getUTCHours();
    check('getHours 为 UTC+9', l1.hours === (utcHour + 9) % 24, `hours=${l1.hours}, utcHour=${utcHour}`);
    check('getTimezoneOffset = -540', l1.offset === -540, String(l1.offset));
    check('多参数构造按目标时区解释', l1.constructed === '2026-01-01T00:00:00.000Z', l1.constructed);
    check('构造往返一致', l1.roundTrip === '9:0', l1.roundTrip);
    check('getDay 正确（2026-01-01 周四=4）', l1.day === 4, String(l1.day));
    check('Intl 默认使用目标时区', /GMT\+9|JST/.test(l1.tf), l1.tf);

    // ---- 场景 2：切换全局时区应实时生效 ----
    console.log('\n[场景2] 切到 America/New_York（不刷新页面）');
    await setSettings({ enabled: true, timezone: 'America/New_York', rules: [], excluded: [] });
    await sleep(600);
    const live = JSON.parse(await page.evaluate('JSON.stringify({tz:Intl.DateTimeFormat().resolvedOptions().timeZone,off:new Date(0).getTimezoneOffset(),str:String(new Date(0)),loc:new Date(0).toLocaleString("en-US")})'));
    check('实时生效（无需刷新）', live.tz === 'America/New_York', live.tz);
    check('偏移正确（EST +5 → 300）', live.off === 300, String(live.off));
    check('toString 结构正确', /^Wed Dec 31 1969 19:00:00 GMT-0500 \(.+\)$/.test(live.str), live.str);
    check('toLocaleString 跟随目标时区', /7:00:00 PM/.test(live.loc), live.loc);

    // ---- 场景 3：按站点规则 ----
    console.log('\n[场景3] 按网站规则 127.0.0.1 → Asia/Kolkata');
    await setSettings({ enabled: true, timezone: 'America/New_York', rules: [{ id: 'r1', pattern: '127.0.0.1', timezone: 'Asia/Kolkata', enabled: true }], excluded: [] });
    await sleep(600);
    const site = JSON.parse(await page.evaluate('JSON.stringify({tz:Intl.DateTimeFormat().resolvedOptions().timeZone,off:new Date(0).getTimezoneOffset(),min:new Date(0).getMinutes()})'));
    check('网站规则优先于全局', /^Asia\/(Kolkata|Calcutta)$/.test(site.tz), site.tz);
    check('半小时偏移 = -330', site.off === -330, String(site.off));
    check('分钟数正确', site.min === 30, String(site.min));

    // ---- 场景 4：排除列表 ----
    console.log('\n[场景4] 排除该站点');
    await setSettings({ enabled: true, timezone: 'America/New_York', rules: [{ id: 'r1', pattern: '127.0.0.1', timezone: 'Asia/Kolkata', enabled: true }], excluded: ['127.0.0.1'] });
    await sleep(600);
    const excl = JSON.parse(await page.evaluate('JSON.stringify({tz:Intl.DateTimeFormat().resolvedOptions().timeZone,off:new Date(0).getTimezoneOffset()})'));
    check('排除后回到系统时区', excl.tz === SYS_TZ, excl.tz);
    check('排除后偏移为系统值', excl.off === -480, String(excl.off));

    // ---- 场景 5：总开关 ----
    console.log('\n[场景5] 总开关关闭');
    await setSettings({ enabled: false, timezone: 'America/New_York', rules: [], excluded: [] });
    await sleep(600);
    const offState = JSON.parse(await page.evaluate('JSON.stringify({tz:Intl.DateTimeFormat().resolvedOptions().timeZone,off:new Date(0).getTimezoneOffset()})'));
    check('关闭后不生效', offState.tz === SYS_TZ, offState.tz);

    // ---- 场景 6：刷新后首屏仍然生效 ----
    console.log('\n[场景6] 刷新页面（验证 document_start 时序）');
    await setSettings({ enabled: true, timezone: 'Europe/Berlin', rules: [], excluded: [] });
    await sleep(300);
    await page.send('Page.reload');
    await waitFor('!!window.__late');
    const e2 = JSON.parse(await page.evaluate('JSON.stringify(window.__early)'));
    const l2 = JSON.parse(await page.evaluate('JSON.stringify(window.__late)'));
    note('刷新后首屏内联脚本读到', e2.tz);
    check('柏林偏移 = -60', l2.offset === -60, String(l2.offset));

    // ---- 场景 7：UI 页面 ----
    console.log('\n[场景7] 扩展 UI 页面');
    await setSettings({
      enabled: true,
      timezone: 'Asia/Shanghai',
      rules: [
        { id: 'r1', pattern: 'github.com', timezone: 'America/Los_Angeles', enabled: true },
        { id: 'r2', pattern: '*.google.com', timezone: 'Europe/London', enabled: true }
      ],
      excluded: ['bank.example.com']
    });
    await sleep(300);

    const popupT = await newTab(`chrome-extension://${EXT_ID}/popup/popup.html`);
    const popup = new CDP(popupT.webSocketDebuggerUrl);
    await popup.ready;
    await popup.send('Runtime.enable');
    await popup.send('Log.enable');
    await popup.send('Page.enable');
    await popup.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `chrome.tabs.query = () => Promise.resolve([{id: 1, url: 'https://github.com/anthropics/claude-code'}]);`
    });
    await popup.send('Page.reload');
    await sleep(1300);
    const popupErr = popup.events.filter(e => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'));
    check('弹窗无 JS 报错', popupErr.length === 0, popupErr.length ? JSON.stringify(popupErr[0]).slice(0, 300) : '');
    const popupText = await popup.evaluate(`document.querySelector('.site-name').textContent + ' | ' + document.getElementById('siteBadge').textContent + ' | ' + document.getElementById('tzBadge').textContent + ' | ' + document.getElementById('targetTime').textContent`);
    console.log('    弹窗渲染:', popupText);
    check('弹窗识别站点', /github\.com/.test(popupText), popupText);
    check('弹窗显示按网站规则', /按网站规则/.test(popupText), popupText);

    await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 600, deviceScaleFactor: 2, mobile: false });
    await sleep(400);
    const shot1 = await popup.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(__dirname, 'shot-popup.png'), Buffer.from(shot1.data, 'base64'));

    await opt.send('Runtime.enable');
    await opt.send('Log.enable');
    await opt.send('Page.enable');
    await opt.send('Page.reload');
    await sleep(1300);
    const optErr = opt.events.filter(e => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'));
    check('选项页无 JS 报错', optErr.length === 0, optErr.length ? JSON.stringify(optErr[0]).slice(0, 300) : '');
    const rowCount = await opt.evaluate(`document.querySelectorAll('#ruleRows .rule-row').length`);
    check('选项页渲染 2 条规则', rowCount === 2, String(rowCount));
    const chipCount = await opt.evaluate(`document.querySelectorAll('#excludeChips .chip').length`);
    check('选项页渲染 1 个排除标签', chipCount === 1, String(chipCount));

    await opt.evaluate(`document.getElementById('testUrl').value='https://gist.github.com/x'; document.getElementById('runTest').click(); 1`);
    await sleep(250);
    const t1 = await opt.evaluate(`document.getElementById('testOut').innerText`);
    check('检测：精确域名规则优先', /github\.com/.test(t1) && /America\/Los_Angeles/.test(t1), t1.replace(/\n/g, ' / '));

    await opt.evaluate(`document.getElementById('testUrl').value='https://mail.google.com/'; document.getElementById('runTest').click(); 1`);
    await sleep(250);
    const t2 = await opt.evaluate(`document.getElementById('testOut').innerText`);
    check('检测：通配规则命中', /Europe\/London/.test(t2), t2.replace(/\n/g, ' / '));

    await opt.evaluate(`document.getElementById('testUrl').value='https://bank.example.com/login'; document.getElementById('runTest').click(); 1`);
    await sleep(250);
    const t3 = await opt.evaluate(`document.getElementById('testOut').innerText`);
    check('检测：识别排除列表', /排除列表/.test(t3), t3.replace(/\n/g, ' / '));

    await opt.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 980, deviceScaleFactor: 1.5, mobile: false });
    await sleep(500);
    const shot2 = await opt.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(__dirname, 'shot-options.png'), Buffer.from(shot2.data, 'base64'));


    // ---- 场景 8：弹窗交互 ----
    console.log('\n[场景8] 弹窗交互');
    await popup.evaluate(`(function(){var s=document.getElementById('siteTz'); s.value='Asia/Tokyo'; s.dispatchEvent(new Event('change')); return s.value;})()`);
    await sleep(600);
    const rulesAfter = await opt.evaluate('chrome.storage.local.get("settings").then(d=>JSON.stringify(d.settings.rules))');
    check('弹窗改本站时区 → 写入规则', /"pattern":"github\.com","timezone":"Asia\/Tokyo"/.test(rulesAfter), rulesAfter.slice(0, 180));

    await popup.evaluate(`document.getElementById('siteExclude').click()`);
    await sleep(600);
    const exclAfter = await opt.evaluate('chrome.storage.local.get("settings").then(d=>JSON.stringify(d.settings.excluded))');
    check('弹窗排除站点 → 写入排除列表', /github\.com/.test(exclAfter), exclAfter);
    const badge = await popup.evaluate(`document.getElementById('siteBadge').textContent`);
    check('弹窗徽标变为已排除', badge === '已排除', badge);

    await popup.evaluate(`document.getElementById('master').click()`);
    await sleep(500);
    const enabledAfter = await opt.evaluate('chrome.storage.local.get("settings").then(d=>d.settings.enabled)');
    check('弹窗总开关可关闭', enabledAfter === false, String(enabledAfter));
    await popup.evaluate(`document.getElementById('master').click()`);
    await sleep(400);

    popup.close();

    // ---- 场景 9：设置页交互 ----
    console.log('\n[场景9] 设置页交互');
    const rowsBefore = await opt.evaluate(`document.querySelectorAll('#ruleRows .rule-row').length`);
    await opt.evaluate(`document.getElementById('newPattern').value='example.org'; document.getElementById('newTz').value='Europe/Paris'; document.getElementById('addRule').click(); 1`);
    await sleep(500);
    const rowsAfterAdd = await opt.evaluate(`document.querySelectorAll('#ruleRows .rule-row').length`);
    check('表单新增规则', rowsAfterAdd === rowsBefore + 1, rowsBefore + ' → ' + rowsAfterAdd);

    await opt.evaluate(`document.querySelectorAll('#ruleRows .rule-row .icon-btn')[0].click()`);
    await sleep(500);
    const rowsAfterDel = await opt.evaluate(`document.querySelectorAll('#ruleRows .rule-row').length`);
    check('删除规则', rowsAfterDel === rowsAfterAdd - 1, rowsAfterAdd + ' → ' + rowsAfterDel);

    await opt.evaluate(`document.getElementById('exportBtn').click(); 1`);
    await sleep(200);
    const exported = await opt.evaluate(`document.getElementById('ioArea').value`);
    let parsedOk = false;
    try { parsedOk = !!JSON.parse(exported).timezone; } catch (e) {}
    check('导出 JSON 可解析', parsedOk, String(exported).slice(0, 80).replace(/\n/g, ' '));

    await opt.evaluate(`document.getElementById('ioArea').value = JSON.stringify({enabled:true,timezone:'Europe/Madrid',rules:[{pattern:'a.test',timezone:'Asia/Tokyo',enabled:true}],excluded:['b.test']}); document.getElementById('importBtn').click(); 1`);
    await sleep(600);
    const afterImport = await opt.evaluate('chrome.storage.local.get("settings").then(d=>JSON.stringify(d.settings))');
    check('导入 JSON 生效', /Europe\/Madrid/.test(afterImport) && /a\.test/.test(afterImport) && /b\.test/.test(afterImport), afterImport.slice(0, 180));

    await opt.evaluate(`document.getElementById('addExclude').click(); 1`);
    await sleep(300);
    const errShown = await opt.evaluate(`document.getElementById('excludeErr').textContent`);
    check('空输入有校验提示', /请填写/.test(errShown), errShown);


    // ---- 场景 10：语言伪装 ----
    console.log('\n[场景10] 语言伪装');
    const fontFamiliesJson = await opt.evaluate('JSON.stringify(TZRules.DEFAULT_FONT_FAMILIES)');
    await setSettings({
      enabled: true, timezone: 'Asia/Shanghai', rules: [], excluded: [],
      language: { enabled: true, languages: ['en-US', 'en'], spoofHeader: true },
      fonts: { enabled: false, families: [] }
    });
    await sleep(700);
    await page.send('Page.reload');
    await waitFor('!!window.__late');
    const lp = JSON.parse(await page.evaluate(`JSON.stringify({
      language: navigator.language,
      languages: Array.from(navigator.languages),
      frozen: Object.isFrozen(navigator.languages),
      sameRef: navigator.languages === navigator.languages,
      intlLocale: Intl.DateTimeFormat().resolvedOptions().locale,
      numLocale: Intl.NumberFormat().resolvedOptions().locale,
      dateStr: new Date(0).toLocaleDateString(),
      dateStrZh: new Date(0).toLocaleDateString('zh-CN'),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone
    })`));
    console.log('    语言探针:', JSON.stringify(lp));
    check('navigator.language', lp.language === 'en-US', lp.language);
    check('navigator.languages', JSON.stringify(lp.languages) === '["en-US","en"]', JSON.stringify(lp.languages));
    check('languages 冻结且同实例', lp.frozen === true && lp.sameRef === true, 'frozen=' + lp.frozen + ' same=' + lp.sameRef);
    check('Intl 默认区域 = en-US', lp.intlLocale === 'en-US', lp.intlLocale);
    check('NumberFormat 默认区域 = en-US', lp.numLocale === 'en-US', lp.numLocale);
    check('Date 默认格式已随语言变化', lp.dateStr !== lp.dateStrZh, lp.dateStr + ' ≠ ' + lp.dateStrZh);
    check('时区与语言可共存', lp.tz === 'Asia/Shanghai', lp.tz);

    const al = await page.evaluate(`fetch('/headers').then(r => r.json()).then(d => d.al)`);
    check('Accept-Language 请求头已改写', /^en-US,en;q=0\.9$/.test(al || ''), String(al));

    // 关闭语言 → 恢复
    await setSettings({
      enabled: true, timezone: 'Asia/Shanghai', rules: [], excluded: [],
      language: { enabled: false, languages: ['en-US', 'en'], spoofHeader: true },
      fonts: { enabled: false, families: [] }
    });
    await sleep(700);
    const lp2 = JSON.parse(await page.evaluate(`JSON.stringify({ language: navigator.language, intlLocale: Intl.DateTimeFormat().resolvedOptions().locale })`));
    check('关闭后语言恢复系统值', lp2.language !== 'en-US', lp2.language);
    const al2 = await page.evaluate(`fetch('/headers?x=1').then(r => r.json()).then(d => d.al)`);
    check('关闭后请求头恢复', !/^en-US,en/.test(al2 || ''), String(al2));


    // ---- 场景 10b：排除站点同样不伪造语言与请求头 ----
    console.log('\n[场景10b] 排除站点的语言与请求头');
    await setSettings({
      enabled: true, timezone: 'Asia/Shanghai', rules: [], excluded: ['tz-test.example'],
      language: { enabled: true, languages: ['en-US', 'en'], spoofHeader: true },
      fonts: { enabled: false, families: [] }
    });
    await sleep(700);
    const exT = await newTab('http://tz-test.example:8787/');
    const exPage = new CDP(exT.webSocketDebuggerUrl);
    await exPage.ready;
    await sleep(1400);
    const exLang = await exPage.evaluate('navigator.language');
    check('排除站点的 navigator.language 不被改写', exLang !== 'en-US', exLang);
    const exAl = await exPage.evaluate(`fetch('/headers').then(r => r.json()).then(d => d.al)`);
    check('排除站点的 Accept-Language 不被改写', !/^en-US,en/.test(exAl || ''), String(exAl));
    exPage.close();

    // ---- 场景 11：中文字体屏蔽 ----
    console.log('\n[场景11] 中文字体屏蔽');
    const f0 = JSON.parse(await page.evaluate('JSON.stringify(window.__probeFonts())'));
    console.log('    屏蔽前:', JSON.stringify(f0));
    check('屏蔽前 canvas 能探测到雅黑', Math.abs(f0.latin.yahei - f0.latin.base) > 1,
      f0.latin.yahei + ' vs ' + f0.latin.base);

    await setSettings({
      enabled: true, timezone: 'Asia/Shanghai', rules: [], excluded: [],
      language: { enabled: false, languages: ['en-US', 'en'], spoofHeader: false },
      fonts: { enabled: true, families: JSON.parse(fontFamiliesJson) }
    });
    await sleep(800);
    const f1 = JSON.parse(await page.evaluate('JSON.stringify(window.__probeFonts())'));
    console.log('    屏蔽后:', JSON.stringify(f1));
    check('canvas 拉丁文本宽度 = monospace', Math.abs(f1.latin.yahei - f1.latin.base) < 0.01,
      f1.latin.yahei + ' vs ' + f1.latin.base);
    check('canvas 中文文本宽度 = monospace', Math.abs(f1.cjk.yahei - f1.cjk.base) < 0.01,
      f1.cjk.yahei + ' vs ' + f1.cjk.base);
    check('OffscreenCanvas 同样被拦截', Math.abs(f1.offscreen.yahei - f1.offscreen.base) < 0.01,
      f1.offscreen.yahei + ' vs ' + f1.offscreen.base);
    check('document.fonts.check 返回 false', f1.check === false, String(f1.check));
    check('未屏蔽的字体不受影响', Math.abs(f1.arial - f0.arial) < 0.01, f1.arial + ' vs ' + f0.arial);
    check('ctx.font 在测量后恢复', f1.fontRestored === true, String(f1.fontRestored));
    note('DOM 布局探测（已知限制）', f1.dom.yahei + ' vs ' + f1.dom.base +
      (Math.abs(f1.dom.yahei - f1.dom.base) > 1 ? ' → 仍可探测' : ' → 未探测到'));

    // 关闭字体屏蔽 → 恢复
    await setSettings({
      enabled: true, timezone: 'Asia/Shanghai', rules: [], excluded: [],
      language: { enabled: true, languages: ['en-US', 'en'], spoofHeader: true },
      fonts: { enabled: false, families: [] }
    });
    await sleep(800);
    const f2 = JSON.parse(await page.evaluate('JSON.stringify(window.__probeFonts())'));
    check('关闭后恢复可探测', Math.abs(f2.latin.yahei - f2.latin.base) > 1, f2.latin.yahei + ' vs ' + f2.latin.base);



    // ---- 场景 13：WebRTC 防泄露 ----
    console.log('\n[场景13] WebRTC 防泄露');
    const baseSettings = (rtcMode, excluded) => ({
      enabled: true, timezone: 'Asia/Shanghai', rules: [], excluded: excluded || [],
      language: { enabled: false, languages: ['en-US', 'en'], spoofHeader: false },
      fonts: { enabled: false, families: [] },
      webrtc: { mode: rtcMode }
    });
    const prefOf = () => opt.evaluate('chrome.privacy.network.webRTCIPHandlingPolicy.get({}).then(d => d.value)');
    const typeOfRTC = () => page.evaluate('typeof RTCPeerConnection');

    await setSettings(baseSettings('off'));
    await sleep(800);
    await page.send('Page.reload');
    await waitFor('!!window.__late');
    const prefOff = await prefOf();
    const iceOff = JSON.parse(await page.evaluate('window.__iceTest().then(r => JSON.stringify(r))'));
    check('关闭时浏览器策略为 default', prefOff === 'default', prefOff);
    check('关闭时页面可创建 RTCPeerConnection', (await typeOfRTC()) === 'function', await typeOfRTC());
    check('关闭时能收集到 ICE 候选（存在泄露）', iceOff.count > 0, '候选数=' + iceOff.count);

    await setSettings(baseSettings('no-udp'));
    await sleep(900);
    const prefUdp = await prefOf();
    const iceUdp = JSON.parse(await page.evaluate('window.__iceTest().then(r => JSON.stringify(r))'));
    check('阻断 UDP 时策略写入', prefUdp === 'disable_non_proxied_udp', prefUdp);
    check('阻断 UDP 后 ICE 候选为 0', iceUdp.count === 0, '候选数=' + iceUdp.count);
    check('阻断 UDP 仍保留 RTCPeerConnection', (await typeOfRTC()) === 'function', await typeOfRTC());

    await setSettings(baseSettings('block'));
    await sleep(900);
    check('完全禁用时策略仍为阻断 UDP', (await prefOf()) === 'disable_non_proxied_udp', await prefOf());
    const typeBlocked = await typeOfRTC();
    check('完全禁用后页面无 RTCPeerConnection', typeBlocked === 'undefined', typeBlocked);
    const iceBlocked = JSON.parse(await page.evaluate('window.__iceTest().then(r => JSON.stringify(r))'));
    check('完全禁用后无法建连', iceBlocked.count === -1, iceBlocked.error || '');

    // 排除站点：页面级禁用不生效，浏览器策略仍是全局的
    await setSettings(baseSettings('block', ['tz-test.example']));
    await sleep(700);
    const exRtc = await newTab('http://tz-test.example:8787/');
    const exRtcPage = new CDP(exRtc.webSocketDebuggerUrl);
    await exRtcPage.ready;
    await sleep(1300);
    const exType = await exRtcPage.evaluate('typeof RTCPeerConnection');
    check('排除站点不注入页面级禁用', exType === 'function', exType);
    check('浏览器策略对排除站点仍是全局生效', (await prefOf()) === 'disable_non_proxied_udp', await prefOf());
    exRtcPage.close();

    // 恢复
    await setSettings(baseSettings('off'));
    await sleep(800);
    check('关闭后恢复 RTCPeerConnection', (await typeOfRTC()) === 'function', await typeOfRTC());
    check('关闭后策略复位为 default', (await prefOf()) === 'default', await prefOf());

    // ---- 场景 12：最终 UI 截图 ----
    console.log('\n[场景12] UI 截图');
    await setSettings({
      enabled: true,
      timezone: 'Asia/Shanghai',
      rules: [
        { id: 'r1', pattern: 'github.com', timezone: 'America/Los_Angeles', enabled: true },
        { id: 'r2', pattern: '*.google.com', timezone: 'Europe/London', enabled: true }
      ],
      excluded: ['bank.example.com'],
      language: { enabled: true, languages: ['en-US', 'en'], spoofHeader: true },
      fonts: { enabled: true, families: JSON.parse(fontFamiliesJson) },
      webrtc: { mode: 'no-udp' }
    });
    await sleep(400);
    await opt.send('Page.enable');
    await opt.send('Page.reload');
    await sleep(1400);
    await opt.send('Page.bringToFront');
    await opt.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 1500, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    const shot3 = await opt.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(__dirname, 'shot-options.png'), Buffer.from(shot3.data, 'base64'));

    const popupT2 = await newTab(`chrome-extension://${EXT_ID}/popup/popup.html`);
    const popup2 = new CDP(popupT2.webSocketDebuggerUrl);
    await popup2.ready;
    await popup2.send('Page.enable');
    await popup2.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `chrome.tabs.query = () => Promise.resolve([{id: 1, url: 'https://github.com/anthropics/claude-code'}]);`
    });
    await popup2.send('Page.reload');
    await sleep(1300);
    await popup2.send('Page.bringToFront');
    await popup2.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 660, deviceScaleFactor: 2, mobile: false });
    await sleep(600);
    const shot4 = await popup2.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(__dirname, 'shot-popup.png'), Buffer.from(shot4.data, 'base64'));
    popup2.close();

    browser.close();
    opt.close();
    page.close();
  } catch (err) {
    console.error('\n测试异常:', err && err.message ? err.message : err);
    results.push({ label: '异常', ok: false, detail: String(err) });
  } finally {
    try { chrome && chrome.kill(); } catch (e) {}
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }

  const failed = results.filter(r => !r.ok);
  console.log(`\n共 ${results.length} 项，失败 ${failed.length} 项`);
  process.exit(failed.length ? 1 : 0);
})();
