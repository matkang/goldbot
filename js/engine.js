// 오토 모드 — 5분봉이 닫힐 때마다 판단한다(서버 연결 중이면 24시간 서버가, 아니면 앱 화면이 켜져 있는 기기가).
// 이 앱이 연 매매만 관리한다(직접 연 포지션은 건드리지 않음). 한 기기에서 탭 하나만 돌도록 Web Locks로 잠근다.
import { S, emit, log, saveRun, posOf, unit, tagTrade } from './state.js';
import { explain, roundStep } from './bybit.js';
import { analyze, entryPlan, tpPrice, autoSlPrice, fixedSlPrice, dcaDue, short, needsHtf, htfTrend, atrExits, marketTrend, marketClosed, nextOpen, CLOSED_TXT, firstPctFor, webPlan, webWant, LIMITS } from './strategy.js';

let refreshFn = async () => {};
let meetingFn = null;
let barsFn = null;
// 회의 판정 손절·목표(지금 가격 기준) + 오토 설정 '회의 진입 익절 거리'(auto.officeRr, 손절 거리의 몇 배 · 기본 2 = 판정 그대로)
export function planOf(m) {
  const ap = planFn ? planFn(m) : null;
  if (!ap) return ap;
  const rr = Number(S.settings.auto.officeRr) || 2;
  if (rr !== 2) { const dir = m.final === 'long' ? 1 : -1; ap.tp = ap.px + dir * Math.abs(ap.px - ap.sl) * rr; }
  return ap;
}
let planFn = null; // 회의 판정 손절·목표를 지금 가격 기준으로 맞추는 함수 // 15분봉 오토용: 닫힌 봉을 새로 받아오는 함수
let lockRelease = null;
let wake = null;
const chains = {};
let timer = null;
// 실행 시간 끝났는지(실행 시간 0 = 끄기 전까지 계속 → until 0)
const timeUp = () => !!(S.run && S.run.until > 0 && Date.now() > S.run.until);
let active = true; // 기기 연동에서 '보기 기기'면 false — 판단·주문을 하지 않음

// ── 실전 오토는 한 기기만: 켠 기기(run.device)가 1분마다 살아 있다는 표시(run.hb)를 남기고,
//    다른 기기는 보기만 하다가 3분 넘게 소식이 없으면 이어받음(서버에서 최신 상태를 먼저 받아 확인)
let deviceId = null;
let deviceName = '';
let pullFn = null;
let runnerFn = () => null; // 'server'면 24시간 서버가 실전 오토를 돌림(기기는 보기만)
const STALE = 180e3;
const BEAT = 60e3;
export function setDevice(id, name = '') { deviceId = id; deviceName = name; }
export const deviceInfo = () => ({ id: deviceId, name: deviceName });
const liveRun = () => !!(deviceId && S.run && S.run.on && S.run.env === 'live');
// 이 기기가 지금 실전 오토를 돌리는 기기인지(모의·서버는 항상 true)
export function mine() {
  if (S.run && S.run.on && S.run.runner === 'server') return !deviceId; // 서버가 돌리는 실전 오토: 기기는 판단·주문 안 함
  if (!liveRun()) return true;
  if (!S.run.device) return true;
  return S.run.device === deviceId && Date.now() - (S.run.hb || 0) <= STALE;
}
async function claim() {
  if (S.run && S.run.runner === 'server') return !deviceId;
  if (!liveRun() || mine()) return mine();
  // 내가 잠들어 있었거나 다른 기기가 조용함 → 서버 최신 상태부터 확인
  if (pullFn) { try { await pullFn(); } catch { /* 못 받으면 아래 판단 그대로 */ } }
  if (!liveRun()) return false;
  if (S.run.device && S.run.device !== deviceId && Date.now() - (S.run.hb || 0) <= STALE) return false;
  const other = S.run.device && S.run.device !== deviceId;
  S.run.device = deviceId; S.run.deviceName = deviceName; S.run.hb = Date.now();
  await saveRun();
  if (other) log('info', null, `실전 오토를 돌리던 기기가 3분 넘게 소식이 없어 이 기기(${deviceName || '이 기기'})가 이어서 돌려요`);
  return true;
}

// 작동 기기가 되거나(true) 보기 기기가 될 때(false)
export function setActive(on) {
  if (active === on) return;
  active = on;
  if (!on) {
    clearInterval(timer); timer = null;
    try { wake && wake.release(); } catch { /* 무시 */ }
    wake = null;
    if (lockRelease) { lockRelease(); lockRelease = null; }
    emit('run');
  } else if (S.run && S.run.on) resume();
}
export const isActive = () => active;

export function init({ refresh, meetingFor, barsFor, officePlan, pull, runner }, autoResume = true) {
  refreshFn = refresh;
  pullFn = pull || null;
  runnerFn = runner || (() => null);
  mkt = {}; // 봉 받는 함수가 바뀌면 흐름도 새로
  planFn = officePlan || null;
  barsFn = barsFor || null;
  meetingFn = meetingFor || null;
  if (autoResume && S.run && S.run.on && active) resume();
}

// 서버(Supabase)용: 1분마다 한 번 — 끝난 매매 정리·시간/횟수 끝 확인 → 판단 따라잡기 → 다 끝날 때까지 기다림
export async function serverTick() {
  active = true;
  if (!S.run || !S.run.on) return;
  await watchdog();
  catchUp();
  for (let i = 0; i < 3; i += 1) await Promise.all(Object.values(chains)); // 처리 중 새로 걸린 일까지
}

function serial(sym, fn) {
  chains[sym] = (chains[sym] || Promise.resolve()).then(fn).catch((e) => log('err', sym, explain(e)));
  return chains[sym];
}

async function grabLock() {
  if (lockRelease) return true; // 이 탭이 이미 잡고 있음(다른 곳에서 오토가 꺼져도 잠금이 남아 있던 경우)
  if (typeof navigator === 'undefined' || !navigator.locks) return true;
  return new Promise((resolve) => {
    navigator.locks.request('golddesk-engine', { ifAvailable: true }, (lock) => {
      if (!lock) { resolve(false); return undefined; }
      resolve(true);
      return new Promise((rel) => { lockRelease = rel; });
    });
  });
}

async function keepAwake() {
  try {
    if (typeof document !== 'undefined' && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => { wake = null; });
    }
  } catch { /* 지원 안 함 */ }
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.run && S.run.on && !wake) keepAwake();
});

// 오토 매매 횟수는 하루(한국 시간) 기준 — 오토를 다시 켜도 오늘 한 횟수는 이어서 세고, 자정에 0부터
export const kstDay = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
async function rollDay() {
  if (!S.run) return;
  const d = kstDay();
  if (S.run.day === d) return;
  const was = S.run.day;
  S.run.day = d;
  S.run.count = 0;
  S.run.fullLogged = false;
  await saveRun();
  if (was) log('info', null, '새 날(한국 시간 0시) — 오토 매매 횟수를 0부터 다시 세요');
}

