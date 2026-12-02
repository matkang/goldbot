// 사무실 회의 — 지표만으로 계산하는 판정(외부 AI 없음). 같은 데이터면 항상 같은 결론.
// 분석팀 3명 → 수석 트레이더 1차 판정 → 리스크 2명 → 냥사장 최종 승인
import { rsi, bb, ema, atr } from './ind.js';
import { analyze, weather, short } from './strategy.js';

const fmt = (p) => (p >= 1000 ? p.toFixed(1) : p >= 10 ? p.toFixed(2) : p >= 1 ? p.toFixed(3) : p.toFixed(5));
const last = (a) => a[a.length - 1];
const SIDE = { long: '롱', short: '숏', flat: '관망' };

function chartView(b5) {
  const c = b5.map((b) => b.c);
  const r = rsi(c, 14);
  const band = bb(c, 20, 2);
  const i = c.length - 1;
  const pctB = (c[i] - band.lo[i]) / (band.up[i] - band.lo[i] || 1);
  let score = 0;
  const why = [];
  if (r[i] < 30) { score += 2; why.push(`RSI ${r[i].toFixed(0)} 과매도`); }
  else if (r[i] < 42) { score += 1; why.push(`RSI ${r[i].toFixed(0)} 눌림`); }
  else if (r[i] > 70) { score -= 2; why.push(`RSI ${r[i].toFixed(0)} 과매수`); }
  else if (r[i] > 58) { score -= 1; why.push(`RSI ${r[i].toFixed(0)} 과열 기미`); }
  else why.push(`RSI ${r[i].toFixed(0)} 중립`);
  if (pctB < 0.05) { score += 1; why.push('볼린저 아래 밴드에 닿음'); }
  else if (pctB > 0.95) { score -= 1; why.push('볼린저 위 밴드에 닿음'); }
  else why.push(`밴드 ${pctB < 0.5 ? '중간선 아래' : '중간선 위'}`);
  if (r[i] > r[i - 1] && r[i - 1] < 35) { score += 1; why.push('RSI 반등 시작'); }
  if (r[i] < r[i - 1] && r[i - 1] > 65) { score -= 1; why.push('RSI 꺾임 시작'); }
  return { score, text: `5분봉 ${why.join(', ')}`, rsi: r[i], pctB };
}

function trendView(b15, b60) {
  const t = (bars, name) => {
    const c = bars.map((b) => b.c);
    const e20 = ema(c, 20);
    const e50 = ema(c, 50);
    const i = c.length - 1;
    const slope = (e20[i] - e20[i - 3]) / e20[i] * 100;
    const up = e20[i] > e50[i];
    return { s: (up ? 1 : -1) + (slope > 0.05 ? 1 : slope < -0.05 ? -1 : 0), txt: `${name} ${up ? '정배열' : '역배열'}${Math.abs(slope) > 0.05 ? (slope > 0 ? '·기울기 위' : '·기울기 아래') : '·횡보'}` };
  };
  const a = t(b15, '15분봉');
  const b = t(b60, '1시간봉');
  return { score: a.s + b.s, text: `${a.txt}, ${b.txt}` };
}

function volumeView(b5) {
  const n = b5.length;
  const recent = b5.slice(n - 12);
  const prev = b5.slice(n - 36, n - 12);
  const avg = (a) => a.reduce((s, b) => s + b.v, 0) / (a.length || 1);
  const ratio = avg(recent) / (avg(prev) || 1);
  const move = (last(recent).c - recent[0].o) / recent[0].o * 100;
  let score = 0;
  let txt;
  if (ratio > 1.3) { score = move > 0 ? 2 : -2; txt = `최근 1시간 거래량이 직전의 ${ratio.toFixed(2)}배 — ${move > 0 ? '사는 힘' : '파는 힘'}이 실려요`; }
  else if (ratio < 0.7) { score = move > 0 ? -1 : 1; txt = `거래량 ${ratio.toFixed(2)}배로 약해요 — 지금 ${move > 0 ? '오름' : '내림'}은 힘이 빠질 수 있어요`; }
  else { score = move > 0.15 ? 1 : move < -0.15 ? -1 : 0; txt = `거래량 보통(${ratio.toFixed(2)}배), 1시간 ${move >= 0 ? '+' : ''}${move.toFixed(2)}%`; }
  return { score, text: txt, ratio };
}

