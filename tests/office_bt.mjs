// 회의 판정 백테스트 — 과거 봉(tests/bt_data, office_bt_fetch.mjs로 받음)으로 js/analysis.js meeting()을 그대로 돌려
//   오토 회의 진입(확신도 65%↑ · 그 종목 15분 흐름 같은 방향)과 익절·손절(판정의 목표·무효화)을 흉내 내 승률·수익을 셈
//   여러 '바꿔 볼 규칙'(VARIANTS)을 같은 데이터로 비교. 사용: node office_bt.mjs [변형이름...]
//   골드데스크: 이름에 'BTC'가 들어간 변형·BTCSPLIT은 바이트데스크에서 온 이름 그대로 — 여기선 '그 종목 자기 15분 흐름'을 뜻함
//   시장 쉬는 시간(주말·매일 1시간)엔 진입 안 함(앱과 같음) · 변형에 anyHours: true면 쉬는 시간에도 진입
import { readFileSync, readdirSync } from 'node:fs';
import { meeting } from '../js/analysis.js';
import { DEFAULTS, marketTrend, htfTrend, weather, marketClosed } from '../js/strategy.js';
import { ema, rsi, atr, bb } from '../js/ind.js';

const DIR = new URL('./bt_data/', import.meta.url);
const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
const D = Object.fromEntries(files.map((f) => { const j = JSON.parse(readFileSync(new URL(f, DIR))); return [j.sym, j]; }));
const LEV = Number(process.env.LEV || 20); // 배율(형 설정 30배로 보려면 LEV=30)
const FEE = process.env.FEE != null ? Number(process.env.FEE) : 0.055 * 2; // 시장가 수수료 왕복(%, 명목 기준)
const cfg = { ...DEFAULTS.auto, lev: LEV };

// 시각 T까지 닫힌 봉 n개
function upto(bars, ms, T, n, from) {
  let i = from.i;
  while (i + 1 < bars.length && bars[i + 1].t + ms <= T) i++;
  from.i = i;
  if (i < 0 || bars[i].t + ms > T) return [];
  return bars.slice(Math.max(0, i - n + 1), i + 1);
}
const before = (arr, T, n) => { let k = arr.length - 1; while (k >= 0 && arr[k].t > T) k--; return arr.slice(Math.max(0, k - n + 1), k + 1); };

