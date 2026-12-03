// 매매 규칙 — 진입 신호(RSI 반등 + 볼린저 밴드 터치), 추세 강약, 2~4차 추가 진입, 익절·자동 손절, 시장 날씨
import { rsi, bb, ema, atr } from './ind.js';

export const COINS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'];
export const short = (s) => s.replace(/USDT$/, '');

export const DEFAULTS = Object.freeze({
  auto: {
    tf: '5',         // 오토 모드가 판단하는 봉: '5' | '15'
    source: 'rule',  // 'rule' = RSI+밴드 진입 규칙, 'office' = 사무실 회의 판정
    follow: 'paper', // 회의 판정이 롱/숏이면 바로 자동 진입: 'off' | 'paper'(모의만) | 'all'(모의+실전)
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
    maxSymbols: 3,
    lev: 20,          // 배율
    firstPct: 10,     // 1차 진입 증거금 = 사용 가능 잔고의 %
    tpPct: 10,        // 익절 = 증거금 대비 수익률(ROE) %
    slPct: 0,         // 손절 = 증거금 대비 손실률(ROE) %, 0 = 안 씀(아래 '자동 손절'만)
    maxTrades: 20,    // 이번 실행에서 최대 몇 번 매매
    hours: 12,        // 몇 시간 동안 돌릴지
    skipWeak: false,  // 추세 반대(약한) 신호 건너뛰기
    autoSl: true,     // 자동 손절
    slAfterStage: 4,  // 몇 차 진입 뒤부터 손절을 걸지
    slDistPct: 90,    // 평단 → 청산가 거리의 몇 % 지점에 손절
    rsiLow: 30,
    rsiHigh: 70,
    maxMovePct: 1,    // 신호 뒤 가격이 이만큼 넘게 움직였으면 진입하지 않음
    dca: [
      { stage: 2, lossPct: 25, cond: 'rsi', forcePct: 40, sizePct: 15 },
      { stage: 3, lossPct: 40, cond: 'bb', forcePct: 60, sizePct: 33 },
      { stage: 4, lossPct: 60, cond: 'bb', forcePct: 80, sizePct: 50 },
    ],
  },
  pro: {
    on: false,
    levByWeather: { clear: 25, cloudy: 20, storm: 10 },
    stormFirstCut: 30, // 폭풍이면 1차 진입 비중을 이만큼(%) 줄임
  },
});

export function merge(saved) {
  const d = structuredClone(DEFAULTS);
  if (!saved) return d;
  return {
    auto: { ...d.auto, ...(saved.auto || {}), dca: (saved.auto && Array.isArray(saved.auto.dca) && saved.auto.dca.length === 3) ? saved.auto.dca : d.auto.dca },
    pro: { ...d.pro, ...(saved.pro || {}), levByWeather: { ...d.pro.levByWeather, ...((saved.pro || {}).levByWeather || {}) } },
  };
}

// bars: 닫힌 봉만(오래된 → 최신) — 5분봉 또는 15분봉
export function analyze(bars, cfg = DEFAULTS.auto) {
  if (!bars || bars.length < 60) return null;
  const c = bars.map((b) => b.c);
  const r = rsi(c, 14);
  const band = bb(c, 20, 2);
  const band25 = bb(c, 20, 2.5);
  const e200 = ema(c, Math.min(200, bars.length - 1));
  const i = bars.length - 1;
  const last = bars[i];
  const trendUp = c[i] > e200[i];
  let signal = null;
  // 롱: RSI가 과매도에서 위로 돌아섬 + 최근 3봉 안에 아래 밴드 터치
  const touchedLo = [0, 1, 2].some((k) => bars[i - k].l <= band.lo[i - k]);
  const touchedUp = [0, 1, 2].some((k) => bars[i - k].h >= band.up[i - k]);
  if (r[i - 1] < cfg.rsiLow && r[i] >= cfg.rsiLow && touchedLo) {
    signal = { side: 'long', strength: trendUp ? 'strong' : 'weak' };
  } else if (r[i - 1] > cfg.rsiHigh && r[i] <= cfg.rsiHigh && touchedUp) {
    signal = { side: 'short', strength: trendUp ? 'weak' : 'strong' };
  }
  if (signal) Object.assign(signal, { price: last.c, at: last.t, rsi: r[i] });
  return {
    t: last.t,
    price: last.c,
    rsi: r[i],
    bbUp: band.up[i],
    bbLo: band.lo[i],
    bbMid: band.mid[i],
    bb25Up: band25.up[i],
    bb25Lo: band25.lo[i],
    ema200: e200[i],
    trend: trendUp ? 'up' : 'down',
    signal,
    weather: weather(bars),
  };
}

