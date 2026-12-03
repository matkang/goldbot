// 오토 모드 — 이 앱 화면이 켜져 있는 동안 5분봉이 닫힐 때마다 판단한다.
// 이 앱이 연 매매만 관리한다(직접 연 포지션은 건드리지 않음). 한 기기에서 탭 하나만 돌도록 Web Locks로 잠근다.
import { S, emit, log, saveRun, posOf, unit } from './state.js';
import { explain, roundStep } from './bybit.js';
import { analyze, entryPlan, tpPrice, autoSlPrice, fixedSlPrice, dcaDue, short, needsHtf, htfTrend, atrExits } from './strategy.js';

let refreshFn = async () => {};
let meetingFn = null;
let barsFn = null; // 15분봉 오토용: 닫힌 봉을 새로 받아오는 함수
let lockRelease = null;
let wake = null;
const chains = {};
let timer = null;
let active = true; // 기기 연동에서 '보기 기기'면 false — 판단·주문을 하지 않음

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

export function init({ refresh, meetingFor, barsFor }) {
  refreshFn = refresh;
  barsFn = barsFor || null;
  meetingFn = meetingFor || null;
  if (S.run && S.run.on && active) resume();
}

function serial(sym, fn) {
  chains[sym] = (chains[sym] || Promise.resolve()).then(fn).catch((e) => log('err', sym, explain(e)));
  return chains[sym];
}

async function grabLock() {
  if (!navigator.locks) return true;
  return new Promise((resolve) => {
    navigator.locks.request('bytedesk-engine', { ifAvailable: true }, (lock) => {
      if (!lock) { resolve(false); return undefined; }
      resolve(true);
      return new Promise((rel) => { lockRelease = rel; });
    });
  });
}

async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => { wake = null; });
    }
  } catch { /* 지원 안 함 */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.run && S.run.on && !wake) keepAwake();
});

export async function start(opts) {
  if (!S.client) throw new Error('먼저 바이비트 키를 연결하세요');
  if (!(await grabLock())) throw new Error('다른 탭에서 이미 오토 모드가 돌고 있어요');
  const a = S.settings.auto;
  // 이전 오토가 열어 둔 포지션이 아직 있으면 이어서 관리(재시작해도 관리가 끊기지 않게)
  const carried = {};
  if (S.run && S.run.trades && S.run.env === S.client.env) {
    try { await refreshFn(); } catch { /* 무시 */ }
    for (const [sym, t] of Object.entries(S.run.trades)) if (posOf(sym)) carried[sym] = t;
  }
  S.run = {
    on: true,
    startedAt: Date.now(),
    until: Date.now() + (opts.hours ?? a.hours) * 3600e3,
    maxTrades: opts.maxTrades ?? a.maxTrades,
    symbols: (opts.symbols || a.symbols).slice(0, a.maxSymbols),
    count: 0,
    trades: carried, // sym → { side, stage, openedAt, lastAddAt }
    env: S.client.env,
  };
  // 이미 열려 있는 포지션은 내 매매가 아님 — 건드리지 않음
  await saveRun();
  await keepAwake();
  log('info', null, `오토 모드 시작 — ${S.run.symbols.map(short).join('·')}, 최대 ${S.run.maxTrades}회, ${opts.hours ?? a.hours}시간${Object.keys(carried).length ? ` · 이전 오토 포지션 ${Object.keys(carried).map(short).join('·')} 이어서 관리` : ''}`);
  loop();
}

async function resume() {
  if (!active) return;
  if (!S.client || (S.run.env && S.run.env !== S.client.env)) { await stop('모의/실전이 바뀌어 멈춤'); return; }
  if (!(await grabLock())) return;
  if (Date.now() > S.run.until) { await stop('시간 끝'); return; }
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
  if (!active || !S.run || !S.run.on) return;
  try { await refreshFn(); } catch { /* 다음에 */ }
  for (const sym of Object.keys(S.run.trades)) {
    if (!posOf(sym)) await serial(sym, () => finish(sym));
  }
  const busy = Object.keys(S.run.trades).length;
  if (Date.now() > S.run.until && !busy) await stop('정한 시간이 끝남');
  else if (S.run.count >= S.run.maxTrades && !busy) await stop('정한 횟수를 다 함');
}

const GRACE = 30e3; // 진입 직후 30초는 거래소가 포지션을 늦게 보여줘도 '끝남'으로 보지 않음
async function finish(sym) {
  const t = S.run.trades[sym];
  if (!t) return; // 이미 정리됨(중복 처리 방지)
  if (Date.now() - (t.lastAddAt || t.openedAt) < GRACE) return;
  try { await refreshFn(); } catch { /* 무시 */ }
  if (posOf(sym)) return; // 다시 보니 아직 있음
  delete S.run.trades[sym];
  S.run.count += 1;
  await saveRun();
  let pnlTxt = '';
  try {
    const list = await S.client.closedPnl(10);
    const c = list.find((x) => x.symbol === sym && x.at >= t.openedAt - 5000);
    if (c) pnlTxt = ` · 손익 ${c.pnl >= 0 ? '+' : ''}${c.pnl.toFixed(2)} ${unit()}`;
  } catch { /* 무시 */ }
  log('close', sym, `${short(sym)} ${t.side === 'long' ? '롱' : '숏'} 종료 (${t.stage}차까지)${pnlTxt} — ${S.run.count}/${S.run.maxTrades}회`);
}