// ── 판정 미리 계산(심볼·5분봉마다 한 번) ──
function verdicts(sym) {
  const d = D[sym];
  const p15 = { i: -1 }, p60 = { i: -1 }, pb = { i: -1 };
  const out = [];
  for (let i = 300; i < d.k5.length; i++) {
    const T = d.k5[i].t + 300e3; // 이 5분봉이 닫힌 때
    const b5 = d.k5.slice(i - 299, i + 1);
    const b15 = upto(d.k15, 900e3, T, 299, p15);
    const b60 = upto(d.k60, 3600e3, T, 299, p60);
    const day = d.k5.slice(Math.max(0, i - 287), i + 1);
    const px = d.k5[i].c;
    const fr = before(d.fr, T, 1)[0];
    const ticker = {
      last: px, funding: fr ? fr.rate : NaN,
      high24: Math.max(...day.map((b) => b.h)), low24: Math.min(...day.map((b) => b.l)),
      pct: (px / day[0].o - 1) * 100, turnover: day.reduce((a, b) => a + (b.to || 0), 0),
    };
    const m = meeting(sym, { b5, b15, b60, oi: before(d.oi, T, 25), ratio: before(d.ls, T, 24), fng: null, ticker }, cfg);
    if (!m) continue;
    const bt15 = b15; // 흐름 맞추기 = 그 종목 자기 15분봉(골드데스크: 금·은·원유는 따로 움직임)
    const c60 = b60.map((b) => b.c);
    const e20 = ema(c60, 20), e50 = ema(c60, 50);
    const j = c60.length - 1;
    const tags = Object.fromEntries(m.steps.filter((s) => ['tech', 'fund', 'issue', 'mood', 'safe'].includes(s.id)).map((s) => [s.id, s]));
    const dirTag = m.final === 'long' ? 'LONG' : 'SHORT';
    const agree = ['tech', 'fund', 'issue', 'mood'].filter((k) => tags[k] && tags[k].tag === dirTag).length;
    const r5 = rsi(b5.map((b) => b.c), 14);
    const c15 = b15.map((b) => b.c);
    const f20 = ema(c15, 20), f50 = ema(c15, 50);
    const q = c15.length - 1;
    const a15 = atr(b15, 14)[q];
    const a60 = atr(b60, 14)[j];
    const box = b15.slice(-21, -1);
    const c5 = b5.map((b) => b.c); const bd = bb(c5, 20, 2); const z = c5.length - 1;
    const r15 = rsi(c15, 14);
    out.push({
      t15: f20[q] > f50[q] && f20[q] > f20[q - 3] ? 'up' : f20[q] < f50[q] && f20[q] < f20[q - 3] ? 'down' : null,
      pb: (c5[z] - bd.lo[z]) / (bd.up[z] - bd.lo[z] || 1), rsi15: r15[q],
      a15, a60, hi20: Math.max(...box.map((b) => b.h)), lo20: Math.min(...box.map((b) => b.l)), c15: c15[q],
      h1s: e20[j] > e50[j] && e20[j] > e20[j - 3] ? 'up' : e20[j] < e50[j] && e20[j] < e20[j - 3] ? 'down' : null,
      i, T, m, px, mkt: marketTrend(bt15), tier: weather(b5).tier,
      h1: e20[j] > e50[j] ? 'up' : 'down',
      h200: htfTrend(b60),
      h1slope: (e20[j] - e20[j - 3]) / e20[j] * 100,
      agree, rsi: r5[r5.length - 1],
      worries: m.final === 'flat' ? 0 : (tags.safe && tags.safe.text.includes('특별한 위험') ? 0 : (tags.safe ? tags.safe.text.split('. ').filter(Boolean).length : 0)),
    });
  }
  return out;
}