export async function start(opts) {
  if (!S.client) throw new Error('먼저 바이비트 키를 연결하세요');
  // 서버가 돌리는 오토(모의 + 서버 연결 · 실전 키를 서버에 맡김)는 이 기기가 판단하지 않으니 탭 잠금이 필요 없음
  const byServer = S.client.env === 'live' ? runnerFn() === 'server' : !active;
  if (!byServer && !(await grabLock())) throw new Error('다른 탭에서 이미 오토 모드가 돌고 있어요 — 그 탭을 닫거나 15초 뒤 다시 해주세요');
  const a = S.settings.auto;
  // 이전 오토가 열어 둔 포지션이 아직 있으면 이어서 관리(재시작해도 관리가 끊기지 않게)
  const carried = {};
  if (S.run && S.run.trades && S.run.env === S.client.env) {
    try { await refreshFn(); } catch { /* 무시 */ }
    for (const [sym, t] of Object.entries(S.run.trades)) if (posOf(sym)) carried[sym] = t;
  }
  const hours = Number(opts.hours ?? a.hours) || 0;
  const today = kstDay();
  const countToday = S.run && S.run.day === today && S.run.env === S.client.env ? (S.run.count || 0) : 0; // 오늘 이미 한 횟수
  S.run = {
    on: true,
    day: today,
    startedAt: Date.now(),
    until: hours > 0 ? Date.now() + hours * 3600e3 : 0, // 0 = 끄기 전까지 계속
    maxTrades: opts.maxTrades ?? a.maxTrades,
    symbols: (opts.symbols || a.symbols).slice(0, a.maxSymbols),
    count: countToday,
    trades: carried, // sym → { side, stage, openedAt, lastAddAt, web? }
    env: S.client.env,
    ...(S.run && S.run.webStat && S.run.env === S.client.env ? { webStat: S.run.webStat } : {}),
    ...(S.run && S.run.adopted && S.run.env === S.client.env ? { adopted: S.run.adopted } : {}), // 이미 이어받았던 진입은 다시 안 잡음 // 거미줄로 본 이득은 다시 켜도 이어서 셈
    ...(S.client.env === 'live' && runnerFn() === 'server' ? { runner: 'server' } : deviceId ? { device: deviceId, deviceName, hb: Date.now() } : {}),
  };
  // 이미 열려 있는 포지션은 내 매매가 아님 — 건드리지 않음
  await saveRun();
  await keepAwake();
  log('info', null, `오토 모드 시작 — ${S.run.symbols.map(short).join('·')}, 하루 최대 ${S.run.maxTrades}회${countToday ? `(오늘 ${countToday}회 함)` : ''}, ${hours > 0 ? `${hours}시간` : '끄기 전까지 계속'}${Object.keys(carried).length ? ` · 이전 오토 포지션 ${Object.keys(carried).map(short).join('·')} 이어서 관리` : ''}`);
  loop();
}

async function resume() {
  if (!active) return;
  if (!S.client || (S.run.env && S.run.env !== S.client.env)) return; // 다른 모드(예: 서버가 돌리는 모의 오토) — 이 기기 일이 아님
  if (!(await grabLock())) return;
  if (!(await claim())) { loop(); return; } // 다른 기기가 돌리는 중 — 보기만(15초마다 확인)
  if (timeUp()) { await stop('시간 끝'); return; }
  await keepAwake();
  log('info', null, '오토 모드 이어서 실행');
  loop();
  catchUp();
}

export async function stop(why = '사용자가 멈춤') {
  if (!S.run) return;
  S.run.on = false;
  await saveRun();
  clearInterval(timer);
  timer = null;
  try { wake && wake.release(); } catch { /* 무시 */ }
  wake = null;
  if (lockRelease) { lockRelease(); lockRelease = null; }
  log('info', null, `오토 모드 멈춤 — ${why}. 열린 포지션은 바이비트에 걸린 익절·손절대로 유지돼요`);
}

function loop() {
  clearInterval(timer);
  timer = setInterval(watchdog, 15000);
  emit('run');
}

// 15초마다: 끝난 매매 정리, 시간·횟수 끝 확인
async function watchdog() {
  if (!S.run || !S.run.on) { // 다른 기기·서버에서 오토가 꺼짐 → 이 탭이 잡고 있던 잠금을 놓음(다시 켤 수 있게)
    if (lockRelease) { lockRelease(); lockRelease = null; }
    return;
  }
  if (!active) return;
  if (S.client && S.run.env && S.run.env !== S.client.env) return;
  if (!(await claim())) { emit('run'); return; }
  if (liveRun() && Date.now() - (S.run.hb || 0) > BEAT) { S.run.hb = Date.now(); await saveRun(); }
  await rollDay();
  oneMinuteMeetings();
  try { await refreshFn(); } catch { /* 다음에 */ }
  for (const sym of Object.keys(S.run.trades)) {
    if (!posOf(sym)) await serial(sym, () => finish(sym));
  }
  // 거미줄 진입: 남은 칸이 있으면 지금 가격으로 채울 차례인지 봄
  for (const [sym, t] of Object.entries(S.run.trades)) if (t.web && t.web.done < t.web.n && posOf(sym)) serial(sym, () => webFill(sym));
  const busy = ownN(); // 이어받은 매매만 남았으면 시간 끝에 멈춤(그 포지션은 걸린 익절·손절대로)
  if (timeUp() && !busy) await stop('정한 시간이 끝남');
  else if (S.run.count >= S.run.maxTrades && !S.run.fullLogged) { // 오늘 횟수 끝 → 멈추지 않고 내일 0시까지 새 진입만 쉼
    S.run.fullLogged = true; await saveRun();
    log('info', null, `오늘 오토 매매 ${S.run.maxTrades}회를 다 했어요 — 새 진입은 내일 0시(한국 시간)부터 다시 해요`);
  }
}

const GRACE = 30e3; // 진입 직후 30초는 거래소가 포지션을 늦게 보여줘도 '끝남'으로 보지 않음
async function finish(sym) {
  const t = S.run.trades[sym];
  if (!t) return; // 이미 정리됨(중복 처리 방지)
  if (Date.now() - (t.lastAddAt || t.openedAt) < GRACE) return;
  try { await refreshFn(); } catch { /* 무시 */ }
  if (posOf(sym)) return; // 다시 보니 아직 있음
  delete S.run.trades[sym];
  if (!t.adopted) S.run.count += 1;
  await saveRun();
  let pnlTxt = '';
  let pnl = NaN;
  try {
    const list = await S.client.closedPnl(10);
    const c = list.find((x) => x.symbol === sym && x.at >= t.openedAt - 5000);
    if (c) pnl = Number(c.pnl);
    if (c) pnlTxt = ` · 손익 ${c.pnl >= 0 ? '+' : ''}${c.pnl.toFixed(2)} ${unit()}`;
  } catch { /* 무시 */ }
  log('close', sym, `${short(sym)} ${t.side === 'long' ? '롱' : '숏'} 종료 (${t.stage}차까지)${pnlTxt} — ${t.adopted ? '이어받은 회의 포지션(오토 횟수엔 안 셈)' : `오늘 ${S.run.count}/${S.run.maxTrades}회`}`);
  if (!t.adopted) await lossBrake(pnl);
}