// 5분봉이 닫힐 때 app.js가 부른다
export function onBarClose(sym, barT) {
  if (!active || !S.run || !S.run.on || !S.run.symbols.includes(sym)) return;
  // 15분봉 오토: 5분봉 세 개가 닫혀 15분봉이 닫힐 때만 판단
  const tfMs = { 5: 300e3, 15: 900e3, 60: 3600e3 }[S.settings.auto.tf || '5'] || 300e3;
  if (tfMs > 300e3 && barT !== undefined && (barT + 300e3) % tfMs !== 0) return; // 큰 봉이 닫힐 때만
  serial(sym, () => step(sym));
}

function levFor(sym) {
  const a = S.settings.auto;
  const pro = S.settings.pro;
  const an = S.analysis[sym];
  if (pro.on && an) return pro.levByWeather[an.weather.tier] || a.lev;
  return a.lev;
}

async function step(sym) {
  if (!S.run.on) return;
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

  if (t && pos) { await manage(sym, pos, t, an, cfg); return; }
  if (t && !pos) { await finish(sym); return; }
  if (pos) return; // 직접 연 포지션 — 건드리지 않음

  // 새 진입 — 같은 5분봉으로는 한 번만 판단(앱 복귀 따라잡기·중복 호출에 같은 신호로 두 번 들어가지 않게)
  if (Date.now() > S.run.until || S.run.count + Object.keys(S.run.trades).length >= S.run.maxTrades) return;
  S.run.seen = S.run.seen || {};
  if (S.run.seen[sym] === an.t) return;
  S.run.seen[sym] = an.t;
  await saveRun();
  let sig = an.signal;
  if (cfg.source === 'office' && meetingFn) {
    const m = await meetingFn(sym);
    sig = m && m.final !== 'flat' ? { side: m.final, strength: m.conf >= 75 ? 'strong' : 'weak', price: an.price } : null;
    if (m && m.final !== 'flat') log('signal', sym, `[회의] ${short(sym)} ${m.summary} (확신도 ${m.conf}%)`);
  }
  if (!sig) return;
  if (cfg.skipWeak && sig.strength === 'weak') { log('info', sym, `${short(sym)} 약한 신호 건너뜀`); return; }
  const tk = S.tickers[sym];
  const nowPx = tk && tk.last ? tk.last : sig.price;
  if (Math.abs(nowPx / sig.price - 1) * 100 > cfg.maxMovePct) { log('info', sym, `${short(sym)} 신호 뒤 가격이 너무 움직여 건너뜀`); return; }
  await open(sym, sig.side, an, nowPx);
}

async function open(sym, side, an, px) {
  const cfg = S.settings.auto;
  const pro = S.settings.pro;
  const inst = await S.market.instrument(sym);
  const lev = Math.min(levFor(sym), inst.maxLev);
  let pct = cfg.firstPct;
  if (pro.on && an.weather.tier === 'storm') pct *= (1 - pro.stormFirstCut / 100);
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
  await S.client.marketOrder({ symbol: sym, side: side === 'long' ? 'Buy' : 'Sell', qty: roundStep(plan.qty, inst.step), tp, sl: sl0, linkId: `bd-${Date.now()}` });
  S.run.trades[sym] = { side, stage: 1, openedAt: Date.now(), lev, ...(ex ? { tp: Number(tp), sl: Number(sl0) } : {}) };
  await saveRun();
  log('open', sym, `${short(sym)} ${side === 'long' ? '롱' : '숏'} 1차 진입 · ${lev}배 · 증거금 ${plan.margin.toFixed(2)} ${unit()} · 익절 ${tp}${sl0 ? ` · 손절 ${sl0}` : ''}`);
  await refreshFn();
  const p = posOf(sym);
  if (p && !ex && cfg.autoSl && cfg.slAfterStage <= 1) await placeSl(sym, p, inst, 1);
}

async function manage(sym, pos, t, an, cfg) {
  const inst = await S.market.instrument(sym);
  // ATR 방식으로 연 매매: 물타기 없음, 걸어 둔 익절·손절이 빠졌으면 다시 걸기만
  if (t.sl) {
    if (!pos.sl || !pos.tp) { await S.client.setTpSl(sym, { tp: t.tp, sl: t.sl }); log('sl', sym, `${short(sym)} 익절 ${t.tp} · 손절 ${t.sl} 다시 걸었어요`); }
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
      log('add', sym, `${short(sym)} ${due.stage}차 추가 진입 — ${due.why} · 증거금 ${plan.margin.toFixed(2)} ${unit()}`);
    }
    t.lastAddAt = Date.now();
    await saveRun();
    await refreshFn();
    const p = posOf(sym);
    if (p) {
      const tp = roundStep(tpPrice(p.avg, p.side, p.lev, cfg.tpPct), inst.tick);
      await S.client.setTpSl(sym, { tp });
      if (cfg.slPct > 0 || (cfg.autoSl && t.stage >= cfg.slAfterStage)) await placeSl(sym, p, inst, t.stage);
    }
    return;
  }
  // 손절이 빠져 있으면 다시 걸기
  if (!pos.sl && (cfg.slPct > 0 || (cfg.autoSl && t.stage >= cfg.slAfterStage))) await placeSl(sym, pos, inst, t.stage);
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
  await S.client.setTpSl(sym, { sl });
  log('sl', sym, `${short(sym)} 손절 ${sl} (${best.why})`);
}

// 앱을 나갔다 돌아왔을 때(또는 다시 불러왔을 때) 그사이 놓친 5분봉 판단을 한 번 따라잡음
export function catchUp() {
  if (!active || !S.run || !S.run.on) return;
  S.run.symbols.forEach((sym) => serial(sym, () => step(sym)));
}

export const running = () => !!(S.run && S.run.on);