const stanceOf = (s) => (s >= 1 ? 'long' : s <= -1 ? 'short' : 'flat');
const tagOf = (s) => (s >= 1 ? 'LONG' : s <= -1 ? 'SHORT' : 'NEUTRAL');

// bars: { b5, b15, b60 } 닫힌 봉, cfg: 오토 설정(익절·배율)
export function meeting(sym, bars, cfg) {
  const { b5, b15, b60 } = bars;
  if (!b5 || b5.length < 60 || !b15 || b15.length < 60 || !b60 || b60.length < 60) return null;
  const ch = chartView(b5);
  const tr = trendView(b15, b60);
  const vo = volumeView(b5);
  const wx = weather(b5);
  const rule = analyze(b5, cfg);
  const price = last(b5).c;
  const steps = [];
  steps.push({ id: 'chart', section: '분석팀 보고', tag: tagOf(ch.score), text: ch.text });
  steps.push({ id: 'trend', tag: tagOf(tr.score), text: tr.text });
  steps.push({ id: 'volume', tag: tagOf(vo.score), text: vo.text });

  // 수석: 가중 합(차트 1.2, 추세 1, 거래량 0.8) + 규칙 신호 보너스
  let total = ch.score * 1.2 + tr.score + vo.score * 0.8;
  if (rule && rule.signal) total += rule.signal.side === 'long' ? 2 : -2;
  const side1 = total >= 1.5 ? 'long' : total <= -1.5 ? 'short' : 'flat';
  const conf = Math.min(95, Math.round(40 + Math.abs(total) * 9));
  const agree = [ch.score, tr.score, vo.score].filter((s) => stanceOf(s) === side1).length;
  steps.push({
    id: 'chief', section: '수석 트레이더 1차 판정', tag: side1.toUpperCase() === 'FLAT' ? 'HOLD' : side1.toUpperCase(),
    text: side1 === 'flat' ? `신호가 엇갈려요(합계 ${total.toFixed(1)}). 지금은 지켜봅니다.` : `${SIDE[side1]} 쪽으로 봅니다. 셋 중 ${agree}명이 같은 방향, 확신도 ${conf}%.${rule && rule.signal ? ' 진입 규칙 신호도 켜졌어요.' : ''}`,
  });

  // 리스크
  const a = atr(b5, 14);
  const at = last(a);
  const risky = [];
  const safe = [];
  if (wx.tier === 'clear') risky.push('변동성이 낮아 배율을 써도 됩니다');
  if (wx.tier === 'storm') safe.push('변동성 폭풍 — 손절이 쉽게 맞아요');
  if (side1 !== 'flat' && agree === 3) risky.push('세 분석이 다 같은 방향이에요');
  if (side1 === 'long' && tr.score < 0) safe.push('큰 추세는 아래쪽이에요(역추세)');
  if (side1 === 'short' && tr.score > 0) safe.push('큰 추세는 위쪽이에요(역추세)');
  if (side1 === 'long' && ch.rsi > 65) safe.push('이미 많이 올랐어요');
  if (side1 === 'short' && ch.rsi < 35) safe.push('이미 많이 내렸어요');
  if (vo.ratio < 0.7) safe.push('거래량이 약해요');
  if (!risky.length) risky.push(side1 === 'flat' ? '기회는 다음 봉에도 와요' : '1차 비중은 작게 들어가면 됩니다');
  if (!safe.length) safe.push('특별한 위험 신호는 없어요');
  steps.push({ id: 'aggr', section: '리스크 회의', tag: 'RISKY', text: risky.join('. ') });
  steps.push({ id: 'safe', tag: 'SAFE', text: safe.join('. ') });

  // 냥사장 최종
  const worries = safe.filter((x) => x !== '특별한 위험 신호는 없어요').length;
  let final = side1;
  let bossTxt;
  if (side1 === 'flat') bossTxt = '이번엔 관망이다냥. 다음 봉을 기다려.';
  else if (worries >= 2 && conf < 75) { final = 'flat'; bossTxt = `걱정이 ${worries}개나 있다냥. ${SIDE[side1]} 판정은 보류, 관망.`; }
  else bossTxt = `${SIDE[side1]} 승인이다냥. ${worries ? '블루 걱정도 기억해 둬.' : '깔끔해.'}`;
  steps.push({ id: 'boss', section: '사장 최종 승인', tag: final === 'flat' ? 'HOLD' : 'APPROVE', text: bossTxt });

  const lev = cfg.lev || 20;
  const dir = final === 'long' ? 1 : -1;
  const plan = final === 'flat' ? null : {
    entry: price,
    sl: price - dir * at * 2.5,
    tp: price * (1 + dir * (cfg.tpPct || 10) / 100 / lev),
  };
  return {
    sym, at: last(b5).t, price, steps, final, conf, plan, weather: wx.tier,
    summary: final === 'flat' ? '관망 — 지금은 기다립니다' : `${final.toUpperCase()} — 지금은 ${final === 'long' ? '오르는' : '내리는'} 쪽으로 봅니다`,
    planText: plan ? `진입 ${fmt(plan.entry)} · 손절 ${fmt(plan.sl)} · 목표 ${fmt(plan.tp)}` : '',
    title: `${short(sym)} 회의`,
  };
}