// 손실 브레이크: 오토 거래가 연달아 손실로 끝나면 정한 시간 동안 새 진입만 쉼(손익을 모르면 세지 않음)
async function lossBrake(pnl) {
  if (!S.run || !Number.isFinite(pnl)) return;
  const cfg = S.settings.auto;
  const need = Math.round(Number(cfg.lossStreak ?? 3));
  S.run.lossRun = pnl < 0 ? (S.run.lossRun || 0) + 1 : 0;
  if (need > 0 && S.run.lossRun >= need) {
    const h = Math.max(1, Number(cfg.lossPauseH) || 2);
    S.run.pauseUntil = Date.now() + h * 3600e3;
    S.run.lossRun = 0;
    const until = new Date(S.run.pauseUntil + 9 * 3600e3).toISOString().slice(11, 16);
    log('info', null, `손실 브레이크 — 연달아 ${need}번 손실이라 ${h}시간 동안(한국 시간 ${until}까지) 새 진입을 쉬어요. 열린 포지션 관리는 계속해요`);
  }
  await saveRun();
}
export const paused = () => !!(S.run && S.run.pauseUntil && Date.now() < S.run.pauseUntil);
// 손실 브레이크 직접 풀기: 쉬는 시간을 지우고 연속 손실 수도 0부터 — 바로 새 진입을 다시 함
export async function releaseBrake() {
  if (!S.run || !paused()) return false;
  S.run.pauseUntil = 0;
  S.run.lossRun = 0;
  await saveRun();
  log('info', null, '손실 브레이크를 직접 풀었어요 — 지금부터 새 진입을 다시 해요(연속 손실 수는 0부터 다시 셈)');
  return true;
}

// 5분봉이 닫힐 때 app.js가 부른다
export function onBarClose(sym, barT) {
  if (!active || !S.run || !S.run.on || !S.run.symbols.includes(sym)) return;
  // 15분봉 오토: 5분봉 세 개가 닫혀 15분봉이 닫힐 때만 판단
  const due = dueSources(barT);
  if (!due.length) return;
  serial(sym, () => step(sym, due));
}

const TFMS = { 1: 60e3, 5: 300e3, 15: 900e3, 60: 3600e3 };
// 이번에 닫힌 5분봉에서 판단할 차례인 쪽: 규칙은 정한 봉, 회의는 회의 봉(둘 다 모드)이 닫힐 때
function dueSources(barT) {
  const a = S.settings.auto;
  const src = a.source || 'rule';
  const at = (tf) => barT === undefined || (TFMS[tf] || 300e3) <= 300e3 || (barT + 300e3) % TFMS[tf] === 0;
  const out = [];
  if (src !== 'office' && at(a.tf || '5')) out.push('rule');
  if (src !== 'rule' && at(src === 'both' ? (a.officeTf || '15') : (a.tf || '5'))) out.push('office');
  return out;
}
const SRC_NAME = { rule: '규칙', office: '회의' };

// 회의 주기 1분(둘 다 모드): 5분봉을 기다리지 않고 1분마다 종목별로 회의(15초 점검에서 분이 바뀌었을 때만)
const minuteDone = {};
function oneMinuteMeetings() {
  const a = S.settings.auto;
  if ((a.source || 'rule') !== 'both' || (a.officeTf || '15') !== '1') return;
  const slot = Math.floor(Date.now() / 60e3);
  for (const sym of S.run.symbols) {
    if (minuteDone[sym] === slot) continue;
    minuteDone[sym] = slot;
    serial(sym, () => step(sym, ['office']));
  }
}

function levFor(sym) {
  const a = S.settings.auto;
  const pro = S.settings.pro;
  const an = S.analysis[sym];
  const lev = pro.on && an ? (pro.levByWeather[an.weather.tier] || a.lev) : a.lev;
  // 실전은 LIMITS.maxLev(30배)까지 — 서버 안전장치가 바이비트 배율만 30배로 낮추면 수량·익절·손절은 더 큰 배율로 계산돼 증거금이 설정보다 커지던 문제(모의는 설정 그대로)
  return S.client && S.client.env !== 'paper' ? Math.min(lev, LIMITS.maxLev) : lev;
}

const waitTick = new Set(); // 실시간 가격을 아직 못 받아 판단을 미룬 종목
// 앱을 막 열었을 때(업데이트·복귀) 실시간 가격이 오기 전엔 판단하지 않음 — 예전 봉 종가로 손실을 잘못 계산해 물타기하는 일 방지
export function tickerArrived(sym) {
  if (!waitTick.has(sym)) return;
  waitTick.delete(sym);
  if (active && S.run && S.run.on && S.run.symbols.includes(sym)) serial(sym, () => step(sym, dueSources(undefined)));
}

async function step(sym, due = ['rule', 'office']) {
  if (!S.run || !S.run.on || !mine()) return;
  if (S.client && S.run.env && S.run.env !== S.client.env) return;
  const tk0 = S.tickers[sym];
  if (!tk0 || !tk0.last) { waitTick.add(sym); return; }
  const cfg = S.settings.auto;
  const tf = cfg.tf || '5';
  const bars = tf !== '5' && barsFn ? await barsFn(sym, tf) : S.bars[sym];
  // 1시간봉 큰 흐름이 필요한 규칙이면 닫힌 1시간봉을 받아 판단
  let htf = null;
  if (needsHtf(cfg) && barsFn) { try { htf = htfTrend(await barsFn(sym, tf === '60' ? '240' : '60')); /* 1시간봉 오토면 4시간봉 흐름(백테스트와 같게) */ } catch { /* 없으면 이 봉의 EMA200으로 */ } }
  const an = analyze(bars, cfg, htf);
  if (!an) return;
  await refreshFn();
  const pos = posOf(sym);
  const t = S.run.trades[sym];

  if (t && pos) {
    await manage(sym, pos, t, an, cfg);
    const p2 = posOf(sym);
    if (p2 && S.run.trades[sym]) await followAdd(sym, p2, S.run.trades[sym], an, cfg, due);
    return;
  }
  if (t && !pos) { await finish(sym); return; }
  if (pos) { await adopt(sym, pos); return; } // 직접 연 포지션 — 건드리지 않음(회의 진입 설정 '오토가 이어받기'를 켠 회의 포지션만 오토가 맡음)

  // 새 진입 — 같은 5분봉으로는 한 번만 판단(앱 복귀 따라잡기·중복 호출에 같은 신호로 두 번 들어가지 않게)
  await rollDay();
  if (timeUp() || S.run.count + ownN() >= S.run.maxTrades) return;
  if (paused()) return; // 손실 브레이크 중 — 새 진입만 쉼
  if (mktClosed(sym)) return; // 시장 쉬는 시간 — 새 진입만 쉼
  S.run.seen = S.run.seen || {};
  if ((cfg.source || 'rule') === 'both') { await stepBoth(sym, due, an, cfg); return; }
  if (S.run.seen[sym] === an.t) return;
  S.run.seen[sym] = an.t;
  await saveRun();
  let sig = an.signal;
  let meta = null;
  if (cfg.source === 'office' && meetingFn) {
    const m = await meetingFn(sym);
    sig = m && m.final !== 'flat' ? { side: m.final, strength: m.conf >= 75 ? 'strong' : 'weak', price: an.price } : null;
    if (m && m.final !== 'flat') log('signal', sym, `[회의] ${short(sym)} ${m.summary} (확신도 ${m.conf}%)`);
    const g = await officeGate(sym, m, cfg, TFMS[cfg.tf || '5'] || 300e3);
    if (!g) return;
    meta = g;
  }
  if (!sig) return;
  if (cfg.skipWeak && sig.strength === 'weak') { log('info', sym, `${short(sym)} 약한 신호 건너뜀`); return; }
  const tk = S.tickers[sym];
  const nowPx = tk && tk.last ? tk.last : sig.price;
  if (Math.abs(nowPx / sig.price - 1) * 100 > cfg.maxMovePct) { log('info', sym, `${short(sym)} 신호 뒤 가격이 너무 움직여 건너뜀`); return; }
  await open(sym, sig.side, an, nowPx, cfg.source === 'office' ? 'office' : 'rule', meta);
}

