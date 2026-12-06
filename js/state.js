// 앱 전체 상태 + 변화 알림
import * as store from './store.js';
import { merge } from './strategy.js';

const listeners = new Set();

export const S = {
  key: null,          // 연결된 키 { apiKey, env, hmac, perms }
  client: null,       // 서명 클라이언트
  market: null,       // 공개 시세
  env: 'live',        // 시세는 항상 바이비트 실전 시세
  mode: 'paper',      // 'paper' = 모의 투자(키 필요 없음), 'live' = 실전(바이비트 키)
  bars: {},           // sym → 닫힌 5분봉[]
  live: {},           // sym → 진행 중인 봉
  tickers: {},        // sym → { last, mark, pct }
  analysis: {},       // sym → analyze() 결과
  positions: [],
  wallet: null,
  settings: merge(null),
  run: null,          // 오토 모드 실행 상태
  logs: [],
  tags: [],
  meets: {},          // 종목별 마지막 회의 결과(판정 보드·회의 콘솔) — 기기 연동으로 같이 봄           // 진입 기록 { sym, at, src: 'rule'|'office'|'manual' } — 결과를 규칙/회의/수동으로 나눠 보려고
  wsPub: 'closed',
  wsPriv: 'closed',
  err: null,
};

export function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(what) { for (const fn of listeners) { try { fn(what); } catch (e) { console.error(e); } } }

export async function loadSaved() {
  S.settings = merge(await store.get('settings'));
  S.run = await store.get('run');
  S.logs = (await store.get('logs')) || [];
  S.tags = (await store.get('tags')) || [];
  S.meets = (await store.get('meets')) || {};
}
export async function saveSettings() { await store.set('settings', S.settings); emit('settings'); }
export async function saveRun() { await store.set('run', S.run); emit('run'); }

// 같은 말(숫자만 다른 것 포함)이 10분 안에 또 나오면 안 남김 — 1분마다 하는 회의의 '진입 안 함' 같은 말이 기록 300줄을 1시간 만에 채워
// 진입·종료 같은 중요한 기록이 금방 밀려나던 문제. 알림·오류·진입·종료(info·signal 아닌 것)는 늘 남김
const DEDUP_MS = 10 * 60e3;
const shape = (t) => String(t).replace(/[0-9][0-9.,]*/g, '#');
export async function log(kind, sym, text) {
  if (kind === 'info' || kind === 'signal') {
    const k = shape(text); const now = Date.now();
    for (const l of S.logs) { if (now - l.t > DEDUP_MS) break; if (l.sym === sym && l.kind === kind && shape(l.text) === k) return; }
  }
  S.logs.unshift({ t: Date.now(), kind, sym, text });
  if (S.logs.length > 300) S.logs.length = 300;
  emit('log');
  try { await store.set('logs', S.logs); } catch { /* 무시 */ }
}

// 회의 결과 저장(직접 연 회의·오토 회의 모두) — 다른 기기·다시 열었을 때도 판정 보드가 그대로
export async function saveMeet(m) {
  if (!m || !m.sym) return;
  const keep = {
    sym: m.sym, at: m.at, price: m.price, decidedAt: m.decidedAt || Date.now(), final: m.final, conf: m.conf, summary: m.summary, plan: m.plan, weather: m.weather,
    steps: (m.steps || []).map((x) => ({ id: x.id, tag: x.tag, text: x.text, section: x.section })),
  };
  let v;
  try { v = structuredClone({ ...m, steps: keep.steps }); } catch { v = keep; }
  S.meets = { ...S.meets, [m.sym]: v };
  emit('meets');
  try { await store.set('meets', S.meets); } catch { /* 무시 */ }
}

// 이 진입이 어느 쪽(규칙/회의/수동)인지 남김
// meta: 회의 확신도(conf)·방향(side)·연속 판정 수(votes) — 나중에 '확신도별 승률'을 보려고
export async function tagTrade(sym, src, meta = null) {
  S.tags.push({ sym, at: Date.now(), src, ...(meta || {}) });
  if (S.tags.length > 3000) S.tags.splice(0, S.tags.length - 3000);
  try { await store.set('tags', S.tags); } catch { /* 무시 */ }
}
// 끝난 거래의 출처: 같은 종목에서 그 거래가 열릴 때(모르면 닫힐 때) 이전의 가장 최근 진입 기록
// 규칙/회의/수동 구분: 진입 직전 오토가 남긴 꼬리표. 실전 바이비트 createdTime은 예전 값일 때가 있어 기기가 처음 본 때(seenAt)도 씀
export function tagOf(x) {
  const ref = Math.max(x.openedAt || 0, x.seenAt || 0);
  const at = ref ? ref + 5000 : x.at;
  const lo = x.from || (x.seenAt ? x.seenAt - 5 * 60e3 : 0);
  let best = null;
  for (const t of S.tags) if (t.sym === x.symbol && t.at <= at && t.at >= lo && (!best || t.at > best.at)) best = t;
  return best;
}
export function srcOf(x) { const t = tagOf(x); return t ? t.src : 'manual'; }

export const posOf = (sym) => S.positions.find((p) => p.symbol === sym) || null;

// 금액 단위 — 모의 투자 돈에는 (모의)
export const unit = () => (S.mode === 'paper' ? 'USDT(모의)' : 'USDT');
export const modeName = () => (S.mode === 'paper' ? '모의 투자' : '실전');

// 포지션 실시간 손익 — 10초마다 오는 계좌 값 사이에도 현재가로 바로 계산
export function livePnl(p) {
  const t = S.tickers[p.symbol];
  const mark = (t && t.last) || p.mark || p.avg;
  const dir = p.side === 'long' ? 1 : -1;
  const upl = (mark - p.avg) * p.size * dir;
  const im = p.im || (p.size * p.avg) / (p.lev || 1);
  return { mark, upl, roe: im ? (upl / im) * 100 : 0, move: ((mark / p.avg) - 1) * 100 * dir };
}
