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
}
export async function saveSettings() { await store.set('settings', S.settings); emit('settings'); }
export async function saveRun() { await store.set('run', S.run); emit('run'); }

export async function log(kind, sym, text) {
  S.logs.unshift({ t: Date.now(), kind, sym, text });
  if (S.logs.length > 300) S.logs.length = 300;
  emit('log');
  try { await store.set('logs', S.logs); } catch { /* 무시 */ }
}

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