// 회의 첫 진입 전 한 번 더: ① 확신도가 기준(기본 65%) 이상 ② 같은 방향 판정이 연달아(기본 1번 = 한 번이면 됨) 나와야
//   통과하면 기록용 { conf, side, votes } · 아니면 null(이유는 기록에 남김)
// ── 오토가 이어받기(회의 진입 설정(수동) adopt): 사무실에서 직접 연 회의 포지션을 오토가 맡아 관리(추가 매수·익절/손절)
//   찾는 법: 이 종목의 가장 최근 진입 꼬리표가 '직접 연 회의 진입'(src office + hand)이고 방향이 같고 24시간 안 · 그 진입을 아직 안 이어받았을 때
//   이어받은 매매(adopted)는 오토 하루 횟수·손실 브레이크·멀티 포지션 끔 계산엔 안 셈(오토 새 진입 횟수·크기는 예전 그대로)
const ADOPT_MS = 24 * 3600e3;
export function handTag(sym, pos) {
  let best = null;
  for (const x of S.tags || []) if (x.sym === sym && (!best || x.at > best.at)) best = x;
  if (!best || best.src !== 'office' || !best.hand || best.side !== pos.side) return null;
  if (Date.now() - best.at > ADOPT_MS) return null;
  if (pos.openedAt && pos.openedAt > best.at + 60e3) return null; // 꼬리표보다 나중에 열린 포지션 — 다른 곳에서 연 것
  if (S.run.adopted && S.run.adopted[sym] === best.at) return null; // 이미 한 번 이어받았던 진입
  return best;
}
async function adopt(sym, pos) {
  const M = S.settings.manual;
  if (!M || !M.adopt) return false;
  const tag = handTag(sym, pos);
  if (!tag) return false;
  S.run.adopted = { ...(S.run.adopted || {}), [sym]: tag.at };
  // 익절·손절이 둘 다 걸려 있으면 그 가격을 지킴(회의 방식: 빠지면 다시 걸기) · 아니면 오토 규칙 방식(물타기·익절 %·손절)으로 관리
  const keep = pos.tp > 0 && pos.sl > 0;
  S.run.trades[sym] = { side: pos.side, stage: 1, openedAt: Date.now(), lev: pos.lev, src: 'office', adopted: true, ...(keep ? { tp: Number(pos.tp), sl: Number(pos.sl) } : {}) };
  await saveRun();
  log('info', sym, `[회의] ${short(sym)} ${pos.side === 'long' ? '롱' : '숏'} 직접 연 회의 포지션을 오토가 이어받았어요 — 같은 방향 판정·신호가 나오면 오토 설정대로 추가 매수해요${keep ? ` · 익절 ${pos.tp} · 손절 ${pos.sl} 그대로` : ''}`);
  return true;
}
// 오토가 직접 연 매매 수(이어받은 매매 빼고)
const ownN = () => Object.values(S.run.trades || {}).filter((t) => !t.adopted).length;

async function officeGate(sym, m, cfg, tfMs) {
  S.run.ovote = S.run.ovote || {};
  if (!m || m.final === 'flat') { if (S.run.ovote[sym]) { delete S.run.ovote[sym]; await saveRun(); } return null; }
  const minConf = cfg.officeMinConf ?? 65;
  const need = Math.max(1, cfg.officeConfirm ?? 1);
  if (m.conf < minConf) {
    delete S.run.ovote[sym]; await saveRun();
    log('info', sym, `[회의] ${short(sym)} 확신도 ${m.conf}%라 진입 안 함(진입은 ${minConf}% 이상)`);
    return null;
  }
  const v = S.run.ovote[sym];
  const n = v && v.side === m.final && Date.now() - v.at < tfMs * 2.5 ? v.n + 1 : 1; // 바로 앞 회의와 같은 방향이면 이어서 셈
  S.run.ovote[sym] = { side: m.final, n, at: Date.now(), conf: m.conf };
  await saveRun();
  if (n < need) {
    log('info', sym, `[회의] ${short(sym)} ${m.final === 'long' ? '롱' : '숏'} 판정 ${n}/${need}번 — 다음 회의에서도 같으면 진입`);
    return null;
  }
  return { conf: m.conf, side: m.final, votes: n };
}

// 규칙 + 회의 같이: 규칙 신호가 먼저, 없으면 회의. 한 종목엔 포지션 하나(먼저 들어간 쪽이 관리)
async function stepBoth(sym, due, an, cfg) {
  if (due.includes('rule') && S.run.seen[sym] !== an.t) {
    S.run.seen[sym] = an.t;
    await saveRun();
    const sig = an.signal;
    if (sig && !(cfg.skipWeak && sig.strength === 'weak')) {
      const tk = S.tickers[sym];
      const nowPx = tk && tk.last ? tk.last : sig.price;
      if (Math.abs(nowPx / sig.price - 1) * 100 > cfg.maxMovePct) log('info', sym, `[규칙] ${short(sym)} 신호 뒤 가격이 너무 움직여 건너뜀`);
      else { await open(sym, sig.side, an, nowPx, 'rule'); if (S.run.trades[sym]) return; }
    } else if (sig) log('info', sym, `[규칙] ${short(sym)} 약한 신호 건너뜀`);
  }
  if (!due.includes('office') || !meetingFn) return;
  const slot = Math.floor(Date.now() / (TFMS[cfg.officeTf || '15'] || 900e3));
  const key = `${sym}:office`;
  if (S.run.seen[key] === slot) return;
  S.run.seen[key] = slot;
  await saveRun();
  const m = await meetingFn(sym);
  if (m && m.final !== 'flat' && m.plan) log('signal', sym, `[회의] ${short(sym)} ${m.summary} (확신도 ${m.conf}%)`);
  const g = await officeGate(sym, m && m.plan ? m : null, cfg, TFMS[cfg.officeTf || '15'] || 900e3);
  if (!g) return;
  await openOffice(sym, m, an, g);
}