// ── 매매 흉내: 한 코인에 포지션 하나, 판정 목표·무효화로 청산(같은 봉에 둘 다 닿으면 손절로 침) ──
function simulate(sym, vs, v) {
  const d = D[sym];
  const trades = [];
  let busyUntil = -1;
  const byI = {}; for (const y of vs) byI[y.i] = y;
  for (const x of vs) {
    if (x.i <= busyUntil) continue;
    const m = x.m;
    let side;
    if (v.side) { side = v.side(x); if (!side) continue; }
    else {
      if (m.final === 'flat' || !m.plan) continue;
      if (m.conf < (v.minConf ?? 65)) continue;
      side = m.final;
    }
    if (!v.anyHours && marketClosed(x.T)) continue; // 시장 쉬는 시간엔 앱처럼 새 진입 안 함(anyHours = 끔)
    if (!v.noBtc && x.mkt && ((x.mkt === 'up' && side === 'short') || (x.mkt === 'down' && side === 'long'))) continue; // 15분 흐름 반대
    if (v.filter && !v.filter(x, side)) continue;
    const entry = x.px;
    const slD = (v.sl60 ? v.sl60 * x.a60 : v.side || v.slAtr ? (v.slAtr || 1.5) * x.a15 : Math.abs(m.plan.sl - entry)) * (v.slMul || 1);
    const rr = v.rr ?? 2;
    const dir = side === 'long' ? 1 : -1;
    const sl = entry - dir * slD;
    const tp = entry + dir * slD * rr;
    let exit = null, k = x.i + 1;
    let curSl = sl, curTp = tp;
    const units = [entry];
    let votes = 0, lastAdd = x.i;
    const maxK = v.maxBars ? Math.min(d.k5.length - 1, x.i + v.maxBars) : d.k5.length - 1;
    for (; k <= maxK; k++) {
      const b = d.k5[k];
      const hitSl = side === 'long' ? b.l <= curSl : b.h >= curSl;
      const hitTp = side === 'long' ? b.h >= curTp : b.l <= curTp;
      if (hitSl) { exit = curSl; break; }
      if (hitTp) { exit = curTp; break; }
      // 앱처럼 추가 매수: 같은 방향 판정(확신도 75%↑)이 2번 연속 · 최대 3번 · 15분 간격 · 목표 60% 넘게 왔으면 안 함 · BTC 흐름 반대면 안 함
      if (v.adds && units.length - 1 < 3) {
        const y = byI[k];
        const ok = y && y.m.final === side && y.m.plan && y.m.conf >= 75;
        votes = ok ? votes + 1 : 0;
        if (ok && votes >= 2 && k - lastAdd >= (v.addSpeed && y.mkt === (side === 'long' ? 'up' : 'down') ? 2 : 3)) { // 속도 조절: 15분 흐름이 같은 방향이면 간격 절반(15분 → 10분, 5분봉 단위)
          const avg = units.reduce((a2, u) => a2 + u, 0) / units.length;
          const prog = (b.c - avg) / (curTp - avg);
          const btcBad = y.mkt && ((y.mkt === 'up' && side === 'short') || (y.mkt === 'down' && side === 'long'));
          if (prog < 0.6 && (v.noBtc || !btcBad)) { // noBtc = '15분 흐름과 같은 방향만' 끔
            units.push(b.c); lastAdd = k; votes = 0;
            const dd = Math.abs(y.m.plan.sl - y.m.plan.entry) / y.m.plan.entry;
            curSl = b.c * (1 - dir * dd); curTp = b.c * (1 + dir * dd * rr);
          }
        }
      }
    }
    if (v.web) { // 거미줄 진입은 따로 흉내(아래 webSim)
      const r = webSim(d, x, side, entry, sl, tp, slD, v.web);
      if (!r) break;
      const w0 = v.storm && x.tier === 'storm' ? 1 - v.storm / 100 : 1;
      trades.push({ sym, side, conf: m.conf, at: x.T, bars: r.k - x.i, movePct: r.movePct * w0, roe: r.movePct * w0 * LEV, w: r.fill * w0, gain: r.gain * w0, full: r.fill >= 0.999, tier: x.tier, slPct: slD / entry * 100, adds: 0 });
      busyUntil = r.k;
      continue;
    }
    if (exit == null) { if (!v.maxBars || k > d.k5.length - 1) break; exit = d.k5[maxK].c; k = maxK; } // 데이터 끝 = 버림, 시간 제한 = 종가 청산
    const w0 = v.storm && x.tier === 'storm' ? 1 - v.storm / 100 : 1; // 폭풍 비중 줄임: 이 거래 크기 비율
    const movePct = units.reduce((a2, u) => a2 + dir * (exit / u - 1) * 100 - FEE, 0) * w0;
    trades.push({ sym, side, conf: m.conf, at: x.T, bars: k - x.i, movePct, roe: movePct * LEV, w: w0, tier: x.tier, slPct: slD / entry * 100, adds: units.length - 1, mkt: x.mkt });
    busyUntil = k;
  }
  return trades;
}

