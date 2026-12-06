// 백테스트 — 오토 모드(지표 신호)를 과거 바이비트 차트에 그대로 돌려 본다.
// 오토 모드와 같은 규칙: 봉이 닫힐 때 신호 판단 → 종가로 진입, 익절·손절·청산은 봉 안 고가·저가로 확인,
// 물타기는 봉 종가의 손실률로 판단. 보수적으로 계산: 한 봉 안에서 익절과 손절(청산)이 둘 다 닿으면 손절이 먼저라고 봄,
// 갭으로 손절가를 뛰어넘으면 그 봉 시가로 체결. 수수료 0.055%(시장가) 양쪽, 실제 펀딩비 기록 반영, 격리 마진·청산 = 증거금 전부 잃음.
import { atr } from './ind.js';
import { tpPrice, fixedSlPrice, autoSlPrice, indicators, ruleSignal, atrExits, firstPctFor, marketClosed } from './strategy.js';

export const FEE = 0.00055;
const MMR = 0.005;
export const TF_MS = { 1: 60e3, 5: 300e3, 15: 900e3, 60: 3600e3, 240: 14400e3 };
const DAY = 86400e3;

// ── 데이터 받기 ───────────────────────────────────────────────
// 닫힌 봉만, 오래된 → 최신. 바이비트는 한 번에 1000개까지라 뒤에서부터 나눠 받음.
export async function downloadBars(market, sym, tf, days, onProg = () => {}) {
  const ms = TF_MS[tf];
  const end = Math.floor(Date.now() / ms) * ms - 1; // 진행 중인 봉 제외
  const start = end - days * DAY;
  const out = new Map();
  let cursor = end;
  const total = Math.ceil((days * DAY) / ms);
  for (let guard = 0; guard < 300 && cursor > start; guard += 1) {
    const list = await market.klinesRange(sym, tf, start, cursor, 1000);
    if (!list.length) break;
    for (const b of list) if (b.t >= start && b.t + ms <= end + 1) out.set(b.t, b);
    const oldest = list[0].t;
    onProg(Math.min(1, out.size / total));
    if (oldest <= start || list.length < 1000) break;
    cursor = oldest - 1;
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

export async function downloadFunding(market, sym, from, to) {
  const out = new Map();
  let cursor = to;
  for (let guard = 0; guard < 60 && cursor > from; guard += 1) {
    const list = await market.fundingHistory(sym, cursor);
    if (!list.length) break;
    for (const f of list) if (f.t >= from && f.t <= to) out.set(f.t, f);
    const oldest = list[0].t;
    if (oldest <= from || list.length < 200) break;
    cursor = oldest - 1;
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

// 한 봉 안에서 익절·손절이 둘 다 닿은 봉의 1분봉(순서 확인용)
export async function downloadMinutes(market, sym, t, tf) {
  const ms = TF_MS[tf];
  return market.klinesRange(sym, '1', t, t + ms - 60e3, Math.round(ms / 60e3));
}

// ── 지표 미리 계산(한 번만) ─────────────────────────────────
// 오토 모드 analyze()와 같은 식. 날씨는 최근 400봉 안에서의 변동성 순위.
export function prepare(bars, tf = '15') {
  const I = indicators(bars);
  const a = I.atr;
  const vol = a.map((x, i) => x / bars[i].c);
  const tier = new Array(bars.length).fill('cloudy');
  for (let i = 59; i < bars.length; i += 1) {
    const cur = vol[i];
    if (!Number.isFinite(cur)) continue;
    let lo = 0;
    let n = 0;
    for (let j = Math.max(0, i - 398); j <= i; j += 1) {
      if (!Number.isFinite(vol[j])) continue;
      n += 1;
      if (vol[j] < cur) lo += 1;
    }
    const p = lo / n;
    tier[i] = p < 0.5 ? 'clear' : p < 0.8 ? 'cloudy' : 'storm';
  }
  // 큰 흐름: 1시간봉(1시간봉 백테스트면 4시간봉) 종가 EMA200 — 그 시점에 이미 닫힌 큰 봉만 씀(미래 안 봄)
  const ms = TF_MS[tf];
  const hms = tf === '60' ? 4 * 3600e3 : 3600e3;
  const htf = new Array(bars.length).fill(null);
  const k = 2 / 201;
  let n = 0; let sum = 0; let e = NaN; let cur = null;
  for (let i = 0; i < bars.length; i += 1) {
    if ((bars[i].t + ms) % hms === 0) {
      const cl = bars[i].c;
      n += 1;
      if (n < 200) sum += cl;
      else if (n === 200) { sum += cl; e = sum / 200; }
      else e = cl * k + e * (1 - k);
      if (n >= 200) cur = cl > e ? 'up' : 'down';
    }
    htf[i] = cur;
  }
  return { ...I, tier, htf, regime: regimeOf(bars, ms) };
}

// 장세: 4시간봉 ADX(14)가 25 밑이면 횡보, 넘으면 +DI/-DI로 상승·하락. 그 시점에 닫힌 4시간봉만 씀(미래 안 봄)
export const REGIMES = { up: '상승장', down: '하락장', range: '횡보장' };
export function regimeOf(bars, ms) {
  const H = 4 * 3600e3;
  const out = new Array(bars.length).fill(null);
  const n = 14;
  let cur = null; let agg = null; let prev = null;
  let k = 0; let trS = 0; let pS = 0; let mS = 0; let dxs = []; let adx = NaN;
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const start = Math.floor(b.t / H) * H;
    if (!agg || agg.t !== start) agg = { t: start, h: b.h, l: b.l, c: b.c };
    else { agg.h = Math.max(agg.h, b.h); agg.l = Math.min(agg.l, b.l); agg.c = b.c; }
    if ((b.t + ms) % H === 0) { // 4시간봉 하나가 닫힘
      if (prev) {
        const tr = Math.max(agg.h - agg.l, Math.abs(agg.h - prev.c), Math.abs(agg.l - prev.c));
        const up = agg.h - prev.h; const dn = prev.l - agg.l;
        const pdm = up > dn && up > 0 ? up : 0; const mdm = dn > up && dn > 0 ? dn : 0;
        k += 1;
        if (k <= n) { trS += tr; pS += pdm; mS += mdm; } else { trS = trS - trS / n + tr; pS = pS - pS / n + pdm; mS = mS - mS / n + mdm; }
        if (k >= n && trS > 0) {
          const pdi = (100 * pS) / trS; const mdi = (100 * mS) / trS;
          const dx = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
          if (Number.isNaN(adx)) { dxs.push(dx); if (dxs.length === n) { adx = dxs.reduce((a, x) => a + x, 0) / n; dxs = null; } } else adx = (adx * (n - 1) + dx) / n;
          if (!Number.isNaN(adx)) cur = adx < 25 ? 'range' : pdi >= mdi ? 'up' : 'down';
        }
      }
      prev = { ...agg };
    }
    out[i] = cur;
  }
  return out;
}

export function signalAt(bars, P, i, cfg, sym) {
  if (i < 200) return null;
  // 시장 쉬는 시간(주말·매일 1시간)엔 오토처럼 새 진입 안 함 — 봉이 닫히는 시각 기준
  if (cfg.mktHours !== false && marketClosed(bars[i].t + (bars[1].t - bars[0].t), 15, sym)) return null;
  return ruleSignal(bars, P, i, cfg, P.htf ? P.htf[i] : null);
}

const liqOf = (p) => p.avg * (1 - (p.side === 'long' ? 1 : -1) * (1 / p.lev - MMR));
const floorStep = (q, step) => Math.floor(q / step + 1e-9) * step;

// ── 시뮬레이션 ────────────────────────────────────────────────
// data: { sym: { bars, P, fund, inst } }  cfg = 오토 설정, pro = 프로 모드 설정
// from: 이 시각부터 매매(그 앞 봉은 지표 준비용으로만 씀)
export function simulate(data, cfg, pro, { start = 10000, tf = '15', signalFn = signalAt, fine = null, from = 0 } = {}) {
  const syms = Object.keys(data);
  const ms = TF_MS[tf];
  const times = [...new Set(syms.flatMap((s) => data[s].bars.map((b) => b.t)))].filter((t) => t >= from).sort((a, b) => a - b);
  const idx = {};
  const fptr = {};
  for (const s of syms) { idx[s] = new Map(data[s].bars.map((b, i) => [b.t, i])); fptr[s] = 0; }

  let balance = start;
  const pos = {};
  const trades = [];
  const curve = [];
  let peak = start;
  let mdd = 0;
  let mddAt = 0;
  let fees = 0;
  let funding = 0;
  let skipped = 0;
  let broke = false;
  let lastT = 0;
  const ambig = new Set(); // 1분봉이 필요한데 아직 없는 봉
  let fineUsed = 0;        // 1분봉으로 순서를 확인한 봉
  let guessed = 0;         // 1분봉이 없어 손절로 본 봉
  const lastClose = {};
  const used = () => Object.values(pos).reduce((a, p) => a + (p.size * p.avg) / p.lev, 0);
  const avail = () => Math.max(0, balance - used());

  function slFor(p) {
    const cands = [];
    if (cfg.slPct > 0) cands.push(fixedSlPrice(p.avg, p.side, p.lev, cfg.slPct));
    if (cfg.autoSl && p.stage >= cfg.slAfterStage) cands.push(autoSlPrice(p.avg, liqOf(p), cfg.slDistPct));
    if (!cands.length) return 0;
    return p.side === 'long' ? Math.max(...cands) : Math.min(...cands);
  }

  function close(sym, p, px, reason, t) {
    const dir = p.side === 'long' ? 1 : -1;
    let pnl;
    if (reason === '청산') pnl = -(p.size * p.avg) / p.lev; // 격리 증거금 전부
    else {
      const fee = p.size * px * FEE;
      fees += fee;
      p.fee += fee;
      pnl = (px - p.avg) * p.size * dir - fee;
    }
    balance += pnl;
    p.realized += pnl;
    trades.push({
      sym, side: p.side, openT: p.openT, closeT: t, entry: p.first, avg: p.avg, exit: px, stage: p.stage, lev: p.lev,
      pnl: p.realized, roe: (p.realized / p.maxMargin) * 100, reason, fee: p.fee, fund: p.fund, margin: p.maxMargin, regime: p.regime || null,
    });
    delete pos[sym];
  }

  const regBars = { up: 0, down: 0, range: 0 };
  for (const t of times) {
    if (broke) break;
    for (const sym of syms) {
      const i = idx[sym].get(t);
      if (i === undefined) continue;
      const D = data[sym];
      const b = D.bars[i];
      lastClose[sym] = b.c;
      const rg = D.P.regime && D.P.regime[i];
      if (rg) regBars[rg] += 1;
      let p = pos[sym];
      let exited = false;

      // 펀딩비: 이 봉 시작 시각까지 지난 펀딩 시점에 들고 있었으면 냄/받음
      const F = D.fund;
      while (fptr[sym] < F.length && F[fptr[sym]].t <= b.t) {
        const f = F[fptr[sym]];
        if (p && f.t >= p.openT) {
          const amt = p.size * b.o * f.rate * (p.side === 'long' ? 1 : -1);
          balance -= amt; p.realized -= amt; p.fund -= amt; funding -= amt;
        }
        fptr[sym] += 1;
      }

      // 봉 안: 손절·청산(먼저) → 익절
      if (p) {
        const long = p.side === 'long';
        const liq = liqOf(p);
        const useSl = p.sl && (long ? p.sl > liq : p.sl < liq);
        const stop = useSl ? p.sl : liq;
        const hitStop = long ? b.l <= stop : b.h >= stop;
        const hitTp = p.tp && (long ? b.h >= p.tp : b.l <= p.tp);
        let first = hitStop ? 'stop' : hitTp ? 'tp' : null;
        // 한 봉 안에서 둘 다 닿음: 시가가 이미 넘었으면 그쪽, 아니면 1분봉으로 실제 순서 확인
        if (hitStop && hitTp && !(long ? b.o <= stop : b.o >= stop)) {
          if (long ? b.o >= p.tp : b.o <= p.tp) first = 'tp';
          else {
            const key = `${sym}:${b.t}`;
            const mins = fine && fine.get(key);
            if (mins && mins.length) {
              fineUsed += 1;
              first = 'stop';
              for (const m of mins) {
                const s1 = long ? m.l <= stop : m.h >= stop;
                const t1 = long ? m.h >= p.tp : m.l <= p.tp;
                if (s1) { first = 'stop'; break; } // 같은 1분 안에 둘 다면 손절(보수적)
                if (t1) { first = 'tp'; break; }
              }
            } else { ambig.add(key); guessed += 1; first = 'stop'; }
          }
        }
        if (first === 'stop') {
          if (useSl) close(sym, p, long ? Math.min(stop, b.o) : Math.max(stop, b.o), '손절', b.t + ms);
          else close(sym, p, liq, '청산', b.t + ms);
          exited = true;
        } else if (first === 'tp') {
          close(sym, p, p.tp, '익절', b.t + ms);
          exited = true;
        }
      }
      p = pos[sym];

      // 봉 종가: 물타기 판단
      if (p) {
        const next = cfg.exit === 'atr' ? null : cfg.dca.find((d) => d.stage === p.stage + 1);
        if (next) {
          const dir = p.side === 'long' ? 1 : -1;
          const im = (p.size * p.avg) / p.lev;
          const loss = Math.max(0, (-(b.c - p.avg) * p.size * dir / im) * 100);
          let due = loss >= next.forcePct;
          if (!due && loss >= next.lossPct) {
            const long = p.side === 'long';
            due = next.cond === 'rsi' ? (long ? D.P.r[i] < 35 : D.P.r[i] > 65) : (long ? b.c < D.P.band25.lo[i] : b.c > D.P.band25.up[i]);
          }
          if (due) {
            const margin = avail() * 0.95 * next.sizePct / 100;
            const qty = floorStep((margin * p.lev) / b.c, D.inst.step);
            if (qty >= Math.max(D.inst.minQty, D.inst.minNotional / b.c) && next.sizePct > 0) {
              const fee = qty * b.c * FEE;
              fees += fee; balance -= fee; p.realized -= fee; p.fee += fee;
              p.avg = (p.avg * p.size + b.c * qty) / (p.size + qty);
              p.size += qty;
              p.maxMargin = Math.max(p.maxMargin, (p.size * p.avg) / p.lev);
            }
            p.stage = next.stage;
            p.tp = tpPrice(p.avg, p.side, p.lev, cfg.tpPct);
            p.sl = slFor(p);
          }
        }
      } else if (!exited) {
        // 새 진입
        const sig = signalFn(D.bars, D.P, i, cfg, sym);
        if (sig && !(cfg.skipWeak && sig.strength === 'weak')) {
          const tier = D.P.tier[i];
          const lev = Math.min(pro.on ? (pro.levByWeather[tier] || cfg.lev) : cfg.lev, D.inst.maxLev);
          const pct = firstPctFor(cfg.firstPct, tier, pro); // 폭풍 비중 줄임(켜져 있으면)
          let qty;
          let ex = null;
          if (cfg.exit === 'atr') {
            // 손절 나면 잔고의 riskPct%만 잃도록 수량을 정함(증거금은 사용 가능 잔고의 50%까지)
            const A = D.P.atr[i];
            ex = atrExits(b.c, sig.side, A, cfg);
            const want = (avail() * cfg.riskPct / 100) / Math.max(1e-12, cfg.slAtr * A);
            qty = Math.min(floorStep(Math.min(want, (avail() * 0.5 * lev) / b.c), D.inst.step), D.inst.maxQty);
          } else {
            const margin = avail() * pct / 100;
            qty = Math.min(floorStep((margin * lev) / b.c, D.inst.step), D.inst.maxQty);
          }
          if (qty < Math.max(D.inst.minQty, D.inst.minNotional / b.c)) skipped += 1;
          else {
            const fee = qty * b.c * FEE;
            fees += fee; balance -= fee;
            const np = { regime: D.P.regime ? D.P.regime[i] : null, side: sig.side, size: qty, avg: b.c, first: b.c, lev, stage: 1, openT: b.t + ms, realized: -fee, fee, fund: 0, maxMargin: (qty * b.c) / lev };
            if (ex) { np.tp = ex.tp; np.sl = ex.sl; } else { np.tp = tpPrice(b.c, sig.side, lev, cfg.tpPct); np.sl = slFor(np); }
            pos[sym] = np;
          }
        }
      }
    }
    // 자산 곡선·최대 낙폭(봉 종가 기준 평가 손익 포함)
    const upl = Object.entries(pos).reduce((a, [s, p]) => a + (lastClose[s] - p.avg) * p.size * (p.side === 'long' ? 1 : -1), 0);
    const eq = balance + upl;
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? (peak - eq) / peak : 0;
    if (dd > mdd) { mdd = dd; mddAt = t; }
    if (!curve.length || t - curve[curve.length - 1][0] >= 6 * 3600e3) curve.push([t, eq]);
    lastT = t;
    if (eq <= start * 0.01) broke = true;
  }
  // 끝까지 열려 있던 포지션은 마지막 종가로 정리(표시용)
  const endT = broke ? lastT : (times[times.length - 1] || 0);
  for (const [s, p] of Object.entries(pos)) close(s, p, lastClose[s], '기간 끝', endT);
  curve.push([endT, balance]);
  return summarize({ trades, curve, start, end: balance, mdd, mddAt, fees, funding, skipped, broke, from: times[0] || 0, to: endT, ambig: [...ambig], fineUsed, guessed, regBars });
}

export function summarize(r) {
  const { trades } = r;
  const wins = trades.filter((x) => x.pnl > 0);
  const losses = trades.filter((x) => x.pnl <= 0);
  const sum = (a) => a.reduce((s, x) => s + x.pnl, 0);
  let streak = 0;
  let worst = 0;
  for (const x of trades) { streak = x.pnl <= 0 ? streak + 1 : 0; worst = Math.max(worst, streak); }
  const by = (k) => trades.reduce((m, x) => { (m[x[k]] = m[x[k]] || []).push(x); return m; }, {});
  const grp = (list) => ({ n: list.length, wins: list.filter((x) => x.pnl > 0).length, pnl: sum(list) });
  // 월별 수익률(그 달 시작 자산 대비)
  const monthly = [];
  let prev = null;
  for (const [t, eq] of r.curve) {
    const d = new Date(t);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!prev || prev.k !== k) { if (prev) monthly.push(prev); prev = { k, from: prev ? prev.to : r.start, to: eq }; } else prev.to = eq;
  }
  if (prev) monthly.push(prev);
  // 앞 절반 / 뒤 절반(설정이 운 좋은 구간에만 맞았는지 확인)
  const mid = r.from + (r.to - r.from) / 2;
  const eqAt = (t) => { let v = r.start; for (const [ct, eq] of r.curve) { if (ct > t) break; v = eq; } return v; };
  const half = (a, z) => {
    const list = trades.filter((x) => x.closeT > a && x.closeT <= z);
    const e0 = eqAt(a); const e1 = z >= r.to ? r.end : eqAt(z);
    return { ...grp(list), ret: e0 > 0 ? ((e1 / e0) - 1) * 100 : 0 };
  };
  return {
    ...r,
    n: trades.length,
    wins: wins.length,
    rate: trades.length ? (wins.length / trades.length) * 100 : 0,
    ret: ((r.end / r.start) - 1) * 100,
    avgWin: wins.length ? sum(wins) / wins.length : 0,
    avgLoss: losses.length ? sum(losses) / losses.length : 0,
    pf: losses.length && sum(losses) !== 0 ? sum(wins) / -sum(losses) : (wins.length ? Infinity : 0),
    liqs: trades.filter((x) => x.reason === '청산').length,
    sls: trades.filter((x) => x.reason === '손절').length,
    worstStreak: worst,
    stages: [1, 2, 3, 4].map((s) => trades.filter((x) => x.stage === s).length),
    perSym: Object.fromEntries(Object.entries(by('sym')).map(([k, v]) => [k, grp(v)])),
    monthly: monthly.map((m) => ({ k: m.k, ret: m.from > 0 ? ((m.to / m.from) - 1) * 100 : 0 })),
    halves: [half(r.from - 1, mid), half(mid, r.to)],
    perRegime: Object.fromEntries(['up', 'down', 'range'].map((k) => {
      const tot = r.regBars ? r.regBars.up + r.regBars.down + r.regBars.range : 0;
      return [k, { ...grp(trades.filter((x) => x.regime === k)), share: tot ? (r.regBars[k] / tot) * 100 : 0 }];
    })),
    worstTrade: trades.reduce((w, x) => (!w || x.pnl < w.pnl ? x : w), null),
  };
}

// 진입 규칙 비교 — 같은 조건(10배 · 물타기 없음 · ATR 손절/익절 · 1회 위험 1%)에서 규칙만 바꿈
export function ruleVariants(base) {
  const common = { lev: 10, exit: 'atr', riskPct: 1, skipWeak: false };
  const v = (name, desc, cfg) => ({ name, desc, noPro: true, cfg: { ...base, ...common, ...cfg } });
  return [
    { name: '지금 설정', cfg: base },
    v('RSI+밴드 (ATR 청산)', '지금 신호 그대로 · 손절 1.5 ATR · 익절 2 ATR', { rule: 'rsibb', slAtr: 1.5, tpAtr: 2 }),
    v('RSI+밴드 + 1시간 추세', '1시간봉 큰 흐름 방향 신호만 · 손절 1.5 ATR · 익절 2 ATR', { rule: 'rsibb_htf', slAtr: 1.5, tpAtr: 2 }),
    v('돌파 20봉', '20봉 최고/최저 돌파 · 1시간 추세 방향 · 손절 1.5 ATR · 익절 3 ATR', { rule: 'breakout', brkN: 20, slAtr: 1.5, tpAtr: 3 }),
    v('돌파 55봉', '55봉 최고/최저 돌파 · 1시간 추세 방향 · 손절 2 ATR · 익절 4 ATR', { rule: 'breakout', brkN: 55, slAtr: 2, tpAtr: 4 }),
    v('눌림목 (2배 목표)', '1시간 추세 방향 RSI 40/60 되돌림 · 손절 1.5 ATR · 익절 3 ATR', { rule: 'pullback', slAtr: 1.5, tpAtr: 3 }),
    v('눌림목 (짧은 목표)', '같은 규칙 · 손절 2 ATR · 익절 2 ATR', { rule: 'pullback', slAtr: 2, tpAtr: 2 }),
  ];
}

// 비교용 설정 묶음(지금 설정에서 하나씩 바꿔 봄)
export function variants(base) {
  const noDca = base.dca.map((d) => ({ ...d, sizePct: 0 }));
  const dca2 = base.dca.map((d) => (d.stage > 2 ? { ...d, sizePct: 0 } : d));
  return [
    { name: '지금 설정', cfg: base },
    { name: '배율 10배', noPro: true, cfg: { ...base, lev: 10 } },
    { name: '손절 50% 추가', cfg: { ...base, slPct: 50 } },
    { name: '물타기 없음', cfg: { ...base, dca: noDca } },
    { name: '물타기 2차까지', cfg: { ...base, dca: dca2 } },
    { name: '약한 신호 제외', cfg: { ...base, skipWeak: true } },
    { name: '익절 20%', cfg: { ...base, tpPct: 20 } },
    { name: '넓은 목표 10배', noPro: true, desc: '10배 · 익절 30% · 손절 20% (가격 3% / 2%) · 물타기 없음', cfg: { ...base, lev: 10, tpPct: 30, slPct: 20, dca: noDca } },
    { name: '넓은 목표 5배', noPro: true, desc: '5배 · 익절 15% · 손절 10% (가격 3% / 2%) · 물타기 없음 · 약한 신호 제외', cfg: { ...base, lev: 5, tpPct: 15, slPct: 10, dca: noDca, skipWeak: true } },
    { name: '안전 조합', noPro: true, desc: '10배 · 익절 15% · 손절 40% · 물타기 2차까지 · 약한 신호 제외', cfg: { ...base, lev: 10, tpPct: 15, slPct: 40, dca: dca2, skipWeak: true } },
  ];
}
