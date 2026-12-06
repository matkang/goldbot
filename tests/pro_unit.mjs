// 프로 기능(3.3.0) 단위 테스트 — 폭풍 비중 줄임·거미줄 계산·설정 옮기기·분석 근거  —  node pro_unit.mjs
import { firstPctFor, webPlan, webWant, merge, DEFAULTS } from '../js/strategy.js';
import { evidence, meeting, newsTone, newsScore, NEWS_W } from '../js/analysis.js';
globalThis.GD_TEST_OPEN = true; // 주말에 돌려도 시장 열림(쉬는 시간은 mkt_unit.mjs에서 따로)

let pass = 0, total = 0;
const check = (name, ok, info = '') => { total++; if (ok) pass++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${info}`}`); };

// ── 폭풍 비중 줄임 ──
const pro = { stormOn: true, stormFirstCut: 30 };
check('P1 폭풍+켬 → 1차 비중 30% 줄임', Math.abs(firstPctFor(10, 'storm', pro) - 7) < 1e-9, firstPctFor(10, 'storm', pro));
check('P2 흐림·맑음이면 그대로', firstPctFor(10, 'cloudy', pro) === 10 && firstPctFor(10, 'clear', pro) === 10);
check('P3 꺼져 있으면 폭풍이어도 그대로', firstPctFor(10, 'storm', { ...pro, stormOn: false }) === 10);
check('P4 50% 줄임', Math.abs(firstPctFor(20, 'storm', { stormOn: true, stormFirstCut: 50 }) - 10) < 1e-9);

// ── 설정 옮기기(예전 사용자) ──
const d = merge(null);
check('P5 새 기본값: 거미줄·속도 조절 꺼짐, 멀티 켬, 10칸', d.pro.web === false && d.pro.addSpeed === false && d.pro.multi === true && d.pro.webN === 10 && d.pro.stormOn === false, JSON.stringify(d.pro));
const old = merge({ auto: DEFAULTS.auto, pro: { on: true, levByWeather: { clear: 30, cloudy: 20, storm: 10 }, v: 2, stormFirstCut: 30 } });
check('P6 예전에 프로(날씨별 배율)를 켰던 사람 → 폭풍 비중 줄임도 켜진 채로', old.pro.stormOn === true && old.pro.on === true, JSON.stringify(old.pro));
const old2 = merge({ auto: DEFAULTS.auto, pro: { on: false, v: 2 } });
check('P7 프로를 안 켰던 사람 → 폭풍 비중 줄임 꺼짐', old2.pro.stormOn === false);
const kept = merge({ auto: DEFAULTS.auto, pro: { on: true, stormOn: false, web: true, multi: false, webN: 99, v: 3 } });
check('P8 새 칸은 저장한 대로(on이어도 stormOn 끈 건 유지) · 칸 수는 2~20', kept.pro.stormOn === false && kept.pro.web === true && kept.pro.multi === false && kept.pro.webN === 20, JSON.stringify(kept.pro));

// ── 거미줄 칸 나누기 ──
const inst = { step: '0.001', minQty: 0.001, minNotional: 5, tick: '0.1' };
const wp = webPlan({ qty: 0.1, price: 60000, n: 10, inst, slDist: 600 });
check('P9 0.1개 → 10칸(0.01개씩), 칸 간격 = 손절 거리 절반 ÷ 9', wp && wp.n === 10 && Math.abs(wp.slice - 0.01) < 1e-9 && Math.abs(wp.gap - 300 / 9) < 1e-9, JSON.stringify(wp));
const wp2 = webPlan({ qty: 0.009, price: 2000, n: 10, inst, slDist: 20 }); // 5달러 ÷ 2000 = 0.0025 → 한 칸 최소 0.003개
check('P10 너무 작으면(최소 주문 5달러) 칸 수를 줄임', wp2 && wp2.n === 3 && Math.abs(wp2.slice - 0.003) < 1e-9, JSON.stringify(wp2));
check('P11 한 칸도 못 나누면 null', webPlan({ qty: 0.0001, price: 60000, n: 10, inst, slDist: 600 }) === null);
check('P12 손절 거리 없으면 null', webPlan({ qty: 0.1, price: 60000, n: 10, inst, slDist: 0 }) === null);