// 시장 날씨: ATR/가격(변동성)이 최근 이력에서 어느 위치인지 — 맑음(<50%) · 흐림(50~80%) · 폭풍(>80%)
export function weather(bars) {
  if (!bars || bars.length < 60) return { tier: 'cloudy', pctile: null };
  const a = atr(bars, 14);
  const v = a.map((x, i) => x / bars[i].c).filter((x) => Number.isFinite(x));
  const cur = v[v.length - 1];
  const sorted = [...v].sort((x, y) => x - y);
  let lo = 0;
  while (lo < sorted.length && sorted[lo] < cur) lo += 1;
  const p = lo / sorted.length;
  return { tier: p < 0.5 ? 'clear' : p < 0.8 ? 'cloudy' : 'storm', pctile: p, vol: cur };
}

export const WEATHER = {
  clear: { icon: '☀️', name: '맑음', desc: '변동성 낮음' },
  cloudy: { icon: '⛅', name: '흐림', desc: '변동성 보통' },
  storm: { icon: '⛈️', name: '폭풍', desc: '변동성 큼' },
};

// 진입 크기
export function entryPlan({ available, price, lev, pct, inst }) {
  const margin = available * pct / 100;
  const raw = (margin * lev) / price;
  const step = Number(inst.step);
  let qty = Math.floor(raw / step + 1e-9) * step;
  const minQty = Math.max(inst.minQty, Math.ceil((inst.minNotional / price) / step - 1e-9) * step);
  const tooSmall = qty < minQty;
  if (qty > inst.maxQty) qty = Math.floor(inst.maxQty / step) * step;
  return { margin, qty, minQty, tooSmall, notional: qty * price };
}

export function tpPrice(avg, side, lev, tpPct) {
  const move = tpPct / 100 / lev;
  return side === 'long' ? avg * (1 + move) : avg * (1 - move);
}

// 증거금 대비 손실률로 정한 손절가
export function fixedSlPrice(avg, side, lev, slPct) {
  const move = slPct / 100 / lev;
  return side === 'long' ? avg * (1 - move) : avg * (1 + move);
}

export function autoSlPrice(avg, liq, distPct) {
  if (!liq || !avg) return 0;
  return avg + (liq - avg) * (distPct / 100);
}

// 증거금 대비 손실률(%) — 양수 = 손실
export function lossPct(pos) {
  if (!pos || !pos.im) return 0;
  return Math.max(0, (-pos.upl / pos.im) * 100);
}

// 다음 추가 진입이 필요한가
export function dcaDue(pos, stageDone, a, cfg) {
  const next = cfg.dca.find((d) => d.stage === stageDone + 1);
  if (!next || !a) return null;
  const loss = lossPct(pos);
  if (loss >= next.forcePct) return { ...next, why: `손실 ${loss.toFixed(0)}% — 강제 추가` };
  if (loss < next.lossPct) return null;
  const long = pos.side === 'long';
  const ok = next.cond === 'rsi'
    ? (long ? a.rsi < 35 : a.rsi > 65)
    : (long ? a.price < a.bb25Lo : a.price > a.bb25Up);
  return ok ? { ...next, why: `손실 ${loss.toFixed(0)}% + ${next.cond === 'rsi' ? 'RSI' : '밴드 이탈'}` } : null;
}

// 사무실 직원 말풍선
export function staffLines(sym, a) {
  if (!a) return { chart: `${short(sym)} 데이터 모으는 중…`, risk: '', trend: '' };
  const w = WEATHER[a.weather.tier];
  const rsiTxt = a.rsi < 30 ? '과매도 구간' : a.rsi > 70 ? '과매수 구간' : a.rsi < 45 ? '약간 눌림' : a.rsi > 55 ? '약간 강세' : '중립';
  const pos = a.price < a.bbLo ? '밴드 아래로 이탈' : a.price > a.bbUp ? '밴드 위로 돌파' : a.price < a.bbMid ? '밴드 중간선 아래' : '밴드 중간선 위';
  return {
    chart: `${short(sym)} RSI ${a.rsi.toFixed(0)} · ${rsiTxt}`,
    trend: `${short(sym)} ${a.trend === 'up' ? '장기선 위 — 상승 흐름' : '장기선 아래 — 하락 흐름'}, ${pos}`,
    risk: `${short(sym)} 날씨 ${w.icon} ${w.name} — ${w.desc}`,
    signal: a.signal ? `${short(sym)} ${a.signal.side === 'long' ? '롱' : '숏'} 신호! (${a.signal.strength === 'strong' ? '강함' : '약함'})` : null,
  };
}
