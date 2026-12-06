// 포지션이 들어가거나(진입·추가 진입) 닫히면(익절·손절·청산·수동·다른 기기·앱이 꺼진 동안) 알아채서 알림.
// 마지막으로 본 포지션을 모드별로 이 기기에 저장해 두고, 계좌를 새로 받을 때마다 비교한다.
import { S } from './state.js';
import * as store from './store.js';

const key = () => `posSeen:${S.mode}`;
const self = {};
let first = true;
let silent = false;
// 기기 연동을 처음 연결할 때처럼 남의 데이터를 통째로 받을 땐 한 번 조용히(그 상태를 기준으로)
export const silenceNext = () => { silent = true; };

// 이 기기에서 직접 닫은 건 크게 알리지 않음(토스트만)
export const markSelf = (sym) => { self[sym] = Date.now(); };
export const isSelf = (sym) => !!self[sym] && Date.now() - self[sym] < 20000;

// refresh()가 계좌를 제대로 받은 뒤에만 부름
export function check(onClose, onOpen) {
  const prev = store.lsGet(key(), null);
  const now = {};
  for (const p of S.positions) {
    // seenAt: 이 기기가 이 포지션을 처음 본 때(실전 바이비트의 createdTime은 예전 값일 때가 있어 종료 기록 찾기에 씀)
    const o = prev && prev[p.symbol];
    const seenAt = o && o.side === p.side && o.seenAt ? o.seenAt : Date.now();
    const szAt = o && o.side === p.side && Math.abs(o.size - p.size) <= o.size * 0.001 ? (o.szAt || seenAt) : Date.now();
    now[p.symbol] = { side: p.side, size: p.size, avg: p.avg, tp: p.tp || 0, sl: p.sl || 0, liq: p.liq || 0, lev: p.lev, openedAt: p.openedAt || 0, seenAt, szAt };
  }
  store.lsSet(key(), now);
  const wasFirst = first;
  first = false;
  if (silent) { silent = false; return; }
  if (!prev) return;
  const out = [];
  for (const [sym, o] of Object.entries(prev)) {
    const n = now[sym];
    if (!n || n.side !== o.side) out.push({ sym, o, full: true });
    else if (n.size < o.size * 0.999) out.push({ sym, o, full: false, left: n.size });
  }
  if (out.length) onClose(out, wasFirst);
  // 새로 들어간 포지션 · 추가 진입(물타기)
  const ins = [];
  for (const [sym, n] of Object.entries(now)) {
    const o = prev[sym];
    if (!o || o.side !== n.side) ins.push({ sym, n, add: false });
    else if (n.size > o.size * 1.001) ins.push({ sym, n, add: true });
  }
  if (ins.length && onOpen) onOpen(ins, wasFirst);
}

// 모드를 바꿀 때: 그 모드의 마지막 기록과 비교(그사이 닫힌 것도 알림)
export function resetFirst() { first = true; }

// 이 기기가 이 포지션을 처음 본 때(실전 진입 시각 표시용)
export function seenAt(sym) { const m = store.lsGet(key(), null); return (m && m[sym] && m[sym].seenAt) || 0; }