// 이미 오토 포지션이 있을 때: 같은 방향 신호(규칙) · 판정(회의)이 또 나오면 추가 매수
//   안전장치: 한 포지션에 최대 addMax번, 추가 사이 addGapMin분 이상, 금액 = 1차 진입과 같은 비율, 반대 방향이면 건너뜀
async function followAdd(sym, pos, t, an, cfg, due) {
  const max = Number.isFinite(cfg.addMax) ? cfg.addMax : 3;
  if (max <= 0 || timeUp()) return;
  if ((t.adds || 0) >= max) return;
  if (mktClosed(sym)) return;
  // 추가 진입 속도 조절(프로): 그 종목 15분 흐름이 이 포지션과 같은 방향이면 간격을 절반으로
  let gapMin = cfg.addGapMin ?? 15;
  let fast = false;
  if (S.settings.pro && S.settings.pro.addSpeed && Date.now() - (t.lastAddAt || t.openedAt || 0) < gapMin * 60e3) {
    const md = await marketDir(sym);
    if (md && md === (pos.side === 'long' ? 'up' : 'down')) { gapMin /= 2; fast = true; }
  }
  if (Date.now() - (t.lastAddAt || t.openedAt || 0) < gapMin * 60e3) return;
  const src = cfg.source || 'rule';
  S.run.seen = S.run.seen || {};
  // ① 규칙: 새 봉에서 같은 방향 신호
  if (due.includes('rule') && src !== 'office' && S.run.seen[sym] !== an.t) {
    S.run.seen[sym] = an.t;
    await saveRun();
    const sig = an.signal;
    if (sig && sig.side === pos.side) {
      const tk = S.tickers[sym];
      const px = tk && tk.last ? tk.last : sig.price;
      // 한 번 더 확인: 강한 신호만 · 가격이 크게 안 움직였을 때 · 이미 목표 가까이 간 포지션엔 안 넣음
      if (sig.strength === 'weak') { log('info', sym, `[규칙] ${short(sym)} 같은 방향이지만 약한 신호라 추가 매수 안 함`); return; }
      if (Math.abs(px / sig.price - 1) * 100 > cfg.maxMovePct) { log('info', sym, `[규칙] ${short(sym)} 같은 방향 신호지만 가격이 너무 움직여 추가 매수 건너뜀`); return; }
      const late = lateToTp(pos, px);
      if (late) { log('info', sym, `[규칙] ${short(sym)} 이미 목표의 ${late}%까지 와서 추가 매수 안 함`); return; }
      if (await againstMarket(sym, pos.side, '규칙', '추가 매수')) return;
      await addMore(sym, pos, t, 'rule', { an, px, fast });
      return;
    }
  }
  // ② 회의: 같은 방향 판정
  if (!due.includes('office') || src === 'rule' || !meetingFn) return;
  const key = `${sym}:office`;
  const slot = src === 'both' ? Math.floor(Date.now() / (TFMS[cfg.officeTf || '15'] || 900e3)) : an.t;
  if (S.run.seen[key] === slot) return;
  S.run.seen[key] = slot;
  await saveRun();
  const m = await meetingFn(sym);
  const prevVote = t.vote || null;
  const agree = !!(m && m.final === pos.side && m.plan && (m.conf || 0) >= (cfg.addMinConf ?? 75));
  // 연달아 같은 방향 + 확신도 충분할 때만(판정마다 한 표) — 한 번 더 확인하고 넣음
  t.vote = agree ? { n: (prevVote && prevVote.side === pos.side ? prevVote.n : 0) + 1, side: pos.side, at: Date.now() } : null;
  await saveRun();
  if (!m || m.final === 'flat' || !m.plan) return;
  if (m.final !== pos.side) { log('info', sym, `[회의] ${short(sym)} 반대 방향 판정(${m.final === 'long' ? '롱' : '숏'}) — 들고 있는 포지션 유지`); return; }
  if (!agree) { log('info', sym, `[회의] ${short(sym)} 같은 방향이지만 확신도 ${m.conf}%(추가는 ${cfg.addMinConf ?? 75}% 이상) — 추가 매수 안 함`); return; }
  const need = Math.max(1, cfg.addConfirm ?? 2);
  if (t.vote.n < need) { log('info', sym, `[회의] ${short(sym)} 같은 방향 판정 ${t.vote.n}/${need}번 — 다음 회의에서 한 번 더 같으면 추가 매수`); return; }
  const ap = planOf(m);
  if (!ap) return;
  if (ap.moved < -ap.slPct / 2) { log('info', sym, `[회의] ${short(sym)} 같은 방향 판정이지만 가격이 불리하게 움직여 추가 매수 건너뜀(${ap.moved.toFixed(2)}%)`); return; }
  const late = lateToTp(pos, ap.px);
  if (late) { log('info', sym, `[회의] ${short(sym)} 이미 목표의 ${late}%까지 와서 추가 매수 안 함`); return; }
  if (await againstMarket(sym, pos.side, '회의', '추가 매수')) return;
  log('signal', sym, `[회의] ${short(sym)} ${m.summary} (확신도 ${m.conf}% · ${t.vote.n}번 연속 같은 방향)`);
  t.vote = null;
  await addMore(sym, pos, t, 'office', { an, px: ap.px, ap, fast });
}

// 이미 목표가 쪽으로 60% 넘게 간 포지션이면 그 %(늦은 추가 매수 막기), 아니면 0
function lateToTp(pos, px) {
  if (!pos.tp || !pos.avg || !px || pos.tp === pos.avg) return 0;
  const prog = (px - pos.avg) / (pos.tp - pos.avg);
  return prog >= 0.6 ? Math.round(prog * 100) : 0;
}

