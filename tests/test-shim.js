// 在模拟的浏览器环境中验证 page/shim.js 的行为
// 运行： node tests/test-shim.js [时区，如 Asia/Tokyo]
// 运行： node .build/test-shim.js   （可与 TZ 环境变量组合，验证不同系统时区）
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const shimSrc = fs.readFileSync(path.join(__dirname, '..', 'page', 'shim.js'), 'utf8');

// Windows/MSYS 会把带斜杠的 TZ 值吞掉，改用命令行参数：node test-shim.js Asia/Tokyo
if (process.argv[2]) process.env.TZ = process.argv[2];

// 加载补丁前的原生基线（用于验证"未启用时"和"关闭后"完全等价于原生）
const baseline = {
  hours: new Date(0).getHours(),
  offset: new Date(0).getTimezoneOffset(),
  str: String(new Date(0)),
  tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  locale: Intl.DateTimeFormat().resolvedOptions().locale
};

const listeners = [];

class FakeNavigator {
  get language() { return 'zh-CN'; }
  get languages() { return ['zh-CN', 'zh']; }
}

const sandbox = {
  console,
  setTimeout,
  setInterval,
  clearInterval,
  Date,
  Intl,
  Map,
  Set,
  Symbol,
  Reflect,
  Object,
  Array,
  String,
  Number,
  Boolean,
  Math,
  JSON,
  Error,
  TypeError,
  isNaN,
  parseInt,
  parseFloat,
  URL,
  Navigator: FakeNavigator,
  navigator: new FakeNavigator(),
  addEventListener(type, fn) {
    if (type === 'message') listeners.push(fn);
  },
  postMessage() {}
};

vm.createContext(sandbox);
vm.runInContext('globalThis.window = globalThis; globalThis.self = globalThis;', sandbox);
vm.runInContext(shimSrc, sandbox);

const W = sandbox.window;
const D = W.Date;
const I = W.Intl;

function send(config) {
  for (const fn of listeners) {
    fn({ source: W, data: { __tzOverride: 1, cmd: config ? 'config' : 'clear', config: config || undefined } });
  }
}

console.log('系统时区: ' + Intl.DateTimeFormat().resolvedOptions().timeZone +
  ' (offset ' + new Date(0).getTimezoneOffset() + ')');

let pass = 0;
let fail = 0;

function eq(label, actual, expected) {
  const ok = Object.is(actual, expected) ||
    (typeof actual === 'number' && typeof expected === 'number' && Number.isNaN(actual) && Number.isNaN(expected));
  if (ok) pass++;
  else {
    fail++;
    console.log(`  ✗ ${label}\n      期望: ${String(expected)}\n      实际: ${String(actual)}`);
  }
}