// 거미줄 진입 흉내: 1차 크기를 n칸으로 나눠 첫 칸만 바로, 나머지는 손절 쪽으로 (손절 거리×span)를 n-1칸으로 나눈 가격에 닿을 때마다 한 칸씩.
//   5분 지난 뒤(다음 5분봉부터) 봉 종가가 평단보다 유리하면 남은 칸을 다 채움. 익절·손절 가격은 첫 진입 때 그대로.
//   같은 봉에 손절이 닿으면 손절 위 칸을 다 채운 뒤 손절(가장 나쁘게), 익절이 닿으면 그 봉엔 새로 안 채움(가장 나쁘게)
function webSim(d, x, side, entry, sl, tp, slD, o) {
  const n = o.n || 10;
  const gap = (slD * (o.span ?? 0.5)) / (n - 1);
  const dir = side === 'long' ? 1 : -1;
  const fills = [entry];
  const lvl = (j) => entry - dir * gap * j; // j번째 칸 가격(j = 1..n-1)
  const avg = () => fills.reduce((a, b) => a + b, 0) / fills.length;
  let exit = null; let k = x.i + 1;
  for (; k < d.k5.length; k++) {
    const b = d.k5[k];
    const worst = side === 'long' ? b.l : b.h;
    const hitSl = side === 'long' ? b.l <= sl : b.h >= sl;
    const hitTp = side === 'long' ? b.h >= tp : b.l <= tp;
    if (!hitTp || hitSl) while (fills.length < n && (side === 'long' ? worst <= lvl(fills.length) : worst >= lvl(fills.length))) fills.push(lvl(fills.length));
    if (hitSl) { exit = sl; break; }
    if (hitTp) { exit = tp; break; }
    if (o.fill5 !== false && fills.length < n && (side === 'long' ? b.c < avg() : b.c > avg())) while (fills.length < n) fills.push(b.c);
  }
  if (exit == null) return null;
  const movePct = fills.reduce((a, f) => a + (dir * (exit / f - 1) * 100 - FEE) / n, 0);
  const gain = fills.reduce((a, f) => a + dir * (entry / f - 1) * 100 / n, 0); // 첫 가격 대비 평단 이득(%, 1차 전체 크기 기준)
  return { k, movePct, fill: fills.length / n, gain };
}

function stats(ts) {
  const n = ts.length;
  if (!n) return { n: 0 };
  const w = ts.filter((t) => t.movePct > 0);
  const gw = w.reduce((a, t) => a + t.roe, 0);
  const gl = -ts.filter((t) => t.movePct <= 0).reduce((a, t) => a + t.roe, 0);
  // 복리: 매번 잔고의 20%를 증거금으로(앱 firstPct 20) — 잔고 변화 %
  let eq = 1;
  for (const t of [...ts].sort((a, b) => a.at - b.at)) eq *= 1 + 0.2 * Math.max(-1, t.roe / 100);
  // 가장 크게 빠진 폭(MDD, 같은 20% 복리 잔고 기준) · 폭풍 때 거래의 손실 합(ROE)
  let e2 = 1; let peak = 1; let mdd = 0;
  for (const t of [...ts].sort((a, b) => a.at - b.at)) { e2 *= 1 + 0.2 * Math.max(-1, t.roe / 100); peak = Math.max(peak, e2); mdd = Math.max(mdd, 1 - e2 / peak); }
  const stormLoss = -ts.filter((t) => t.tier === 'storm' && t.roe < 0).reduce((a, t) => a + t.roe, 0);
  const webT = ts.filter((t) => t.gain !== undefined);
  return { mdd: (mdd * 100).toFixed(1), stormLoss: stormLoss.toFixed(0), stormN: ts.filter((t) => t.tier === 'storm').length,
    ...(webT.length ? { fill: (webT.reduce((a, t) => a + t.w, 0) / webT.length * 100).toFixed(0), full: (webT.filter((t) => t.full).length / webT.length * 100).toFixed(0), gain: (webT.reduce((a, t) => a + t.gain, 0) / webT.length).toFixed(3) } : {}),
    n, win: (w.length / n * 100).toFixed(1), avgRoe: (ts.reduce((a, t) => a + t.roe, 0) / n).toFixed(1), pf: gl ? (gw / gl).toFixed(2) : '∞', eq: ((eq - 1) * 100).toFixed(1), hrs: (ts.reduce((a, t) => a + t.bars, 0) / n / 12).toFixed(1) };
}

