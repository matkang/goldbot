// 사무실 회의(13명) — 공개 시장 데이터만으로 계산하는 판정(외부 AI 없음). 같은 데이터면 같은 결론.
// 분석실 4 → 리서치룸 토론 2라운드 → 스캘핑 데스크(계획·검증) → 리스크 위원회 3 → 수석 트레이더 → 냥사장(PM) 승인
import { rsi, bb, ema, sma, atr } from './ind.js';
import { weather, analyze } from './strategy.js';

const fmt = (p) => (p >= 1000 ? p.toFixed(1) : p >= 10 ? p.toFixed(2) : p >= 1 ? p.toFixed(3) : p.toFixed(5));
const last = (a) => a[a.length - 1];
const pct = (v, d = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
const KO = { long: '롱', short: '숏', flat: '관망' };
const tagOf = (s) => (s >= 1 ? 'LONG' : s <= -1 ? 'SHORT' : 'NEUTRAL');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function technical(b5, b15, b60) {
  const pts = [];
  let score = 0;
  const c5 = b5.map((b) => b.c);
  const r = rsi(c5, 14);
  const band = bb(c5, 20, 2);
  const i = c5.length - 1;
  const pb = (c5[i] - band.lo[i]) / (band.up[i] - band.lo[i] || 1);
  if (r[i] < 30) { score += 2; pts.push({ s: 1, t: `5분봉 RSI ${r[i].toFixed(0)} 과매도` }); }
  else if (r[i] < 42) { score += 1; pts.push({ s: 1, t: `5분봉 RSI ${r[i].toFixed(0)} 눌림` }); }
  else if (r[i] > 70) { score -= 2; pts.push({ s: -1, t: `5분봉 RSI ${r[i].toFixed(0)} 과매수` }); }
  else if (r[i] > 58) { score -= 1; pts.push({ s: -1, t: `5분봉 RSI ${r[i].toFixed(0)} 과열 기미` }); }
  else pts.push({ s: 0, t: `5분봉 RSI ${r[i].toFixed(0)} 중립` });
  if (pb < 0.05) { score += 1; pts.push({ s: 1, t: '볼린저 아래 밴드 닿음' }); }
  else if (pb > 0.95) { score -= 1; pts.push({ s: -1, t: '볼린저 위 밴드 닿음' }); }
  const tr = (bars, name) => {
    const c = bars.map((b) => b.c);
    const e20 = ema(c, 20);
    const e50 = ema(c, 50);
    const j = c.length - 1;
    const slope = ((e20[j] - e20[j - 3]) / e20[j]) * 100;
    const up = e20[j] > e50[j];
    const sc = (up ? 1 : -1) + (slope > 0.05 ? 1 : slope < -0.05 ? -1 : 0);
    pts.push({ s: Math.sign(sc), t: `${name} ${up ? '정배열' : '역배열'}${Math.abs(slope) > 0.05 ? (slope > 0 ? '·기울기 위' : '·기울기 아래') : '·횡보'}` });
    return sc;
  };
  score += tr(b15, '15분봉') + tr(b60, '1시간봉');
  return { score, pts, rsi: r[i], pb, text: pts.map((p) => p.t).join(', ') };
}

function fundamentals(b60, oi, ticker) {
  const pts = [];
  let score = 0;
  const move24 = b60.length >= 25 ? ((last(b60).c / b60[b60.length - 25].c) - 1) * 100 : 0;
  if (oi && oi.length >= 2) {
    const ch = ((last(oi).oi / oi[0].oi) - 1) * 100;
    if (ch > 2 && move24 > 0) { score += 2; pts.push({ s: 1, t: `미결제약정 ${pct(ch, 1)} + 가격 상승 — 새 매수 자금 유입` }); }
    else if (ch > 2 && move24 < 0) { score -= 2; pts.push({ s: -1, t: `미결제약정 ${pct(ch, 1)} + 가격 하락 — 숏이 쌓이는 중` }); }
    else if (ch < -2 && move24 > 0) pts.push({ s: 0, t: `미결제약정 ${pct(ch, 1)} — 숏 청산으로 오른 것(힘 약함)` });
    else if (ch < -2 && move24 < 0) { score += 1; pts.push({ s: 1, t: `미결제약정 ${pct(ch, 1)} — 롱 정리 막바지일 수 있음` }); }
    else pts.push({ s: 0, t: `미결제약정 24시간 ${pct(ch, 1)} — 큰 변화 없음` });
  } else pts.push({ s: 0, t: '미결제약정 데이터 없음' });
  if (Number.isFinite(ticker.funding)) {
    const f = ticker.funding * 100;
    if (f > 0.03) { score -= 1; pts.push({ s: -1, t: `펀딩비 ${f.toFixed(4)}% — 롱 과열` }); }
    else if (f < -0.01) { score += 1; pts.push({ s: 1, t: `펀딩비 ${f.toFixed(4)}% — 숏 과열` }); }
    else pts.push({ s: 0, t: `펀딩비 ${f.toFixed(4)}% — 보통` });
  }
  if (ticker.turnover) pts.push({ s: 0, t: `24시간 거래대금 ${(ticker.turnover / 1e6).toFixed(0)}M USDT` });
  return { score, pts, text: pts.map((p) => p.t).join(', ') };
}

function issues(b5, b60, ticker) {
  const pts = [];
  let score = 0;
  const day = b60.slice(-24);
  const bodies = day.map((b) => (Math.abs(b.c - b.o) / b.o) * 100);
  const big = Math.max(...bodies);
  const bi = bodies.indexOf(big);
  const avgBody = bodies.reduce((a, x) => a + x, 0) / bodies.length;
  if (big > avgBody * 3 && big > 0.6) {
    const up = day[bi].c > day[bi].o;
    const hrs = day.length - 1 - bi;
    score += up ? 1 : -1;
    pts.push({ s: up ? 1 : -1, t: `${hrs === 0 ? '방금' : `${hrs}시간 전`} 1시간봉 ${up ? '급등' : '급락'} ${pct(up ? big : -big, 1)}` });
  }
  const v = b5.slice(-12).reduce((a, b) => a + b.v, 0) / 12;
  const v0 = b5.slice(-60, -12).reduce((a, b) => a + b.v, 0) / 48;
  const vr = v / (v0 || 1);
  const mv = ((last(b5).c / b5[b5.length - 12].o) - 1) * 100;
  if (vr > 1.8) { score += mv > 0 ? 1 : -1; pts.push({ s: mv > 0 ? 1 : -1, t: `최근 1시간 거래량 폭증 ${vr.toFixed(1)}배(${mv > 0 ? '사는 쪽' : '파는 쪽'})` }); }
  const price = last(b5).c;
  if (ticker.high24 && price >= ticker.high24 * 0.998) { score += 1; pts.push({ s: 1, t: '24시간 고점 돌파 시도' }); }
  if (ticker.low24 && price <= ticker.low24 * 1.002) { score -= 1; pts.push({ s: -1, t: '24시간 저점 이탈 시도' }); }
  if (Number.isFinite(ticker.pct) && Math.abs(ticker.pct) > 5) pts.push({ s: Math.sign(ticker.pct), t: `24시간 ${pct(ticker.pct, 1)} 큰 변동` });
  if (!pts.length) pts.push({ s: 0, t: '눈에 띄는 시장 이벤트 없음' });
  return { score, pts, vr, text: pts.map((p) => p.t).join(', ') };
}

function sentiment(ratio, fng) {
  const pts = [];
  let score = 0;
  if (ratio && ratio.length) {
    const b = last(ratio).buy * 100;
    if (b > 62) { score -= 1; pts.push({ s: -1, t: `바이비트 계좌 롱 ${b.toFixed(0)}% — 롱 쏠림(반대 신호)` }); }
    else if (b < 42) { score += 1; pts.push({ s: 1, t: `바이비트 계좌 롱 ${b.toFixed(0)}% — 숏 쏠림(반대 신호)` }); }
    else pts.push({ s: 0, t: `바이비트 계좌 롱 ${b.toFixed(0)}% / 숏 ${(100 - b).toFixed(0)}%` });
  } else pts.push({ s: 0, t: '롱/숏 비율 데이터 없음' });
  if (fng) {
    const KOF = { 'Extreme Fear': '극단적 공포', Fear: '공포', Neutral: '중립', Greed: '탐욕', 'Extreme Greed': '극단적 탐욕' };
    if (fng.value <= 25) { score += 1; pts.push({ s: 1, t: `공포·탐욕 ${fng.value}(${KOF[fng.label] || fng.label}) — 공포 구간` }); }
    else if (fng.value >= 75) { score -= 1; pts.push({ s: -1, t: `공포·탐욕 ${fng.value}(${KOF[fng.label] || fng.label}) — 과열 구간` }); }
    else pts.push({ s: 0, t: `공포·탐욕 ${fng.value}(${KOF[fng.label] || fng.label})` });
  }
  return { score, pts, text: pts.map((p) => p.t).join(', ') };
}

function scalpPlan(b15, bias, livePx) {
  const c = b15.map((b) => b.c);
  const m20 = sma(c, 20);
  const a15 = last(atr(b15, 14));
  const box = b15.slice(-20);
  const hi = Math.max(...box.map((b) => b.h));
  const lo = Math.min(...box.map((b) => b.l));
  const price = livePx || last(c); // 지금 가격 기준(닫힌 15분봉 종가는 최대 15분 전 값이라)
  const dev = ((price / last(m20)) - 1) * 100;
  const pos = (price - lo) / (hi - lo || 1);
  let side = bias;
  if (side === 'flat') side = dev < -0.15 ? 'short' : dev > 0.15 ? 'long' : 'flat';
  let sl = 0;
  if (side === 'short') sl = Math.max(price + a15 * 0.8, hi + a15 * 0.2);
  else if (side === 'long') sl = Math.min(price - a15 * 0.8, lo - a15 * 0.2);
  const dist = sl ? clamp(Math.abs(sl - price), a15 * 0.8, a15 * 2.5) : 0;
  if (sl) sl = side === 'short' ? price + dist : price - dist;
  // 목표는 손절 거리의 2배(익절 2 : 손절 1)
  const tp = side === 'short' ? price - dist * 2 : side === 'long' ? price + dist * 2 : 0;
  const where = pos > 0.8 ? '박스 상단 근처' : pos < 0.2 ? '박스 하단 근처' : '박스 안쪽';
  return {
    side, price, sl, tp, a15, hi, lo, dev,
    text: `15분봉 20선 대비 ${pct(dev)}, 최근 20개 15분봉 박스(${fmt(lo)}~${fmt(hi)}) ${where}. ${side === 'flat' ? '단기 방향이 없어요.' : `단기로는 ${KO[side]} 쪽 — 진입 ${fmt(price)}, 무효화 ${fmt(sl)}, 목표 ${fmt(tp)}.`}`,
  };
}

function guardCheck(plan, lev) {
  if (plan.side === 'flat') return { ok: true, text: '계획이 관망이라 검증할 게 없어요.' };
  const slPct = (Math.abs(plan.sl - plan.price) / plan.price) * 100;
  const atrPct = (plan.a15 / plan.price) * 100;
  const liqPct = (100 / lev) * 0.9;
  const notes = [`15분봉 평균 변동폭 ${atrPct.toFixed(2)}%, 손절 거리 ${slPct.toFixed(2)}%`];
  let ok = true;
  if (slPct >= liqPct) { ok = false; notes.push(`${lev}배면 손절 전에 청산돼요(청산까지 약 ${liqPct.toFixed(1)}%) — 배율을 낮춰야 해요`); }
  else notes.push(`${lev}배 청산 거리(약 ${liqPct.toFixed(1)}%) 안쪽이라 괜찮아요`);
  notes.push(`박스 ${plan.side === 'short' ? '상단' : '하단'}을 15분봉 종가로 넘으면 이 ${KO[plan.side]} 판단의 전제가 깨져요`);
  return { ok, text: `${notes.join('. ')}.`, slPct };
}

// d: { b5, b15, b60, oi, ratio, fng, ticker }
export function meeting(sym, d, cfg) {
  const { b5, b15, b60 } = d;
  if (!b5 || b5.length < 60 || !b15 || b15.length < 60 || !b60 || b60.length < 60) return null;
  const lev = cfg.lev || 20;
  const tk = d.ticker || {};
  const tech = technical(b5, b15, b60);
  const fund = fundamentals(b60, d.oi, tk);
  const iss = issues(b5, b60, tk);
  const sent = sentiment(d.ratio, d.fng);
  const wx = weather(b5);
  const rule = analyze(b5, cfg);
  const steps = [];
  steps.push({ id: 'tech', section: '분석실 보고', tag: tagOf(tech.score), text: tech.text });
  steps.push({ id: 'fund', tag: tagOf(fund.score), text: fund.text });
  steps.push({ id: 'issue', tag: tagOf(iss.score), text: iss.text });
  steps.push({ id: 'mood', tag: tagOf(sent.score), text: sent.text });

  const all = [...tech.pts, ...fund.pts, ...iss.pts, ...sent.pts];
  const bulls = all.filter((p) => p.s > 0).map((p) => p.t);
  const bears = all.filter((p) => p.s < 0).map((p) => p.t);
  const debate = bulls.length - bears.length;
  steps.push({ id: 'bull', section: '리서치룸 토론 · 1라운드', tag: 'BULL', text: bulls.length ? `오를 이유: ${bulls.slice(0, 3).join(' / ')}` : '솔직히 지금은 오를 근거가 약해요.' });
  steps.push({ id: 'bear', tag: 'BEAR', text: bears.length ? `내릴 이유: ${bears.slice(0, 3).join(' / ')}` : '지금은 내릴 근거가 약해요.' });
  steps.push({ id: 'bull', section: '리서치룸 토론 · 2라운드', tag: 'BULL', text: bears.length ? `"${bears[0]}"는 ${tech.rsi < 40 ? '이미 가격에 많이 반영됐어요(RSI 낮음)' : '단기 흔들림일 수 있어요'}.` : '반박할 약세 논거가 없어요.' });
  steps.push({ id: 'bear', tag: 'BEAR', text: bulls.length ? `"${bulls[0]}"만으론 부족해요. ${debate < 0 ? '근거 수도 약세가 더 많아요.' : '근거 수는 밀리지만 추세 확인이 먼저예요.'}` : '반박할 강세 논거가 없어요.' });

  let total = tech.score * 1.2 + fund.score * 0.8 + iss.score * 0.6 + sent.score * 0.6 + clamp(debate, -3, 3) * 0.5;
  if (rule && rule.signal) total += rule.signal.side === 'long' ? 1.5 : -1.5;
  const bias = total >= 1.5 ? 'long' : total <= -1.5 ? 'short' : 'flat';
  const plan = scalpPlan(b15, bias, tk.last);
  steps.push({ id: 'scalp', section: '스캘핑 데스크', tag: plan.side === 'flat' ? 'HOLD' : plan.side.toUpperCase(), text: plan.text });
  const g = guardCheck(plan, lev);
  steps.push({ id: 'guard', tag: g.ok ? 'OK' : 'WARN', text: g.text });

  const side1 = bias;
  const conf = clamp(Math.round(40 + Math.abs(total) * 7), 30, 92);
  const reports = [tech.score, fund.score, iss.score, sent.score];
  const agree = reports.filter((s) => (side1 === 'long' ? s > 0 : side1 === 'short' ? s < 0 : s === 0)).length;
  steps.push({ id: 'chief', section: '수석 트레이더 1차 판정', tag: side1 === 'flat' ? 'HOLD' : side1.toUpperCase(),
    text: side1 === 'flat' ? `의견이 엇갈려요(합계 ${total.toFixed(1)}). 지금은 지켜봅니다.` : `지금은 ${side1 === 'long' ? '오르는' : '내리는'} 쪽으로 봅니다. 보고서 4개 중 ${agree}개가 같은 방향, 확신도 ${conf}%.` });

  const risky = [];
  const worries = [];
  if (wx.tier === 'clear') risky.push('변동성이 낮아 손절이 덜 맞아요');
  if (agree >= 3) risky.push(`보고서 ${agree}개가 같은 방향이에요`);
  if (rule && rule.signal && rule.signal.side === side1) risky.push('진입 규칙 신호도 같은 방향이에요');
  if (wx.tier === 'storm') worries.push('변동성 폭풍 — 손절이 쉽게 맞아요');
  if (side1 === 'long' && tech.rsi > 65) worries.push('이미 많이 올랐어요');
  if (side1 === 'short' && tech.rsi < 35) worries.push('이미 많이 내렸어요');
  if (side1 !== 'flat' && Math.sign(fund.score) === (side1 === 'long' ? -1 : 1)) worries.push('시장 체력은 반대 방향이에요');
  if (side1 !== 'flat' && Math.sign(sent.score) === (side1 === 'long' ? -1 : 1)) worries.push('군중 심리가 반대예요');
  if (!g.ok) worries.push('지금 배율로는 손절 전에 청산될 수 있어요');
  if (iss.vr < 0.6) worries.push('거래량이 말랐어요');
  steps.push({ id: 'aggr', section: '리스크 위원회', tag: 'RISKY', text: side1 === 'flat' ? '판정이 관망이라 밀 기회가 없어요.' : `${(risky.length ? risky : ['1차 비중을 작게 들어가면 됩니다']).join('. ')}.` });
  steps.push({ id: 'safe', tag: 'SAFE', text: worries.length ? `${worries.join('. ')}.` : '특별한 위험 신호는 없어요.' });
  const pass = side1 !== 'flat' && !(worries.length >= 2 && conf < 75) && g.ok;
  steps.push({ id: 'neutral', tag: 'NEUTRAL', text: side1 === 'flat' ? '관망 판정이라 위원회 안건이 없어요.' : pass ? `걱정 ${worries.length}개지만 확신도 ${conf}%라 ${KO[side1]} 판정을 통과시킵니다.` : `걱정이 ${worries.length}개라 이번 ${KO[side1]} 판정은 통과시키지 않습니다.` });

  const final = pass ? side1 : 'flat';
  steps.push({ id: 'pm', section: '최종 승인', tag: final === 'flat' ? 'HOLD' : 'APPROVE',
    text: final === 'flat' ? (side1 === 'flat' ? '관망이다냥. 다음 봉을 기다려.' : '위원회를 못 넘었다냥. 관망.') : `수석 판정 ${KO[final]}을 승인한다냥. 위원회 검토를 거친 판정이야.` });

  const pf = final === 'flat' ? null : { entry: plan.price, sl: plan.sl, tp: plan.tp };
  return {
    sym, at: last(b5).t, price: tk.last || last(b5).c, decidedAt: Date.now(), steps, final, conf: final === 'flat' ? 0 : conf, plan: pf, weather: wx.tier,
    summary: final === 'flat' ? '관망 — 지금은 기다립니다.' : `${final.toUpperCase()} — 지금은 ${final === 'long' ? '오르는' : '내리는'} 쪽으로 봅니다.`,
    planText: pf ? `진입 ${fmt(pf.entry)} · 손절 ${fmt(pf.sl)} · 목표 ${fmt(pf.tp)}` : '',
  };
}