function ok(label, cond) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${label}`);
  }
}

console.log('本机时区:', baseline.tz);

// ---------- 1. 未启用时应与原生完全一致 ----------
console.log('\n[1] 未启用（passthrough）');
eq('getHours 同原生', new D(0).getHours(), baseline.hours);
eq('getTimezoneOffset 同原生', new D(0).getTimezoneOffset(), baseline.offset);
eq('toString 同原生', String(new D(0)), baseline.str);
eq('Intl 默认时区同原生', I.DateTimeFormat().resolvedOptions().timeZone, baseline.tz);

// ---------- 2. 上海（UTC+8，无 DST） ----------
console.log('\n[2] Asia/Shanghai');
send({ timezone: 'Asia/Shanghai' });

const e0 = new D(0);
eq('getHours', e0.getHours(), 8);
eq('getMinutes', e0.getMinutes(), 0);
eq('getDate', e0.getDate(), 1);
eq('getMonth', e0.getMonth(), 0);
eq('getFullYear', e0.getFullYear(), 1970);
eq('getDay (周四=4)', e0.getDay(), 4);
eq('getTimezoneOffset', e0.getTimezoneOffset(), -480);
eq('getTime 不变', e0.getTime(), 0);
eq('valueOf 不变', Number(e0), 0);
eq('toISOString 保持 UTC', e0.toISOString(), '1970-01-01T00:00:00.000Z');
ok('toString 结构（时区名跟随区域设置）: ' + String(e0),
  /^Thu Jan 01 1970 08:00:00 GMT\+0800 \(.+\)$/.test(String(e0)));
eq('toDateString', e0.toDateString(), 'Thu Jan 01 1970');
ok('toTimeString 结构: ' + e0.toTimeString(), /^08:00:00 GMT\+0800 \(.+\)$/.test(e0.toTimeString()));
eq('Intl 默认时区', I.DateTimeFormat().resolvedOptions().timeZone, 'Asia/Shanghai');
ok('Date() 函数调用', String(D.call(null, 0)).indexOf('GMT+0800') > 0);
eq('instanceof', e0 instanceof D, true);
eq('constructor', e0.constructor === D, true);

// 多参数构造按目标时区的墙上时间解释
const wall = new D(2026, 0, 1, 0, 0, 0);
eq('new Date(2026,0,1) 时间戳', wall.getTime(), Date.UTC(2025, 11, 31, 16, 0, 0));
eq('往返 getHours', wall.getHours(), 0);
eq('往返 getDate', wall.getDate(), 1);

// 溢出语义
const overflow = new D(2026, 12, 1);
eq('月份溢出年份', overflow.getFullYear(), 2027);
eq('月份溢出月份', overflow.getMonth(), 0);

// 单参数保持原生语义
eq('ISO 字符串 getHours', new D('2026-01-01T00:00:00Z').getHours(), 8);
eq('new Date(date) 复制', new D(e0).getTime(), 0);

// setter
const s = new D(2026, 0, 1, 0, 0, 0);
eq('setHours 返回值', s.setHours(12), Date.UTC(2026, 0, 1, 4));
eq('setHours 后 getHours', s.getHours(), 12);
s.setDate(0);
eq('setDate(0) 日', s.getDate(), 31);
eq('setDate(0) 月', s.getMonth(), 11);
eq('setDate(0) 时', s.getHours(), 12);
s.setMonth(0);
eq('setMonth 后月', s.getMonth(), 0);
eq('setHours() 空参 -> NaN', new D(0).setHours(), NaN);

// 无效日期
eq('Invalid getHours', new D(NaN).getHours(), NaN);
eq('Invalid toString', String(new D(NaN)), 'Invalid Date');
eq('Invalid getTimezoneOffset', new D(NaN).getTimezoneOffset(), NaN);

// toLocale*
const loc = e0.toLocaleString('en-GB', { hourCycle: 'h23' });
ok('toLocaleString 含 08:00:00 (' + loc + ')', loc.indexOf('08:00:00') >= 0);
eq('toLocaleTimeString', e0.toLocaleTimeString('en-GB', { hourCycle: 'h23' }), '08:00:00');
const explicit = e0.toLocaleString('en-GB', { timeZone: 'UTC', hourCycle: 'h23' });
ok('显式 UTC 生效 (' + explicit + ')', explicit.indexOf('00:00:00') >= 0);
const dtfExplicit = new I.DateTimeFormat('en-GB', {
  timeZone: 'UTC', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
eq('Intl 显式 timeZone', dtfExplicit.format(0), '00:00:00');

// ---------- 3. 半小时偏移 ----------
console.log('\n[3] Asia/Kolkata (UTC+5:30)');
send({ timezone: 'Asia/Kolkata' });
const k = new D(0);
eq('getHours', k.getHours(), 5);
eq('getMinutes', k.getMinutes(), 30);
eq('getTimezoneOffset', k.getTimezoneOffset(), -330);
ok('toString 偏移 GMT+0530', /GMT\+0530/.test(String(k)));

// ---------- 4. DST ----------
console.log('\n[4] America/New_York (DST)');
send({ timezone: 'America/New_York' });
const summer = new D('2026-07-01T12:00:00Z');
const winter = new D('2026-01-01T12:00:00Z');
eq('夏季 getHours', summer.getHours(), 8);
eq('夏季 getTimezoneOffset', summer.getTimezoneOffset(), 240);
eq('冬季 getHours', winter.getHours(), 7);
eq('冬季 getTimezoneOffset', winter.getTimezoneOffset(), 300);
ok('夏季 toString: ' + String(summer), /^Wed Jul 01 2026 08:00:00 GMT-0400 \(.+\)$/.test(String(summer)));
ok('冬季 toString: ' + String(winter), /^Thu Jan 01 2026 07:00:00 GMT-0500 \(.+\)$/.test(String(winter)));
eq('夏季 Intl 时区简称',
  new I.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(summer).find(p => p.type === 'timeZoneName').value,
  'EDT');
const gap = new D(2026, 2, 8, 2, 30, 0);
ok('DST 空洞处理（' + String(gap) + '）', gap.getHours() === 3 || gap.getHours() === 1);

// ---------- 5. 关闭覆盖后应还原 ----------
console.log('\n[5] 关闭覆盖');
send(null);
eq('恢复 getHours', new D(0).getHours(), baseline.hours);
eq('恢复 getTimezoneOffset', new D(0).getTimezoneOffset(), baseline.offset);
eq('恢复 toString', String(new D(0)), baseline.str);
eq('恢复 Intl 时区', I.DateTimeFormat().resolvedOptions().timeZone, baseline.tz);

// ---------- 6. 非法时区 ----------
console.log('\n[6] 非法时区');
send({ timezone: 'Not/AZone' });
eq('非法时区不生效', I.DateTimeFormat().resolvedOptions().timeZone, baseline.tz);

// ---------- 7. UTC ----------
console.log('\n[7] UTC');
send({ timezone: 'UTC' });
const u = new D(0);
eq('getHours', u.getHours(), 0);
eq('getTimezoneOffset', u.getTimezoneOffset(), 0);
ok('toString 含 GMT+0000', /GMT\+0000/.test(String(u)));


// ---------- 8. 语言伪装 ----------
console.log('\n[8] 语言伪装');
send({ timezone: 'Asia/Shanghai', languages: ['en-US', 'en'] });
eq('navigator.language', W.navigator.language, 'en-US');
eq('navigator.languages', JSON.stringify(W.navigator.languages), '["en-US","en"]');
eq('languages 同一实例', W.navigator.languages === W.navigator.languages, true);
eq('languages 已冻结', Object.isFrozen(W.navigator.languages), true);
eq('Intl.DateTimeFormat 默认区域', I.DateTimeFormat().resolvedOptions().locale, 'en-US');
eq('Intl.NumberFormat 默认区域', I.NumberFormat().resolvedOptions().locale, 'en-US');
ok('Intl.PluralRules 默认区域 (' + new I.PluralRules().resolvedOptions().locale + ')', /^en\b/.test(new I.PluralRules().resolvedOptions().locale));
eq('DTF 同时保留时区与区域',
  I.DateTimeFormat().resolvedOptions().timeZone + '/' + I.DateTimeFormat().resolvedOptions().locale,
  'Asia/Shanghai/en-US');
eq('显式区域不被改写', new I.DateTimeFormat('zh-CN').resolvedOptions().locale, 'zh-CN');
eq('Date.toLocaleDateString 跟随默认区域',
  new D(0).toLocaleDateString(), new D(0).toLocaleDateString('en-US'));
ok('Date.toLocaleDateString 不是 zh 格式 (' + new D(0).toLocaleDateString() + ')',
  new D(0).toLocaleDateString() !== new D(0).toLocaleDateString('zh-CN'));
eq('Number.toLocaleString 显式区域正常', (1234.5).toLocaleString('de-DE'), (1234.5).toLocaleString('de-DE'));

// 语言与时间区可以只开一项
console.log('\n[9] 只开语言 / 只开时区');
send({ languages: ['ja-JP', 'ja'] });
eq('仅语言：区域生效', I.DateTimeFormat().resolvedOptions().locale, 'ja-JP');
eq('仅语言：时区回落到本机', new D(0).getHours(), baseline.hours);
eq('仅语言：navigator', W.navigator.language, 'ja-JP');

send({ timezone: 'Asia/Tokyo' });
eq('仅时区：区域回落', I.DateTimeFormat().resolvedOptions().locale, baseline.locale);
eq('仅时区：时区生效', new D(0).getHours(), 9);

send(null);
eq('清空后 navigator 回原生', W.navigator.language, 'zh-CN');
eq('清空后 languages 回原生', JSON.stringify(W.navigator.languages), '["zh-CN","zh"]');
eq('清空后区域回原生', I.DateTimeFormat().resolvedOptions().locale, baseline.locale);

console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