export const VARIANTS = {
  base: {},
  '추가매수포함': { adds: true },
  'conf70': { minConf: 70 },
  'conf75': { minConf: 75 },
  'agree3': { filter: (x) => x.agree >= 3 },
  'agree2': { filter: (x) => x.agree >= 2 },
  'h1같은방향': { filter: (x, s) => (s === 'long' ? x.h1 === 'up' : x.h1 === 'down') },
  'BTC뚜렷할때만': { filter: (x, s) => x.mkt === (s === 'long' ? 'up' : 'down') },
  // ── 'BTC 흐름과 같은 방향만'(btcAlign) 켬/끔 비교: base·추가매수포함 = 켬(앱 기본) ──
  'BTC끔': { noBtc: true },
  '쉬는시간도': { anyHours: true },
  '추가매수+BTC끔': { adds: true, noBtc: true },
  '추가매수+BTC뚜렷': { adds: true, filter: (x, s) => x.mkt === (s === 'long' ? 'up' : 'down') },
  'RSI극단피함': { filter: (x, s) => (s === 'long' ? x.rsi < 65 : x.rsi > 35) },
  '걱정0~1': { filter: (x) => x.worries <= 1 },
  '숏만': { filter: (x, s) => s === 'short' },
  'rr1.5': { rr: 1.5 },
  'rr2.5': { rr: 2.5 },
  'rr3': { rr: 3 },
  '손절1.3배': { slMul: 1.3 },
  '6시간제한': { maxBars: 72 },
  'h1+RSI': { filter: (x, s) => (s === 'long' ? x.h1 === 'up' && x.rsi < 65 : x.h1 === 'down' && x.rsi > 35) },
  '큰추세(1h200)': { filter: (x, s) => x.h200 === (s === 'long' ? 'up' : 'down') },
  'agree3+큰추세': { filter: (x, s) => x.agree >= 3 && x.h200 === (s === 'long' ? 'up' : 'down') },
  'agree3+h1': { filter: (x, s) => x.agree >= 3 && x.h1 === (s === 'long' ? 'up' : 'down') },
  'agree3+걱정≤1': { filter: (x) => x.agree >= 3 && x.worries <= 1 },
  'agree3+손절1.3': { slMul: 1.3, filter: (x) => x.agree >= 3 },
  'a3+추세+손절1.3': { slMul: 1.3, filter: (x, s) => x.agree >= 3 && x.h200 === (s === 'long' ? 'up' : 'down') },
  'a3+h1+걱정≤1': { filter: (x, s) => x.agree >= 3 && x.worries <= 1 && x.h1 === (s === 'long' ? 'up' : 'down') },
  // ── 구조 바꾸기: 큰 추세 방향으로만, 눌림에서 진입 ──
  '추세눌림': { side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 60 ? 'short' : null) },
  '추세눌림(1h)': { side: (x) => (x.h1s === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.rsi > 60 ? 'short' : null) },
  '추세돌파': { side: (x) => (x.h1s === 'up' && x.c15 > x.hi20 ? 'long' : x.h1s === 'down' && x.c15 < x.lo20 ? 'short' : null) },
  '회의+추세일치': { filter: (x, s) => x.h1s === (s === 'long' ? 'up' : 'down') && x.t15 === (s === 'long' ? 'up' : 'down') },
  '회의+추세+눌림': { filter: (x, s) => x.h1s === (s === 'long' ? 'up' : 'down') && (s === 'long' ? x.rsi < 50 : x.rsi > 50) },
  '회의ATR손절': { slAtr: 1.5 },
  '회의+1h손절': { sl60: 1.5 },
  'P38': { slAtr: 2, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 38 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 62 ? 'short' : null) },
  'P35|BB': { slAtr: 2, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && (x.rsi < 35 || x.pb < 0.05) ? 'long' : x.h1s === 'down' && x.t15 === 'down' && (x.rsi > 65 || x.pb > 0.95) ? 'short' : null) },
  'P35|BB10': { slAtr: 2, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && (x.rsi < 35 || x.pb < 0.1) ? 'long' : x.h1s === 'down' && x.t15 === 'down' && (x.rsi > 65 || x.pb > 0.9) ? 'short' : null) },
  'P35_1h만': { slAtr: 2, side: (x) => (x.h1s === 'up' && x.rsi < 35 ? 'long' : x.h1s === 'down' && x.rsi > 65 ? 'short' : null) },
  'P35_15m만': { slAtr: 2, side: (x) => (x.t15 === 'up' && x.h1 === 'up' && x.rsi < 35 ? 'long' : x.t15 === 'down' && x.h1 === 'down' && x.rsi > 65 ? 'short' : null) },
  'P35_BTC무시': { noBtc: true, slAtr: 2, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 35 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 65 ? 'short' : null) },
  '눌림35손절2': { slAtr: 2, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 35 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 65 ? 'short' : null) },
  '눌림35+강추세': { side: (x) => (Math.abs(x.h1slope) < 0.15 ? null : x.h1s === 'up' && x.t15 === 'up' && x.rsi < 35 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 65 ? 'short' : null) },
  '눌림40+강추세': { side: (x) => (Math.abs(x.h1slope) < 0.15 ? null : x.h1s === 'up' && x.t15 === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 60 ? 'short' : null) },
  '회의∩눌림40': { filter: (x, s) => x.h1s === (s === 'long' ? 'up' : 'down') && x.t15 === (s === 'long' ? 'up' : 'down') && (s === 'long' ? x.rsi < 40 : x.rsi > 60) },
  '눌림35': { side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 35 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 65 ? 'short' : null) },
  '눌림45': { side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 45 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 55 ? 'short' : null) },
  '눌림40손절1.2': { slAtr: 1.2, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 60 ? 'short' : null) },
  '눌림40손절2': { slAtr: 2, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 60 ? 'short' : null) },
  '눌림40rr1.5': { rr: 1.5, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 60 ? 'short' : null) },
  '눌림40rr3': { rr: 3, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 60 ? 'short' : null) },
  'a3+1h손절': { sl60: 1.5, filter: (x) => x.agree >= 3 },
  // ── 프로 기능(3.3.0) 비교: 지금 회의(base)에 하나씩 ──
  '폭풍30%줄임': { storm: 30 },
  '폭풍50%줄임': { storm: 50 },
  '거미줄10칸': { web: { n: 10, span: 0.5 } },
  '거미줄10칸(5분채움X)': { web: { n: 10, span: 0.5, fill5: false } },
  '거미줄5칸': { web: { n: 5, span: 0.5 } },
  '거미줄10칸span1': { web: { n: 10, span: 1 } },
  '거미줄10칸span0.3': { web: { n: 10, span: 0.3 } },
  '거미줄+폭풍30': { storm: 30, web: { n: 10, span: 0.5 } },
  '추가매수+속도조절': { adds: true, addSpeed: true },
  '추세눌림+1h손절': { sl60: 1.5, side: (x) => (x.h1s === 'up' && x.t15 === 'up' && x.rsi < 40 ? 'long' : x.h1s === 'down' && x.t15 === 'down' && x.rsi > 60 ? 'short' : null) },
  '회의추세+1h손절': { sl60: 1.5, filter: (x, s) => x.h1s === (s === 'long' ? 'up' : 'down') && x.t15 === (s === 'long' ? 'up' : 'down') },
};

