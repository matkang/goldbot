// 앱 전체 상태 + 변화 알림
import * as store from './store.js';
import { merge } from './strategy.js';

const listeners = new Set();

export const S = {
  key: null,          // 연결된 키 { apiKey, env, hmac, perms }
  client: null,       // 서명 클라이언트
  market: null,       // 공개 시세
  env: 'demo',        // 키 없을 때 시세 볼 환경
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
