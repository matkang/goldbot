// 오토 모드 — 이 앱 화면이 켜져 있는 동안 5분봉이 닫힐 때마다 판단한다.
// 이 앱이 연 매매만 관리한다(직접 연 포지션은 건드리지 않음). 한 기기에서 탭 하나만 돌도록 Web Locks로 잠근다.
import { S, emit, log, saveRun, posOf, unit } from './state.js';
import { explain, roundStep } from './bybit.js';
import { analyze, entryPlan, tpPrice, autoSlPrice, dcaDue, short } from './strategy.js';

let refreshFn = async () => {};
let meetingFn = null;
let lockRelease = null;
let wake = null;
const chains = {};
let timer = null;

export function init({ refresh, meetingFor }) {
  refreshFn = refresh;
  meetingFn = meetingFor || null;
  if (S.run && S.run.on) resume();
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
  S.run = {
    on: true,
    startedAt: Date.now(),
    until: Date.now() + (opts.hours ?? a.hours) * 3600e3,
    maxTrades: opts.maxTrades ?? a.maxTrades,
    symbols: (opts.symbols || a.symbols).slice(0, a.maxSymbols),
    count: 0,
    trades: {}, // sym → { side, stage, openedAt, lastAddAt }
    env: S.client.env,
  };
  // 이미 열려 있는 포지션은 내 매매가 아님 — 건드리지 않음
  await saveRun();
  await keepAwake();
  log('info', null, `오토 모드 시작 — ${S.run.symbols.map(short).join('·')}, 최대 ${S.run.maxTrades}회, ${opts.hours ?? a.hours}시간`);
  loop();
}

async function resume() {
  if (!S.client || (S.run.env && S.run.env !== S.client.env)) { await stop('모의/실전이 바뀌어 멈춤'); return; }
  if (!(await grabLock())) return;
  if (Date.now() > S.run.until) { await stop('시간 끝'); return; }
  await keepAwake();
  log('info', null, '오토 모드 이어서 실행');
  loop();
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
  if (!S.run || !S.run.on) return;
  try { await refreshFn(); } catch { /* 다음에 */ }
  for (const sym of Object.keys(S.run.trades)) {
    if (!posOf(sym)) await finish(sym);
  }
  const busy = Object.keys(S.run.trades).length;
  if (Date.now() > S.run.until && !busy) await stop('정한 시간이 끝남');
  else if (S.run.count >= S.run.maxTrades && !busy) await stop('정한 횟수를 다 함');
}

async function finish(sym) {
  const t = S.run.trades[sym];
  delete S.run.trades[sym];
  S.run.count += 1;
  await saveRun();
  let pnlTxt = '';
  try {
    const list = await S.client.closedPnl(10);
    const c = list.find((x) => x.symbol === sym && x.at >= t.openedAt);
    if (c) pnlTxt = ` · 손익 ${c.pnl >= 0 ? '+' : ''}${c.pnl.toFixed(2)} ${unit()}`;
  } catch { /* 무시 */ }
  log('close', sym, `${short(sym)} ${t.side === 'long' ? '롱' : '숏'} 종료 (${t.stage}차까지)${pnlTxt} — ${S.run.count}/${S.run.maxTrades}회`);
}

// 5분봉이 닫힐 때 app.js가 부른다
export function onBarClose(sym) {
  if (!S.run || !S.run.on || !S.run.symbols.includes(sym)) return;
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
  const an = analyze(S.bars[sym], cfg);
  if (!an) return;
  await refreshFn();
  const pos = posOf(sym);
  const t = S.run.trades[sym];

  if (t && pos) { await manage(sym, pos, t, an, cfg); return; }
  if (t && !pos) { await finish(sym); return; }
  if (pos) return; // 직접 연 포지션 — 건드리지 않음

  // 새 진입
  if (Date.now() > S.run.until || S.run.count + Object.keys(S.run.trades).length >= S.run.maxTrades) return;
  let sig = an.signal;
  if (cfg.source === 'office' && meetingFn) {
    const m = await meetingFn(sym);
    sig = m && m.final !== 'flat' ? { side: m.final, strength: m.conf >= 75 ? 'strong' : 'weak', price: an.price } : null;
    if (m) log('signal', sym, `[회의] ${short(sym)} ${m.summary} (확신도 ${m.conf}%)`);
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
  const plan = entryPlan({ available: w.available, price: px, lev, pct, inst });
  if (plan.tooSmall) { log('err', sym, `${short(sym)} 잔고가 적어 최소 주문 수량(${plan.minQty})을 못 맞춰요`); return; }
  await S.client.setLeverage(sym, lev);
  const tp = roundStep(tpPrice(px, side, lev, cfg.tpPct), inst.tick);
  await S.client.marketOrder({ symbol: sym, side: side === 'long' ? 'Buy' : 'Sell', qty: roundStep(plan.qty, inst.step), tp, linkId: `bd-${Date.now()}` });
  S.run.trades[sym] = { side, stage: 1, openedAt: Date.now() - 2000, lev };
  await saveRun();
  log('open', sym, `${short(sym)} ${side === 'long' ? '롱' : '숏'} 1차 진입 · ${lev}배 · 증거금 ${plan.margin.toFixed(2)} ${unit()} · 익절 ${tp}`);
  await refreshFn();
  const p = posOf(sym);
  if (p && cfg.autoSl && cfg.slAfterStage <= 1) await placeSl(sym, p, inst);
}

async function manage(sym, pos, t, an, cfg) {
  const inst = await S.market.instrument(sym);
  const due = dcaDue(pos, t.stage, an, cfg);
  if (due && (!t.lastAddAt || Date.now() - t.lastAddAt > 4 * 60e3)) {
    const w = await S.client.wallet();
    const plan = entryPlan({ available: w.available * 0.95, price: an.price, lev: pos.lev, pct: due.sizePct, inst });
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
      if (cfg.autoSl && t.stage >= cfg.slAfterStage) await placeSl(sym, p, inst);
    }
    return;
  }
  // 손절이 빠져 있으면 다시 걸기
  if (cfg.autoSl && t.stage >= cfg.slAfterStage && !pos.sl) await placeSl(sym, pos, inst);
}

async function placeSl(sym, p, inst) {
  const cfg = S.settings.auto;
  if (!p.liq) { log('err', sym, `${short(sym)} 청산가를 몰라 자동 손절을 못 걸었어요`); return; }
  const sl = roundStep(autoSlPrice(p.avg, p.liq, cfg.slDistPct), inst.tick);
  await S.client.setTpSl(sym, { sl });
  log('sl', sym, `${short(sym)} 자동 손절 ${sl} (청산가 ${p.liq}까지 거리의 ${cfg.slDistPct}%)`);
}

export const running = () => !!(S.run && S.run.on);