const want = process.argv.slice(2);
const V = want.length ? Object.fromEntries(want.map((k) => [k, VARIANTS[k]])) : VARIANTS;
const t0 = Date.now();
const pre = Object.fromEntries(Object.keys(D).map((s) => [s, verdicts(s)]));
const days = (D.XAUUSDT.k5.length - 300) / 288;
console.log(`데이터 ${days.toFixed(0)}일 · 코인 ${Object.keys(D).join(',')} · 판정 계산 ${((Date.now() - t0) / 1000).toFixed(0)}초`);
console.log('변형'.padEnd(14), '거래', '승률%', '평균ROE%', 'PF', '잔고%(20%씩 복리)', '평균보유h', '| 롱(거래/승률)', '숏(거래/승률)');
for (const [name, v] of Object.entries(V)) {
  const all = Object.keys(D).flatMap((s) => simulate(s, pre[s], v));
  const s = stats(all);
  const L = stats(all.filter((t) => t.side === 'long')), S2 = stats(all.filter((t) => t.side === 'short'));
  // 구간: 옆걸음(~8/15) · 오름(~10/4) · 폭락(10/4~)
  const P = [Date.UTC(2026, 7, 15), Date.UTC(2026, 9, 4)];
  const per = [all.filter((t) => t.at < P[0]), all.filter((t) => t.at >= P[0] && t.at < P[1]), all.filter((t) => t.at >= P[1])].map((a) => { const x = stats(a); return `${x.n}/${x.win ?? '-'}%/PF${x.pf ?? '-'}`; });
  const LP = stats(all.filter((t) => t.side === 'long')).pf;
  console.log('   ', name, `MDD ${s.mdd}% · 폭풍 거래 ${s.stormN}번 손실합 ROE ${s.stormLoss}%${s.fill ? ` · 평균 채움 ${s.fill}% · 다 채움 ${s.full}% · 평단 이득 ${s.gain}%` : ''}`);
  console.log(name.padEnd(14), String(s.n).padStart(4), String(s.win).padStart(6), String(s.avgRoe).padStart(8), String(s.pf).padStart(5), String(s.eq).padStart(10), String(s.hrs).padStart(8), `| L ${L.n}/${L.win ?? '-'}/PF${LP ?? '-'}`, `S ${S2.n}/${S2.win ?? '-'}`, `| 옆 ${per[0]} 오름 ${per[1]} 폭락 ${per[2]}`);
}