// ── 거미줄 채우기 ──
const now = 1_000_000_000;
const w = { n: 10, slice: 0.01, gap: 10, first: 100, at: now, done: 1 };
check('P13 롱: 안 밀렸으면 1칸', webWant(w, 'long', 100, 100, now) === 1);
check('P14 롱: 25 밀리면 3칸(첫 칸 + 2칸)', webWant(w, 'long', 75, 90, now + 60e3) === 3, webWant(w, 'long', 75, 90, now + 60e3));
check('P15 롱: 많이 밀려도 10칸까지만', webWant(w, 'long', 0, 50, now) === 10);
check('P16 숏: 값이 오르면(불리) 칸이 늘어남', webWant(w, 'short', 121, 110, now) === 3);
check('P17 롱: 값이 올라가면(유리) 더 안 채움', webWant(w, 'long', 105, 100, now + 60e3) === 1);
check('P18 5분 지나고 지금 값이 평단보다 유리(롱: 평단 아래) → 다 채움', webWant(w, 'long', 99, 100, now + 5 * 60e3) === 10);
check('P19 5분 지나도 평단보다 불리(롱: 평단 위)면 안 채움', webWant(w, 'long', 101, 100, now + 6 * 60e3) === 1);
check('P20 숏: 5분 지나고 평단 위면 다 채움', webWant(w, 'short', 101, 100, now + 5 * 60e3) === 10);

// ── 분석 근거 ──
function mk(n, ms, step, start = 100, vol = 10) {
  const out = []; let p = start; const t0 = Date.UTC(2026, 10, 1);
  for (let i = 0; i < n; i++) { const o = p; p = p * (1 + step + Math.sin(i / 3) * 0.002); out.push({ t: t0 + i * ms, o, h: Math.max(o, p) * 1.001, l: Math.min(o, p) * 0.999, c: p, v: vol + (i % 5) }); }
  return out;
}
const b5 = mk(300, 300e3, 0.0004); const b15 = mk(300, 900e3, 0.0008); const b60 = mk(500, 3600e3, 0.001);
const px = b5[b5.length - 1].c;
const ev = evidence({ b5, b15, b60, ticker: { last: px, high24: px * 1.02, low24: px * 0.97 } });
check('P21 1시간 박스(최근 20봉 최고·최저) · 폭 %', ev.box1h.hi > ev.box1h.lo && ev.box1h.w > 0 && ['in', 'above', 'below'].includes(ev.box1h.where), JSON.stringify(ev.box1h));
check('P22 볼린저 상단 > 중심 > 하단', ev.bb5.up > ev.bb5.mid && ev.bb5.mid > ev.bb5.lo, JSON.stringify(ev.bb5));
check('P23 오르는 봉 → EMA20/50/200 정배열', ev.ema5.order === 'up', JSON.stringify(ev.ema5));
check('P24 15분 모멘텀·거래량 20봉 대비 숫자', Number.isFinite(ev.mom15.pct) && Number.isFinite(ev.vol20.x) && ev.vol20.x > 0, JSON.stringify([ev.mom15, ev.vol20]));
check('P25 24시간 고저 안 위치 %', ev.day24 && Math.abs(ev.day24.pos - 60) < 0.5, JSON.stringify(ev.day24));
check('P26 1시간봉 480개 넘으면 20일선 계산(일봉 없을 때)', Number.isFinite(ev.dev20d) && ev.ma20d > 0, String(ev.dev20d));
const ev2 = evidence({ b5, b15, b60: b60.slice(-100), ticker: { last: px } });
check('P27 일봉·1시간봉 모자라면 20일선 비움 · 24시간 고저 없으면 비움', ev2.dev20d === null && !ev2.day24);
const bD = mk(30, 86400e3, 0.01, 50);
const ev3 = evidence({ b5, b15, b60: b60.slice(-100), bD, ticker: { last: px } });
check('P28 일봉 있으면 20일선은 일봉으로', Number.isFinite(ev3.dev20d));
const mt = meeting('XAUUSDT', { b5, b15, b60, ticker: { last: px }, oi: [], ratio: null, fng: null }, { lev: 20 });
check('P29 회의 결과에 근거(ev) 같이 · 분석실 보고에 1시간 박스·EMA 배열·거래량', mt && mt.ev && mt.ev.box1h && /1시간 박스/.test(mt.steps[0].text) && /EMA20\/50\/200/.test(mt.steps[0].text) && /거래량 20봉 평균/.test(mt.steps[0].text), mt && mt.steps[0].text);