async function addMore(sym, pos, t, src, { an, px, ap, fast = false }) {
  const cfg = S.settings.auto;
  const inst = await S.market.instrument(sym);
  const w = await S.client.wallet();
  const plan = entryPlan({ available: w.available * 0.95, price: px, lev: pos.lev, pct: cfg.firstPct, inst });
  if (plan.tooSmall) { log('err', sym, `${short(sym)} 추가 매수할 잔고가 부족해요`); t.lastAddAt = Date.now(); await saveRun(); return; }
  await S.client.marketOrder({ symbol: sym, side: pos.side === 'long' ? 'Buy' : 'Sell', qty: roundStep(plan.qty, inst.step), linkId: `gd-${Date.now()}` });
  t.adds = (t.adds || 0) + 1;
  t.lastAddAt = Date.now();
  await saveRun();
  await refreshFn();
  const p = posOf(sym);
  let exitTxt = '';
  if (p) {
    // 익절·손절 다시 걸기: 회의 → 새 판정 가격, 규칙 → 새 평단 기준
    let tp; let sl;
    if (src === 'office' && ap) { tp = roundStep(ap.tp, inst.tick); sl = roundStep(ap.sl, inst.tick); }
    else if (cfg.exit === 'atr' && an.atr > 0) { const ex = atrExits(p.avg, p.side, an.atr, cfg); tp = roundStep(ex.tp, inst.tick); sl = roundStep(ex.sl, inst.tick); }
    else tp = roundStep(tpPrice(p.avg, p.side, p.lev, cfg.tpPct), inst.tick);
    if (sl !== undefined) { if (!(await setExits(sym, p, { tp, sl })) && t.sl) { t.tp = Number(tp); t.sl = Number(sl); } }
    else if (!(await setExits(sym, p, { tp }))) { if (t.sl) t.tp = Number(tp); if (cfg.slPct > 0 || (cfg.autoSl && t.stage >= cfg.slAfterStage)) await placeSl(sym, p, inst, t.stage); }
    await saveRun();
    exitTxt = ` · 익절 ${tp}${sl !== undefined ? ` · 손절 ${sl}` : ''}`;
  }
  await tagTrade(sym, t.src || src);
  log('add', sym, `[${SRC_NAME[src]}] ${short(sym)} ${pos.side === 'long' ? '롱' : '숏'} 같은 방향 신호로 추가 매수 (${t.adds}/${cfg.addMax ?? 3}) · 증거금 ${plan.used.toFixed(2)} ${unit()}${exitTxt}${fast ? ' · 속도 조절(15분 흐름이 같은 방향이라 간격 절반)' : ''}`);
  await refreshFn();
}

// 회의 판정대로 진입: 손절·목표 = 판정 가격(지금 가격 기준으로 다시 맞춤), 물타기 없음
// 흐름 맞추기: 그 종목 자기 15분봉 흐름과 반대면 건너뜀(금·은·원유는 따로 움직여서 종목마다 따로 봄)
let mkt = {}; // 종목 → { at, dir }
export const marketNow = (sym) => { const m = mkt[sym]; return m && Date.now() - m.at < 5 * 60e3 ? m.dir : undefined; };
// 프로 '흐름 뚜렷할 때만': 새 진입은 그 종목 흐름이 같은 방향으로 뚜렷할 때만(애매해도 안 들어감) — 추가 매수는 그대로
const strictOn = () => !!(S.settings.pro && S.settings.pro.btcStrict);
export async function marketDir(sym) {
  const cfg = S.settings.auto;
  if ((cfg.btcAlign === false && !strictOn()) || !barsFn || !sym) return null;
  const c = mkt[sym];
  if (c && Date.now() - c.at < 60e3) return c.dir;
  let dir = null;
  try { dir = marketTrend(await barsFn(sym, '15')); } catch { dir = null; }
  mkt[sym] = { at: Date.now(), dir };
  return dir;
}
async function againstMarket(sym, side, tag, what = '진입') {
  const md = await marketDir(sym);
  const same = !!md && (md === 'up') === (side === 'long');
  if (strictOn() && what === '진입' && !same) {
    log('info', sym, `[${tag}] ${short(sym)} ${side === 'long' ? '롱' : '숏'} 진입 판단이지만 15분 흐름이 ${md ? `반대(${md === 'up' ? '오름' : '내림'})` : '뚜렷하지 않아'} 건너뜀(흐름 뚜렷할 때만 켬)`);
    return true;
  }
  if (S.settings.auto.btcAlign === false || !md || same) return false;
  log('info', sym, `[${tag}] ${short(sym)} ${side === 'long' ? '롱' : '숏'} ${what} 판단이지만 15분 흐름(${md === 'up' ? '오름' : '내림'})과 반대라 건너뜀`);
  return true;
}
// 시장 쉬는 시간(주말·매일 1시간)이면 새 진입·추가 매수 쉼 — 기록은 쉬는 시간마다 한 번만
const closedLog = {}; // 종목마다 쉬는 시간 기록 한 번
function mktClosed(sym) {
  if (S.settings.auto.mktHours === false) return false;
  const now = Date.now();
  const why = marketClosed(now, 15, sym);
  if (!why) { delete closedLog[sym]; return false; }
  const nx = nextOpen(now, 15, sym);
  const k = `${why}:${Math.floor(nx / 60e3)}`;
  if (closedLog[sym] !== k) {
    closedLog[sym] = k;
    const at = new Date(nx + 9 * 3600e3);
    log('info', sym, `${short(sym)} 시장 ${CLOSED_TXT[why]}이라 새 진입·추가 매수를 쉬어요(한국 시간 ${at.getUTCMonth() + 1}/${at.getUTCDate()} ${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')}에 다시) — 열린 포지션 관리는 계속`);
  }
  return true;
}

// 멀티 포지션(프로) 끔: 오토 포지션이 다른 종목에 있으면(또는 막 들어가는 중이면) 새 진입 안 함
let opening = null;
function multiBlocked(sym, tag) {
  if (!S.settings.pro || S.settings.pro.multi !== false) return false;
  const other = Object.keys(S.run.trades).find((x) => x !== sym && !S.run.trades[x].adopted) || (opening && opening !== sym ? opening : null);
  if (!other) return false;
  log('info', sym, `[${tag}] ${short(sym)} 진입 신호지만 멀티 포지션이 꺼져 있어 건너뜀(${short(other)} 포지션 관리 중)`);
  return true;
}
async function oneAtATime(sym, tag, fn) {
  if (multiBlocked(sym, tag)) return;
  opening = sym;
  try { await fn(); } finally { if (opening === sym) opening = null; }
}