// 최근 N일만(실제 기록과 맞춰 보기): LAST=30 node office_bt.mjs base
if (process.env.LAST) {
  const from = Date.now() - Number(process.env.LAST) * 86400e3;
  for (const [name, v] of Object.entries(V)) {
    const all = Object.keys(D).flatMap((s) => simulate(s, pre[s], v)).filter((t) => t.at >= from);
    for (const side of ['long', 'short']) { const x = stats(all.filter((t) => t.side === side)); console.log(`최근${process.env.LAST}일`, name, side, JSON.stringify(x)); }
  }
}

// BTC 흐름으로 나눠 보기: BTCSPLIT=1 node office_bt.mjs BTC끔 — 진입 때 BTC 15분 흐름이 같음·애매·반대(켜면 빠지는 거래)
if (process.env.BTCSPLIT) {
  const rel = (t) => (!t.mkt ? 'mid' : (t.mkt === 'up') === (t.side === 'long') ? 'same' : 'against');
  const P2 = [Date.UTC(2026, 7, 15), Date.UTC(2026, 9, 4)];
  for (const [name, v] of Object.entries(V)) {
    const all = Object.keys(D).flatMap((s) => simulate(s, pre[s], v));
    for (const k of ['same', 'mid', 'against']) {
      const a = all.filter((t) => rel(t) === k); const x = stats(a);
      const per = [a.filter((t) => t.at < P2[0]), a.filter((t) => t.at >= P2[0] && t.at < P2[1]), a.filter((t) => t.at >= P2[1])].map((b) => { const y = stats(b); return `${y.n}/${y.win ?? '-'}%/PF${y.pf ?? '-'}`; }).join(' · ');
      console.log('BTC흐름', name, { same: '같음', mid: '애매', against: '반대' }[k], `${x.n}번 · 승률 ${x.win}% · 평균ROE ${x.avgRoe}% · PF ${x.pf} | 옆 · 오름 · 폭락 ${per}`);
    }
  }
}

// 코인별: BYSYM=1 node office_bt.mjs 변형
if (process.env.BYSYM) {
  for (const [name, v] of Object.entries(V)) for (const s of Object.keys(D)) { const x = stats(simulate(s, pre[s], v)); console.log('코인별', name, s, x.n, `${x.win}%`, `PF${x.pf}`, `평균ROE${x.avgRoe}`); }
}