check('P30 근거에 실제 판정 점수(합계·보고서별·규칙 신호) · 추세(참고)', mt.ev.score && Number.isFinite(mt.ev.score.total) && Number.isFinite(mt.ev.score.tech) && 'rule' in mt.ev.score && mt.ev.h1 === 'up', JSON.stringify(mt.ev.score) + ' h1 ' + mt.ev.h1);
check('P31 판정은 예전 방식(점수 합계 ±1.5) — 합계와 판정 방향이 맞음', (mt.ev.score.total >= 1.5 ? mt.final !== 'short' : mt.ev.score.total <= -1.5 ? mt.final !== 'long' : mt.final === 'flat'), `${mt.ev.score.total} → ${mt.final}`);
// ── 뉴스 반영(3.3.1) ──
check('P32 새 기본값: 뉴스 반영 꺼짐 · 예전 설정도 꺼진 채로', merge(null).pro.news === false && merge({ auto: DEFAULTS.auto, pro: { on: true, v: 3 } }).pro.news === false);
check('P33 제목 낱말: 나쁜 뉴스 -1 · 좋은 뉴스 +1 · 두 쪽 다 있으면 0 · 엇갈림 0 · 낱말 없으면 0',
  newsTone('양자 공포에 비트코인 4만달러대로 급락…알트코인도 하락') === -1 && newsTone('이더리움(ETH) 5.13% 올라') === 1
  && newsTone('[시세] 솔라나(SOL) 급락 뒤 반등…60.16달러 넘을까') === 0 && newsTone('반등 시도에 엇갈린 시선') === 0 && newsTone('USDC, 솔라나서 2억5000만개 추가 발행') === 0);
const tNow = Date.now();
const N = (t, h = 1) => ({ title: t, at: tNow - h * 3600e3 });
const ns = newsScore([N('비트코인 급락'), N('해킹 우려'), N('ETF 유출'), N('대량 청산'), N('5% 올라'), N('급락 뒤 반등'), N('비트코인 폭락', 13)], tNow);
check('P34 최근 12시간만 셈(13시간 전 뉴스 빼고) · 나쁜 4 좋은 1 → -1', ns.n === 6 && ns.down === 4 && ns.up === 1 && ns.score === -1, JSON.stringify(ns));
check('P35 차이 1개면 0 · 4개면 ±2 · 뉴스 없으면 0', newsScore([N('급락'), N('반등'), N('하락')], tNow).score === 0 && newsScore([N('상승'), N('급등'), N('돌파'), N('회복')], tNow).score === 2 && newsScore([], tNow).score === 0 && newsScore(null, tNow).score === 0);
const dm = { b5, b15, b60, ticker: { last: px }, oi: [], ratio: null, fng: null };
const off = meeting('XAUUSDT', dm, { lev: 20 });
const off2 = meeting('XAUUSDT', { ...dm, news: undefined, newsOn: false }, { lev: 20 });
check('P36 뉴스 반영 끔 → 판정·점수·단계가 예전과 똑같음', off.final === mt.final && off.ev.score.total === mt.ev.score.total && off.steps.length === mt.steps.length && off2.ev.score.total === mt.ev.score.total && off.ev.score.news === null && !off.ev.news && !off.steps.some((x) => /뉴스\(최근/.test(x.text)));
const bad = [N('비트코인 급락'), N('해킹 우려'), N('ETF 유출'), N('대량 청산')];
const on = meeting('XAUUSDT', { ...dm, news: bad, newsOn: true }, { lev: 20 });
check('P37 뉴스 반영 켬 → 합계에 뉴스 점수 × 0.4(나쁜 4 → -2 → -0.8) · 이슈 분석 단계 하나 더', Math.abs(on.ev.score.total - (mt.ev.score.total - 2 * NEWS_W)) < 1e-9 && on.ev.score.news === -2 && on.steps.length === mt.steps.length + 1 && on.steps.some((x) => x.id === 'issue' && /나쁜 뉴스 4개 → 뉴스 점수 -2/.test(x.text)), `${on.ev.score.total} vs ${mt.ev.score.total}`);
const miss = meeting('XAUUSDT', { ...dm, news: null, newsOn: true }, { lev: 20 });
check('P38 켰는데 뉴스를 못 받으면 → 뉴스 빼고 판정(점수 그대로) · 못 받았다고 말함', miss.ev.score.total === mt.ev.score.total && miss.ev.news && miss.ev.news.miss === true && miss.steps.some((x) => /뉴스를 못 받아서/.test(x.text)));
console.log(`\n총 ${total}개 중 통과 ${pass}개`);
if (pass !== total) process.exit(1);
