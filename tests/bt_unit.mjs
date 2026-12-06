import { ruleSignal, indicators, htfTrend } from '../js/strategy.js';
import * as bt from '../js/backtest.js';
import { analyze, DEFAULTS } from '../js/strategy.js';
globalThis.GD_TEST_OPEN = true; // 주말에 돌려도 시장 열림(쉬는 시간은 mkt_unit.mjs에서 따로)
let fails = 0, n = 0;
const ok = (name, c, d = '') => { n++; if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + name + (d ? '  — ' + d : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e * Math.max(1, Math.abs(b));

// 1) 신호 계산이 오토 모드 analyze()와 같은지
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const bars = []; let p = 100;
for (let i = 0; i < 700; i++) { const o = p; p = p * (1 + (rnd() - 0.5) * 0.02); bars.push({ t: i * 900e3, o, h: Math.max(o, p) * (1 + rnd() * 0.004), l: Math.min(o, p) * (1 - rnd() * 0.004), c: p, v: 1 }); }
const P = bt.prepare(bars);
let same = 0, sigs = 0, diff = [];
for (let i = 200; i < 700; i++) {
  const a = analyze(bars.slice(0, i + 1), DEFAULTS.auto);
  const s = bt.signalAt(bars, P, i, DEFAULTS.auto);
  const A = a.signal ? `${a.signal.side}/${a.signal.strength}` : '-'; const B = s ? `${s.side}/${s.strength}` : '-';
  if (A === B) same++; else diff.push(i);
  if (s) sigs++;
}
ok('신호 = 오토 모드 analyze()와 500봉 모두 같음', same === 500 && sigs > 3, `같음 ${same}/500, 신호 ${sigs}개, 다름 ${diff.slice(0, 5)}`);
// 날씨 계산도 400봉 안에선 같음
const w = analyze(bars.slice(0, 380), DEFAULTS.auto).weather.tier;
ok('날씨 = analyze()와 같음', w === P.tier[379], `${w} / ${P.tier[379]}`);

// 시뮬레이터 손계산 확인 — 원하는 봉에서만 신호가 나게
const inst = { step: '0.001', minQty: 0.001, minNotional: 5, maxLev: 100, maxQty: 1e9 };
const mk = (rows) => rows.map(([o, h, l, c], i) => ({ t: 1e12 + i * 900e3, o, h, l, c, v: 1 }));
const run = (rows, cfg, sigAt = { 0: 'long' }, fund = [], fine = null) => {
  const b = mk(rows);
  const data = { XAUUSDT: { bars: b, P: bt.prepare(b), fund, inst } };
  return bt.simulate(data, { ...DEFAULTS.auto, ...cfg }, DEFAULTS.pro, { start: 10000, tf: '15', signalFn: (_b, _P, i) => (sigAt[i] ? { side: sigAt[i], strength: 'strong' } : null), fine });
};
const FEE = bt.FEE;
// 익절: 100에 롱 20배, 1차 10% = 증거금 1000 → 수량 200, 익절 100.5
{
  const r = run([[100, 100, 100, 100], [100, 100.6, 99.9, 100.2]], { lev: 20, firstPct: 10, tpPct: 10 });
  const qty = 200; const exp = 0.5 * qty - qty * 100 * FEE - qty * 100.5 * FEE;
  ok('익절 손익 = 손계산', r.n === 1 && r.trades[0].reason === '익절' && near(r.trades[0].pnl, exp, 1e-9), `${r.trades[0] && r.trades[0].pnl} / ${exp}`);
  ok('익절 ROE ≈ 10% − 수수료', near(r.trades[0].roe, (exp / 1000) * 100, 1e-9), r.trades[0].roe.toFixed(3));
}
// 한 봉 안에서 익절·손절 둘 다 닿으면 손절
{
  const r = run([[100, 100, 100, 100], [100, 100.6, 98, 100]], { lev: 20, tpPct: 10, slPct: 30 });
  ok('같은 봉에 익절·손절, 1분봉 없음 → 손절로 보고 확인 요청', r.trades[0].reason === '손절' && near(r.trades[0].exit, 100 * (1 - 0.3 / 20)) && r.ambig.length === 1 && r.guessed === 1, `${r.trades[0].reason} ${r.ambig}`);
  const k = r.ambig[0];
  const up = new Map([[k, [{ h: 100.2, l: 99.9 }, { h: 100.7, l: 100.1 }, { h: 100.3, l: 97.9 }]]]);
  const r2 = run([[100, 100, 100, 100], [100, 100.6, 98, 100]], { lev: 20, tpPct: 10, slPct: 30 }, { 0: 'long' }, [], up);
  ok('1분봉에서 익절이 먼저면 익절', r2.trades[0].reason === '익절' && r2.fineUsed === 1 && !r2.ambig.length, r2.trades[0].reason);
  const dn = new Map([[k, [{ h: 100.1, l: 98.4 }, { h: 100.7, l: 99 }]]]);
  const r3 = run([[100, 100, 100, 100], [100, 100.6, 98, 100]], { lev: 20, tpPct: 10, slPct: 30 }, { 0: 'long' }, [], dn);
  ok('1분봉에서 손절이 먼저면 손절', r3.trades[0].reason === '손절');
  const both = new Map([[k, [{ h: 100.7, l: 98 }]]]);
  ok('같은 1분 안에 둘 다면 손절(보수적)', run([[100, 100, 100, 100], [100, 100.6, 98, 100]], { lev: 20, tpPct: 10, slPct: 30 }, { 0: 'long' }, [], both).trades[0].reason === '손절');
}
// 갭으로 손절가를 뛰어넘으면 시가 체결
{
  const r = run([[100, 100, 100, 100], [97, 97.5, 96.5, 97]], { lev: 20, tpPct: 10, slPct: 30 });
  ok('갭 하락 → 손절은 시가(97)에 체결', r.trades[0].reason === '손절' && r.trades[0].exit === 97, `${r.trades[0].exit}`);
}
// 청산: 손절 없음 + 물타기 없음 → 증거금 1000 전부 + 진입 수수료
{
  const r = run([[100, 100, 100, 100], [100, 100, 94, 95]], { lev: 20, slPct: 0, autoSl: false, dca: DEFAULTS.auto.dca.map((d) => ({ ...d, sizePct: 0 })) });
  const exp = -1000 - 200 * 100 * FEE;
  ok('청산 = 증거금 전부 잃음', r.trades[0].reason === '청산' && near(r.trades[0].pnl, exp, 1e-9) && near(r.end, 10000 + exp, 1e-9), `${r.trades[0].pnl}`);
  ok('청산 횟수 집계', r.liqs === 1);
}
// 물타기: 손실 40% 넘으면 2차(강제) → 평단 내려가고 익절가 다시 계산
{
  const r = run([[100, 100, 100, 100], [100, 100, 97.9, 98], [98, 100, 97.9, 99.5]], { lev: 20, slPct: 0, autoSl: false });
  const t = r.trades[0];
  ok('2차 물타기 들어감', t && t.stage === 2, JSON.stringify(t && { stage: t.stage, avg: t.avg }));
  const avail = 10000 - 200 * 100 * FEE - 1000;  // 잔고 − 쓰인 증거금
  const q2 = Math.floor(((avail * 0.95 * 0.15) * 20 / 98) / 0.001 + 1e-9) * 0.001;
  const avg = (100 * 200 + 98 * q2) / (200 + q2);
  ok('물타기 뒤 평단 = 손계산', near(t.avg, avg, 1e-9), `${t.avg} / ${avg}`);
  ok('물타기 뒤 새 평단 기준 익절', t.reason === '익절' && near(t.exit, avg * (1 + 0.1 / 20), 1e-9), `${t.reason} ${t.exit}`);
}
// 펀딩비: 롱이 0.01% 냄
{
  const b0 = 1e12;
  const r = run([[100, 100, 100, 100], [100, 100.1, 99.9, 100], [100, 100.6, 99.9, 100.2]], { lev: 20, tpPct: 10 }, { 0: 'long' }, [{ t: b0 + 2 * 900e3, rate: 0.0001 }]);
  ok('펀딩비 반영(롱이 냄)', near(r.funding, -200 * 100 * 0.0001, 1e-9) && near(r.trades[0].fund, -2, 1e-9), `${r.funding}`);
}
// 숏 익절
{
  const r = run([[100, 100, 100, 100], [100, 100.1, 99.4, 99.6]], { lev: 20, tpPct: 10 }, { 0: 'short' });
  const qty = 200; const exp = 0.5 * qty - qty * 100 * FEE - qty * 99.5 * FEE;
  ok('숏 익절 = 손계산', r.trades[0].reason === '익절' && near(r.trades[0].pnl, exp, 1e-9));
}
// 청산·익절이 난 봉에서는 새로 안 들어감
{
  const r = run([[100, 100, 100, 100], [100, 100.6, 99.9, 100.2], [100.2, 100.3, 100.1, 100.2]], { lev: 20 }, { 0: 'long', 1: 'long', 2: 'long' });
  ok('끝난 봉엔 재진입 없음, 다음 봉에서 다시 진입', r.n === 2 && r.trades[1].openT === 1e12 + 3 * 900e3, `${r.n}`);
}
// 큰 데이터 속도: 1년 15분봉 × 5코인 × 8설정
{
  const big = {}; seed = 3;
  for (const s of ['A', 'B', 'C', 'D', 'E']) {
    const bb = []; let q = 100;
    for (let i = 0; i < 35040; i++) { const o = q; q = q * (1 + (rnd() - 0.5) * 0.012); bb.push({ t: 1.7e12 + i * 900e3, o, h: Math.max(o, q) * (1 + rnd() * 0.003), l: Math.min(o, q) * (1 - rnd() * 0.003), c: q, v: 1 }); }
    big[s] = { bars: bb, fund: [], inst };
  }
  let t0 = Date.now();
  for (const s in big) big[s].P = bt.prepare(big[s].bars);
  const tp = Date.now() - t0; t0 = Date.now();
  const res = bt.variants(DEFAULTS.auto).map((v) => bt.simulate(big, v.cfg, DEFAULTS.pro, { start: 10000, tf: '15' }));
  const ts = Date.now() - t0;
  ok('1년×5코인×10설정 계산 시간', tp + ts < 15000, `지표 ${tp}ms · 시뮬 ${ts}ms · 거래 ${res.map((r) => r.n).join('/')}`);
  ok('결과 값들 정상(NaN 없음)', res.every((r) => Number.isFinite(r.ret) && Number.isFinite(r.mdd) && (r.broke || r.monthly.length >= 12) && r.halves.length === 2), res.map((r) => r.ret.toFixed(0)).join('/'));
  const eq = res[0];
  const sumPnl = eq.trades.reduce((a, x) => a + x.pnl, 0);
  ok('거래 손익 합 = 자산 변화(돈 새는 곳 없음)', near(eq.start + sumPnl, eq.end, 1e-9), `${(eq.start + sumPnl).toFixed(4)} / ${eq.end.toFixed(4)}`);
}

// ── 진입 규칙 · ATR 청산 ──
{
  // 오토 모드(analyze + 1시간 흐름)와 백테스트(signalAt)가 규칙마다 같은 신호
  seed = 11; const B = []; let q = 100;
  for (let i = 0; i < 2600; i++) { const o = q; q = q * (1 + (rnd() - 0.5) * 0.014 + Math.sin(i / 300) * 0.002); B.push({ t: 1699999200000 + i * 900e3, o, h: Math.max(o, q) * (1 + rnd() * 0.003), l: Math.min(o, q) * (1 - rnd() * 0.003), c: q, v: 1 }); }
  const PP = bt.prepare(B, '15');
  for (const rule of ['rsibb_htf', 'breakout', 'pullback']) {
    const cfg = { ...DEFAULTS.auto, rule };
    let same = 0, cnt = 0;
    for (let i = 900; i < 2600; i++) {
      const a = analyze(B.slice(0, i + 1), cfg, PP.htf[i]);
      const s = bt.signalAt(B, PP, i, cfg);
      if ((a.signal ? a.signal.side : '-') === (s ? s.side : '-')) same++;
      if (s) cnt++;
    }
    ok(`${rule}: 오토 모드 = 백테스트 신호`, same === 1700 && cnt > 0, `${same}/1700, 신호 ${cnt}`);
  }
  // 큰 흐름: 백테스트의 1시간 흐름 = 1시간봉으로 계산한 흐름(미래 안 봄)
  const h1 = []; for (let i = 0; i < B.length; i++) if ((B[i].t + 900e3) % 3600e3 === 0) h1.push({ t: B[i].t - 2700e3, c: B[i].c });
  let agree = 0, tot = 0;
  for (let j = 210; j < h1.length; j++) {
    const i = B.findIndex((b) => b.t + 900e3 === h1[j].t + 3600e3);
    const live = (() => { const c = h1.slice(0, j + 1).map((x) => x.c); const sl = c.slice(-1000); return htfTrend(sl.map((c) => ({ c }))); })();
    tot++; if (live === PP.htf[i]) agree++;
  }
  ok('1시간 큰 흐름: 그 시점까지 닫힌 1시간봉만 사용(오토와 99% 이상 같음)', agree >= tot * 0.99 && tot > 100, `${agree}/${tot}`);
  // 돌파 신호 손계산: 20봉 최고가를 처음 넘는 봉
  const flat = []; for (let i = 0; i < 260; i++) flat.push({ t: i, o: 100, h: 100.5, l: 99.5, c: 100 + (i % 2 ? 0.1 : -0.1) });
  flat.push({ t: 260, o: 100, h: 101.2, l: 99.9, c: 101 }); flat.push({ t: 261, o: 101, h: 101.5, l: 100.8, c: 101.3 });
  const I2 = indicators(flat);
  const s1 = ruleSignal(flat, I2, 260, { ...DEFAULTS.auto, rule: 'breakout', brkN: 20 }, 'up');
  const s2 = ruleSignal(flat, I2, 261, { ...DEFAULTS.auto, rule: 'breakout', brkN: 20 }, 'up');
  const s3 = ruleSignal(flat, I2, 260, { ...DEFAULTS.auto, rule: 'breakout', brkN: 20 }, 'down');
  ok('돌파: 처음 넘는 봉에서만 롱, 큰 흐름 반대면 안 함', s1 && s1.side === 'long' && !s2 && !s3);
}
{
  // ATR 청산: 손절 나면 잔고의 1%만 잃음(+수수료), 물타기 없음
  const rows = [[100, 100, 100, 100]]; for (let i = 0; i < 30; i++) rows.push([100, 100.5, 99.5, 100]);
  rows.push([100, 100.1, 90, 92]);
  const b = mk(rows); const P2 = bt.prepare(b, '15');
  const data = { XAUUSDT: { bars: b, P: P2, fund: [], inst } };
  const r = bt.simulate(data, { ...DEFAULTS.auto, exit: 'atr', slAtr: 1.5, tpAtr: 3, riskPct: 1, lev: 10 }, DEFAULTS.pro, { start: 10000, tf: '15', signalFn: (_b, _P, i) => (i === 30 ? { side: 'long', strength: 'strong' } : null) });
  const t = r.trades[0];
  const A = P2.atr[30];
  ok('ATR 손절가 = 진입가 − 1.5×ATR', t && t.reason === '손절' && near(t.exit, 100 - 1.5 * A, 1e-9), `${t && t.exit} / ${100 - 1.5 * A}`);
  const lossNoFee = (t.exit - 100) * (t.margin * 10 / 100);
  ok('손절 손실 ≈ 잔고의 1% (수수료 빼고)', near(lossNoFee, -100, 0.01), lossNoFee.toFixed(2));
  ok('ATR 방식은 물타기 안 함', t.stage === 1);
}
// ── 장세(상승/하락/횡보) ──
{
  seed = 21; const B = []; let q = 100; const T0 = 1699999200000 - (1699999200000 % (4 * 3600e3));
  for (let i = 0; i < 3 * 2400; i++) {
    const ph = Math.floor(i / 2400);
    const drift = ph === 0 ? 0.0012 : ph === 1 ? 0 : -0.0012;
    const o = q; q = ph === 1 ? (i === 2400 ? (globalThis.__m = q) : globalThis.__m * (1 + 0.97 * (q / globalThis.__m - 1) + (rnd() - 0.5) * 0.008)) : q * (1 + drift + (rnd() - 0.5) * 0.004);
    B.push({ t: T0 + i * 900e3, o, h: Math.max(o, q) * 1.001, l: Math.min(o, q) * 0.999, c: q, v: 1 });
  }
  const R = bt.regimeOf(B, 900e3);
  const share = (a, z, k) => { let c = 0; for (let i = a; i < z; i++) if (R[i] === k) c++; return c / (z - a); };
  const u = share(800, 2400, 'up'), r = share(3200, 4800, 'range'), d = share(5600, 7200, 'down');
  ok('장세 판별: 오르는 구간=상승장, 오가는 구간=횡보장, 내리는 구간=하락장', u > 0.9 && r > 0.7 && d > 0.9, `상승 ${(u * 100).toFixed(0)}% · 횡보 ${(r * 100).toFixed(0)}% · 하락 ${(d * 100).toFixed(0)}%`);
  const R2 = bt.regimeOf(B.slice(0, 4000), 900e3);
  ok('장세: 그때까지 닫힌 4시간봉만 씀(미래 안 봄)', R2.every((x, i) => x === R[i]));
  const data = { X: { bars: B, P: bt.prepare(B, '15'), fund: [], inst } };
  const res = bt.simulate(data, { ...DEFAULTS.auto, lev: 10, exit: 'atr', slAtr: 1.5, tpAtr: 3, riskPct: 1 }, DEFAULTS.pro, { start: 10000, tf: '15', signalFn: (_b, _P, i) => (i % 97 === 0 && i > 300 ? { side: i % 2 ? 'long' : 'short', strength: 'strong' } : null) });
  const pr = res.perRegime;
  const tagged = pr.up.n + pr.down.n + pr.range.n;
  ok('장세별 거래 수·손익 합 = 전체(장세 모르는 초반 제외)', tagged + res.trades.filter((x) => !x.regime).length === res.n && Math.abs(pr.up.pnl + pr.down.pnl + pr.range.pnl + res.trades.filter((x) => !x.regime).reduce((a, x) => a + x.pnl, 0) - res.trades.reduce((a, x) => a + x.pnl, 0)) < 1e-6, `${tagged}/${res.n}`);
  ok('장세별 기간 비중 합 100%', Math.abs(pr.up.share + pr.down.share + pr.range.share - 100) < 1e-6, [pr.up.share, pr.down.share, pr.range.share].map((x) => x.toFixed(0)).join('/'));
}
console.log(`\n총 ${n}개 중 통과 ${n - fails}개, 실패 ${fails}개`);