// 거미줄 진입(프로): 1차 수량을 칸으로 나눠 첫 칸만 바로 주문 — 나머지는 webFill이 채움. 나눌 수 없으면 null(한 번에 진입)
function webStart(sym, plan, px, slDist, inst) {
  const pro = S.settings.pro;
  if (!pro || !pro.web) return null;
  const w = webPlan({ qty: plan.qty, price: px, n: pro.webN || 10, inst, slDist });
  if (!w) { log('info', sym, `${short(sym)} 금액이 작아 거미줄로 나눌 수 없어 한 번에 진입해요`); return null; }
  return { ...w, done: 1, first: px, at: Date.now(), gain: 0 };
}
// 기록에 쓰는 증거금: 실제 주문 수량 기준(목표 % 금액이 아니라) · 거미줄이면 지금 들어간 칸 + 다 채우면 얼마
function webMargin(plan, web, px, lev) {
  if (!web) return `${plan.used.toFixed(2)} ${unit()}`;
  return `${((web.slice * px) / lev).toFixed(2)} ${unit()} · 거미줄 1/${web.n}칸 먼저(다 채우면 ${((web.slice * web.n * px) / lev).toFixed(2)} ${unit()})`;
}
function webCount() {
  S.run.webStat = S.run.webStat || { n: 0, full: 0, gain: 0 };
  S.run.webStat.n += 1;
}
// 거미줄 남은 칸 채우기: 첫 가격보다 칸 간격만큼 밀릴 때마다 한 칸 · 5분 지나면 평단에 유리할 때 남은 칸 전부
async function webFill(sym) {
  const t = S.run && S.run.trades[sym];
  if (!t || !t.web || t.web.done >= t.web.n || !mine()) return;
  const p = posOf(sym);
  const tk = S.tickers[sym];
  if (!p || !tk || !tk.last) return;
  const w = t.web;
  const px = tk.last;
  const k = webWant(w, t.side, px, p.avg) - w.done;
  if (k <= 0) return;
  const inst = await S.market.instrument(sym);
  const qty = roundStep(w.slice * k, inst.step);
  try {
    await S.client.marketOrder({ symbol: sym, side: t.side === 'long' ? 'Buy' : 'Sell', qty, linkId: `gd-${Date.now()}` });
  } catch (e) {
    w.n = w.done; // 잔고 부족 등 — 남은 칸은 접고 지금 크기로 관리(같은 주문을 계속 시도하지 않게)
    await saveRun();
    log('err', sym, `${short(sym)} 거미줄 남은 칸을 못 채웠어요(${explain(e)}) — 지금 크기로 관리해요`);
    return;
  }
  const dir = t.side === 'long' ? 1 : -1;
  const g = dir * (w.first - px) * Number(qty); // 첫 가격에 다 샀을 때보다 아낀 돈
  w.done += k;
  w.gain = (w.gain || 0) + g;
  const st = S.run.webStat || (S.run.webStat = { n: 1, full: 0, gain: 0 });
  st.gain += g;
  if (w.done >= w.n) st.full += 1;
  await saveRun();
  await refreshFn();
  const p2 = posOf(sym);
  let exitTxt = '';
  if (p2) {
    if (t.sl) { await setExits(sym, p2, { tp: t.tp, sl: t.sl }); exitTxt = ` · 익절 ${t.tp} · 손절 ${t.sl} 그대로`; } // 회의·ATR: 처음 정한 가격 그대로
    else { // 익절 %: 새 평단 기준으로 다시
      const cfg = S.settings.auto;
      const tp = roundStep(tpPrice(p2.avg, p2.side, p2.lev, cfg.tpPct), inst.tick);
      if (!(await setExits(sym, p2, { tp })) && (cfg.slPct > 0 || (cfg.autoSl && t.stage >= cfg.slAfterStage))) await placeSl(sym, p2, inst, t.stage);
      exitTxt = ` · 익절 ${tp}`;
    }
  }
  const why = webWant(w, t.side, px, 0) >= w.done ? '밀린 만큼' : '5분 지나 평단에 유리해서';
  log('add', sym, `${short(sym)} 거미줄 ${w.done}/${w.n}칸 채움(${why}) · 첫 가격보다 ${(Math.abs(px / w.first - 1) * 100).toFixed(2)}% ${dir * (w.first - px) >= 0 ? '유리' : '불리'}${exitTxt}`);
}

async function openOffice(sym, m, an, meta = null) {
  return oneAtATime(sym, '회의', () => openOffice0(sym, m, an, meta));
}
async function openOffice0(sym, m, an, meta = null) {
  const cfg = S.settings.auto;
  if (await againstMarket(sym, m.final, '회의')) return;
  const ap = planOf(m);
  if (!ap) return;
  if (ap.moved < -ap.slPct / 2) { log('info', sym, `[회의] ${short(sym)} 판정 뒤 가격이 불리하게 움직여 건너뜀(${ap.moved.toFixed(2)}%)`); return; }
  const inst = await S.market.instrument(sym);
  const lev = Math.min(levFor(sym), inst.maxLev);
  const w = await S.client.wallet();
  const plan = entryPlan({ available: w.available, price: ap.px, lev, pct: cfg.firstPct, inst }); // 회의 진입은 폭풍이어도 1차 비중 그대로(예전과 같음)
  if (plan.tooSmall) { log('err', sym, `${short(sym)} 잔고가 적어 최소 주문 수량(${plan.minQty})을 못 맞춰요`); return; }
  await S.client.setLeverage(sym, lev);
  const tp = roundStep(ap.tp, inst.tick);
  const sl = roundStep(ap.sl, inst.tick);
  const web = webStart(sym, plan, ap.px, Math.abs(ap.px - ap.sl), inst);
  await S.client.marketOrder({ symbol: sym, side: m.final === 'long' ? 'Buy' : 'Sell', qty: roundStep(web ? web.slice : plan.qty, inst.step), tp, sl, linkId: `gd-${Date.now()}` });
  S.run.trades[sym] = { side: m.final, stage: 1, openedAt: Date.now(), lev, src: 'office', tp: Number(tp), sl: Number(sl), conf: m.conf, ...(web ? { web } : {}) };
  if (web) webCount();
  if (S.run.ovote) delete S.run.ovote[sym];
  await saveRun();
  await tagTrade(sym, 'office', meta || { conf: m.conf, side: m.final });
  log('open', sym, `[회의] ${short(sym)} ${m.final === 'long' ? '롱' : '숏'} 진입 · ${lev}배 · 증거금 ${webMargin(plan, web, ap.px, lev)} · 익절 ${tp} · 손절 ${sl}`);
  await refreshFn();
}

async function open(sym, side, an, px, src = 'rule', meta = null) {
  return oneAtATime(sym, SRC_NAME[src] || '규칙', () => open0(sym, side, an, px, src, meta));
}
async function open0(sym, side, an, px, src = 'rule', meta = null) {
  const cfg = S.settings.auto;
  if (await againstMarket(sym, side, SRC_NAME[src] || '규칙')) return;
  const pro = S.settings.pro;
  const inst = await S.market.instrument(sym);
  const lev = Math.min(levFor(sym), inst.maxLev);
  const pct = firstPctFor(cfg.firstPct, an.weather && an.weather.tier, pro); // 폭풍 비중 줄임(켜져 있으면)
  const w = await S.client.wallet();
  const atrMode = cfg.exit === 'atr' && an.atr > 0;
  let plan;
  if (atrMode) {
    // 손절 나면 잔고의 riskPct%만 잃도록 수량을 정함(증거금은 사용 가능 잔고의 50%까지) — 백테스트와 같은 식
    const want = (w.available * cfg.riskPct / 100) / (cfg.slAtr * an.atr);
    const pctFor = Math.min(50, ((want * px) / lev / Math.max(1e-9, w.available)) * 100);
    plan = entryPlan({ available: w.available, price: px, lev, pct: pctFor, inst });
  } else plan = entryPlan({ available: w.available, price: px, lev, pct, inst });
  if (plan.tooSmall) { log('err', sym, `${short(sym)} 잔고가 적어 최소 주문 수량(${plan.minQty})을 못 맞춰요`); return; }
  await S.client.setLeverage(sym, lev);
  const ex = atrMode ? atrExits(px, side, an.atr, cfg) : null;
  const tp = roundStep(ex ? ex.tp : tpPrice(px, side, lev, cfg.tpPct), inst.tick);
  const sl0 = ex ? roundStep(ex.sl, inst.tick) : cfg.slPct > 0 ? roundStep(fixedSlPrice(px, side, lev, cfg.slPct), inst.tick) : undefined;
  const web = webStart(sym, plan, px, sl0 ? Math.abs(px - Number(sl0)) : (an.atr > 0 ? an.atr * 1.5 : 0), inst);
  await S.client.marketOrder({ symbol: sym, side: side === 'long' ? 'Buy' : 'Sell', qty: roundStep(web ? web.slice : plan.qty, inst.step), tp, sl: sl0, linkId: `gd-${Date.now()}` });
  S.run.trades[sym] = { side, stage: 1, openedAt: Date.now(), lev, src, ...(ex ? { tp: Number(tp), sl: Number(sl0) } : {}), ...(web ? { web } : {}) };
  if (web) webCount();
  if (meta && S.run.ovote) delete S.run.ovote[sym]; // 진입했으니 연속 판정은 처음부터
  await saveRun();
  await tagTrade(sym, src, meta || (an && an.signal ? { side, strength: an.signal.strength } : null));
  log('open', sym, `${(S.settings.auto.source || 'rule') === 'both' ? `[${SRC_NAME[src]}] ` : ''}${short(sym)} ${side === 'long' ? '롱' : '숏'} 1차 진입 · ${lev}배 · 증거금 ${webMargin(plan, web, px, lev)}${pct < cfg.firstPct ? `(폭풍이라 ${pro.stormFirstCut}% 줄임)` : ''} · 익절 ${tp}${sl0 ? ` · 손절 ${sl0}` : ''}`);
  await refreshFn();
  const p = posOf(sym);
  if (p && !ex && cfg.autoSl && cfg.slAfterStage <= 1) await placeSl(sym, p, inst, 1);
}