// 신호 결과(정직한 백테스트): 과거 5분봉에서 진입 규칙 신호가 났던 곳마다 실제로 어떻게 끝났는지.
// 익절 = 설정 익절(ROE%), 손절 = 같은 거리의 2배, 4시간 안에 둘 다 안 닿으면 시간 종료.
export function signalResults(sym, b5, cfg, max = 12) {
  if (!b5 || b5.length < 120) return [];
  const lev = cfg.lev || 20;
  const tpMove = (cfg.tpPct || 10) / 100 / lev;
  const slMove = tpMove * 2;
  const out = [];
  let skipUntil = -1;
  for (let i = 80; i < b5.length - 1; i += 1) {
    if (i <= skipUntil) continue;
    const a = analyze(b5.slice(Math.max(0, i - 299), i + 1), cfg);
    if (!a || !a.signal) continue;
    const side = a.signal.side;
    const entry = b5[i].c;
    const tp = side === 'long' ? entry * (1 + tpMove) : entry * (1 - tpMove);
    const sl = side === 'long' ? entry * (1 - slMove) : entry * (1 + slMove);
    let res = null;
    let j = i + 1;
    for (; j < b5.length && j <= i + 48; j += 1) {
      const b = b5[j];
      const hitSl = side === 'long' ? b.l <= sl : b.h >= sl;
      const hitTp = side === 'long' ? b.h >= tp : b.l <= tp;
      if (hitSl) { res = { kind: 'sl', roe: -(cfg.tpPct || 10) * 2 }; break; } // 같은 봉이면 손절로 침(보수적)
      if (hitTp) { res = { kind: 'tp', roe: cfg.tpPct || 10 }; break; }
    }
    if (!res) {
      if (j - i <= 48 && j >= b5.length) { res = { kind: 'open', roe: ((b5[b5.length - 1].c / entry - 1) * (side === 'long' ? 1 : -1)) * 100 * lev }; }
      else { const ex = b5[Math.min(i + 48, b5.length - 1)].c; res = { kind: 'time', roe: ((ex / entry - 1) * (side === 'long' ? 1 : -1)) * 100 * lev }; }
    }
    out.push({ sym, side, at: b5[i].t, entry, strength: a.signal.strength, ...res });
    skipUntil = j;
  }
  return out.slice(-max).reverse();
}