async function manage(sym, pos, t, an, cfg) {
  const inst = await S.market.instrument(sym);
  // ATR 방식으로 연 매매: 물타기 없음, 걸어 둔 익절·손절이 빠졌으면 다시 걸기만
  if (t.sl) {
    if ((!pos.sl || !pos.tp) && !(await setExits(sym, pos, { tp: t.tp, sl: t.sl }))) log('sl', sym, `${short(sym)} 익절 ${t.tp} · 손절 ${t.sl} 다시 걸었어요`);
    return;
  }
  const due = dcaDue(pos, t.stage, an, cfg);
  if (due && (!t.lastAddAt || Date.now() - t.lastAddAt > 4 * 60e3)) {
    const w = await S.client.wallet();
    const tk = S.tickers[sym];
    const plan = entryPlan({ available: w.available * 0.95, price: (tk && tk.last) || an.price, lev: pos.lev, pct: due.sizePct, inst });
    if (plan.tooSmall) {
      log('err', sym, `${short(sym)} ${due.stage}차 추가 진입할 잔고가 부족해요`);
      t.stage = due.stage; // 다음 단계로 넘김(같은 단계 반복 시도 방지)
    } else {
      await S.client.marketOrder({ symbol: sym, side: pos.side === 'long' ? 'Buy' : 'Sell', qty: roundStep(plan.qty, inst.step) });
      t.stage = due.stage;
      log('add', sym, `${short(sym)} ${due.stage}차 추가 진입 — ${due.why} · 증거금 ${plan.used.toFixed(2)} ${unit()}`);
    }
    t.lastAddAt = Date.now();
    await saveRun();
    await refreshFn();
    const p = posOf(sym);
    if (p) {
      const tp = roundStep(tpPrice(p.avg, p.side, p.lev, cfg.tpPct), inst.tick);
      if (!(await setExits(sym, p, { tp })) && (cfg.slPct > 0 || (cfg.autoSl && t.stage >= cfg.slAfterStage))) await placeSl(sym, p, inst, t.stage);
    }
    return;
  }
  // 손절이 빠져 있으면 다시 걸기
  if (!pos.sl && (cfg.slPct > 0 || (cfg.autoSl && t.stage >= cfg.slAfterStage))) await placeSl(sym, pos, inst, t.stage);
}

// 익절·손절 걸기 — 실전 바이비트는 이미 지난 가격(롱 익절이 지금 가격 아래 등)을 10001로 거절해요.
// 모의는 그런 익절·손절을 다음 가격에 바로 닫으니, 실전도 똑같이 시장가로 바로 닫음. 닫았으면 true
export async function setExits(sym, pos, tpsl) {
  if (S.client.env !== 'paper' && pos) {
    const tk = S.tickers[sym];
    const px = Number((tk && tk.last) || pos.mark) || 0;
    const long = pos.side === 'long';
    const tp = Number(tpsl.tp) || 0;
    const sl = Number(tpsl.sl) || 0;
    const hit = !(px > 0) ? null
      : tp > 0 && (long ? tp <= px : tp >= px) ? ['익절', tp]
        : sl > 0 && (long ? sl >= px : sl <= px) ? ['손절', sl] : null;
    if (hit) {
      const inst = await S.market.instrument(sym);
      await S.client.marketOrder({ symbol: sym, side: long ? 'Sell' : 'Buy', qty: roundStep(pos.size, inst.step), reduceOnly: true });
      log('close', sym, `${short(sym)} ${hit[0]} 가격 ${hit[1]}을 이미 지나서 바로 닫았어요(지금 ${px} · 모의와 같게)`);
      await refreshFn();
      return true;
    }
  }
  await S.client.setTpSl(sym, tpsl);
  return false;
}

// 손절가 정하기: ① 설정한 손절 %(증거금 대비) ② 자동 손절(정한 차수 뒤, 청산가까지 거리의 %)
// 둘 다 해당되면 평단에 더 가까운 쪽(더 빨리 끊는 쪽)을 씀. 평단이 바뀌면(물타기) 다시 계산.
async function placeSl(sym, p, inst, stage) {
  const cfg = S.settings.auto;
  const long = p.side === 'long';
  const cands = [];
  if (cfg.slPct > 0) cands.push({ v: fixedSlPrice(p.avg, p.side, p.lev, cfg.slPct), why: `증거금 대비 -${cfg.slPct}%` });
  if (cfg.autoSl && stage >= cfg.slAfterStage) {
    if (p.liq) cands.push({ v: autoSlPrice(p.avg, p.liq, cfg.slDistPct), why: `청산가까지 거리의 ${cfg.slDistPct}%` });
    else if (!cands.length) { log('err', sym, `${short(sym)} 청산가를 몰라 자동 손절을 못 걸었어요`); return; }
  }
  if (!cands.length) return;
  const best = cands.reduce((a, b) => ((long ? b.v > a.v : b.v < a.v) ? b : a));
  const sl = roundStep(best.v, inst.tick);
  if (await setExits(sym, p, { sl })) return;
  log('sl', sym, `${short(sym)} 손절 ${sl} (${best.why})`);
}

// 앱을 나갔다 돌아왔을 때(또는 다시 불러왔을 때) 그사이 놓친 5분봉 판단을 한 번 따라잡음
export function catchUp() {
  if (!active || !S.run || !S.run.on) return;
  S.run.symbols.forEach((sym) => serial(sym, () => step(sym, dueSources(undefined))));
}

export const running = () => !!(S.run && S.run.on);
