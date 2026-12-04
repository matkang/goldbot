// @ts-nocheck — 앱 JS 모듈을 그대로 쓰는 서버라 타입 검사는 끔
// 바이트데스크 서버 공용 — 앱의 모듈(app/*.js)을 그대로 불러와 같은 규칙으로 계산한다.
// 저장은 public.kv(사용자별 key → value, rev). 동시에 고치면 rev가 달라 다시 시도.
const SB_URL = Deno.env.get('SUPABASE_URL')!;
let SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
if (!SB_KEY) { try { const ks = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); SB_KEY = Object.values(ks)[0] as string || ''; } catch { /* 없음 */ } }
const authH = () => (SB_KEY.startsWith('sb_secret_') ? { apikey: SB_KEY } : { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` });

export async function rest(path: string, opt: RequestInit = {}) {
  const r = await fetch(`${SB_URL}${path}`, { ...opt, headers: { ...authH(), 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`DB ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
export async function secret(key: string) {
  const rows = await rest(`/rest/v1/app_secret?key=eq.${key}&select=value`);
  return rows && rows[0] ? rows[0].value : null;
}
export async function userFromJwt(auth: string | null) {
  if (!auth) return null;
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}
export async function adminUsers() {
  const r = await fetch(`${SB_URL}/auth/v1/admin/users?per_page=50`, { headers: authH() });
  const j = await r.json();
  return j.users || [];
}
export async function adminCreateUser(email: string, password: string) {
  const r = await fetch(`${SB_URL}/auth/v1/admin/users`, { method: 'POST', headers: { ...authH(), 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.msg || j.message || j.error_description || `가입 실패 ${r.status}`);
  return j;
}

export const KEYS = ['settings', 'paper', 'run', 'logs', 'tags', 'meets', 'prefs'];
type Row = { value: unknown; rev: number };
export async function loadKv(uid: string): Promise<Record<string, Row>> {
  const rows = await rest(`/rest/v1/kv?user_id=eq.${uid}&select=key,value,rev`);
  const out: Record<string, Row> = {};
  for (const r of rows) out[r.key] = { value: r.value, rev: r.rev };
  return out;
}
// 바뀐 key만 rev 조건으로 저장. 누가 먼저 고쳤으면 false
export async function saveKv(uid: string, before: Record<string, Row>, after: Record<string, unknown>) {
  for (const [key, value] of Object.entries(after)) {
    const b = before[key];
    if (b && JSON.stringify(b.value) === JSON.stringify(value)) continue;
    if (b) {
      const r = await rest(`/rest/v1/kv?user_id=eq.${uid}&key=eq.${key}&rev=eq.${b.rev}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ value, rev: b.rev + 1, updated_at: new Date().toISOString() }),
      });
      if (!r || !r.length) return false;
    } else {
      try {
        await rest('/rest/v1/kv', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: uid, key, value, rev: 1 }) });
      } catch { return false; }
    }
  }
  return true;
}

// ── 앱 모듈: 앱 코드(GitHub)를 그대로 씀
//    · 배포할 때 넣어 둔 커밋(아래 import)이 기본
//    · 앱을 올릴 때 같이 올라가는 server.json의 커밋이 다르면, 그 커밋의 앱 코드를 받아 바꿔 씀(5분마다 확인)
//      → 앱 엔진을 고치면 서버도 다시 배포 없이 같은 코드로. 받기·실행에 실패하면 기본 코드 그대로
const BUNDLED = '4b054845550fa39d16eeb915207085483566777b';
import * as store0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@4b054845550fa39d16eeb915207085483566777b/bytedesk/js/store.js';
import * as state0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@4b054845550fa39d16eeb915207085483566777b/bytedesk/js/state.js';
import * as strategy0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@4b054845550fa39d16eeb915207085483566777b/bytedesk/js/strategy.js';
import * as bybit0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@4b054845550fa39d16eeb915207085483566777b/bytedesk/js/bybit.js';
import * as paper0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@4b054845550fa39d16eeb915207085483566777b/bytedesk/js/paper.js';
import * as engine0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@4b054845550fa39d16eeb915207085483566777b/bytedesk/js/engine.js';
import * as analysis0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@4b054845550fa39d16eeb915207085483566777b/bytedesk/js/analysis.js';
const M0 = { commit: BUNDLED, how: 'bundled', store: store0, state: state0, strategy: strategy0, bybit: bybit0, paper: paper0, engine: engine0, analysis: analysis0, market: bybit0.createMarket('live') };
const PIN_URL = 'https://matkang.github.io/goldbot/bytedesk/server.json';
const ORDER = ['ind', 'store', 'strategy', 'bybit', 'state', 'paper', 'analysis', 'engine'];

// ES 모듈 글(import/export)을 함수로 바꿔 실행 — 앱 모듈은 단순한 꼴만 씀
export function toFactory(src: string) {
  const names: string[] = [];
  let body = src.replace(/^import \* as (\w+) from '\.\/(\w+)\.js';?/gm, (_m, v, f) => `const ${v} = __req('${f}');`)
    .replace(/^import \{([^}]+)\} from '\.\/(\w+)\.js';?/gm, (_m, v, f) => `const {${v.replace(/\s+as\s+/g, ': ')}} = __req('${f}');`)
    .replace(/^export (async function\*?|function\*?|const|class) (\w+)/gm, (_m, k, n) => { names.push(n); return `${k} ${n}`; });
  if (/^\s*(import|export)\b/m.test(body)) throw new Error('모르는 import/export 꼴');
  body = `"use strict";\n${body}\nreturn { ${names.join(', ')} };`;
  return new Function('__req', body);
}
export async function loadCommit(commit: string) {
  const base = `https://cdn.jsdelivr.net/gh/matkang/goldbot@${commit}/bytedesk/js/`;
  const srcs = await Promise.all(ORDER.map(async (n) => {
    const r = await fetch(`${base}${n}.js`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${n}.js ${r.status}`);
    return r.text();
  }));
  const reg: Record<string, any> = {};
  const req = (f: string) => { if (!reg[f]) throw new Error(`${f}.js 순서 문제`); return reg[f]; };
  ORDER.forEach((n, i) => { reg[n] = Object.freeze(toFactory(srcs[i])(req)); });
  for (const k of ['serverTick', 'init']) if (typeof reg.engine[k] !== 'function') throw new Error(`engine.${k} 없음`);
  return { commit, how: 'remote', store: reg.store, state: reg.state, strategy: reg.strategy, bybit: reg.bybit, paper: reg.paper, engine: reg.engine, analysis: reg.analysis, market: reg.bybit.createMarket('live') };
}
let M: any = M0;
let pinAt = 0;
let failed: Record<string, number> = {};
export let modsErr = '';
export async function mods() {
  if (Date.now() - pinAt < 5 * 60e3) return M;
  pinAt = Date.now();
  let want = M.commit;
  try {
    const r = await fetch(`${PIN_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(5000) });
    if (r.ok) { const j = await r.json(); if (j && /^[0-9a-f]{40}$/.test(j.commit)) want = j.commit; }
  } catch { /* 못 받으면 쓰던 것 그대로 */ }
  if (want === M.commit) return M;
  if (want === BUNDLED) { M = M0; return M; }
  if (failed[want] && Date.now() - failed[want] < 30 * 60e3) return M;
  try { M = await loadCommit(want); modsErr = ''; } catch (e) { failed[want] = Date.now(); modsErr = String((e as Error).message || e); }
  return M;
}

// ── 실전 키 서버 보관: 서버 비밀값(서비스 키)에서 뽑은 열쇠로 AES-GCM 잠금(클라이언트는 이 표를 못 읽음)
let aesKey: CryptoKey | null = null;
async function serverKey() {
  if (aesKey) return aesKey;
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(SB_KEY), 'HKDF', false, ['deriveKey']);
  aesKey = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('bytedesk-live-key-v1'), info: new Uint8Array() }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return aesKey;
}
const b64 = (u8: Uint8Array) => { let s = ''; for (const c of u8) s += String.fromCharCode(c); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function sealServer(obj: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await serverKey(), new TextEncoder().encode(JSON.stringify(obj))));
  return { ct: b64(ct), iv: b64(iv) };
}
export async function openServer(row: { ct: string; iv: string }) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(row.iv) }, await serverKey(), unb64(row.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}

// ── 텔레그램 ──────────────────────────────────────────────────
export async function getNotify(uid: string) {
  const rows = await rest(`/rest/v1/notify?user_id=eq.${uid}&select=*`);
  return rows && rows[0] ? rows[0] : null;
}
export async function putNotify(uid: string, patch: Record<string, unknown>) {
  await rest('/rest/v1/notify?on_conflict=user_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: uid, ...patch }) });
}
export async function tgCall(token: string, method: string, body: Record<string, unknown> = {}) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.description || `텔레그램 오류 ${r.status}`);
  return j.result;
}
export async function tgSend(n: any, text: string) {
  if (!n || !n.tg_token || !n.tg_chat) return;
  try { await tgCall(n.tg_token, 'sendMessage', { chat_id: n.tg_chat, text, disable_web_page_preview: true }); } catch { /* 알림 실패는 매매에 영향 없음 */ }
}

// ── 끝난 거래 기록(개수 제한 없음) ────────────────────────────
export async function lastTradeAt(uid: string, mode: string) {
  const rows = await rest(`/rest/v1/trades?user_id=eq.${uid}&mode=eq.${mode}&select=at&order=at.desc&limit=1`);
  return rows && rows[0] ? Number(rows[0].at) : 0;
}
export async function putTrades(rows: any[]) {
  if (!rows.length) return;
  await rest('/rest/v1/trades?on_conflict=user_id,mode,sym,at', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
}
// 모의 계좌 기록(hist)에서 아직 안 올린 것만 올림
export async function syncPaperTrades(uid: string, st: any, srcOf: (x: any) => string) {
  if (!st || !st.hist || !st.hist.length) return [];
  const last = await lastTradeAt(uid, 'paper');
  const fresh = st.hist.filter((h: any) => Number(h.at) > last);
  await putTrades(fresh.map((h: any) => ({
    user_id: uid, mode: 'paper', sym: h.symbol, at: Math.round(h.at), side: h.side, pnl: h.pnl, roe: h.roe, reason: h.reason,
    src: srcOf({ symbol: h.symbol, openedAt: h.openedAt, at: h.at }), lev: h.lev, entry: h.avg, exit: h.exit, qty: h.qty, opened_at: h.openedAt ? Math.round(h.openedAt) : null,
  })));
  return fresh;
}

// 바이비트 시세(REST) → 앱의 S.tickers 모양
export async function fillTickers(syms: string[], Mx?: any) {
  const { state, market } = Mx || await mods();
  const S = state.S;
  await Promise.all(syms.map(async (sym) => {
    try {
      const d = await market.ticker(sym);
      S.tickers[sym] = {
        last: +d.lastPrice, mark: +d.markPrice, pct: +d.price24hPcnt * 100, funding: +d.fundingRate, turnover: +d.turnover24h,
        high24: +d.highPrice24h, low24: +d.lowPrice24h, oiValue: +d.openInterestValue,
      };
    } catch { /* 이번엔 건너뜀 */ }
  }));
}

// 사용자 상태를 앱 모듈(S·모의 계좌)에 올림
export async function prime(vals: Record<string, unknown>, Mx: any) {
  const { store, state, paper, market, strategy } = Mx;
  for (const k of KEYS) await store.set(k, vals[k] === undefined || vals[k] === null ? undefined : structuredClone(vals[k]));
  const S = state.S;
  Object.assign(S, { mode: 'paper', key: null, positions: [], wallet: null, tickers: {}, bars: {}, live: {}, analysis: {}, err: null, market });
  await state.loadSaved();
  S.settings = strategy.merge(S.settings);
  await paper.load((sym: string) => (S.tickers[sym] && S.tickers[sym].last) || 0, (sym: string, why: string) => {
    if (why) state.log(why === '익절' ? 'close' : why === '청산' ? 'err' : 'sl', sym, `[모의] ${strategy.short(sym)} ${why}`);
  });
  S.client = paper.createPaperClient();
  return S;
}

export async function snapshot(Mx: any) {
  const { state, paper } = Mx;
  const S = state.S;
  return { paper: paper.state(), run: S.run ?? null, logs: S.logs, tags: S.tags, meets: S.meets };
}

// 사용자 하나를 처리(동시에 고친 게 있으면 새로 읽어서 다시)
export async function withUser(uid: string, work: (S: any, vals: Record<string, unknown>) => Promise<unknown>, extra: (vals: Record<string, unknown>) => Record<string, unknown> = () => ({}), Mx?: any) {
  const MM = Mx || await mods(); // 한 번 처리하는 동안은 같은 앱 코드
  for (let i = 0; i < 4; i += 1) {
    const before = await loadKv(uid);
    const vals: Record<string, unknown> = {};
    for (const [k, r] of Object.entries(before)) vals[k] = r.value;
    const S = await prime(vals, MM);
    const result = await work(S, vals);
    const after = { ...(await snapshot(MM)), ...extra(vals) };
    if (await saveKv(uid, before, after)) return { result, after };
  }
  throw new Error('다른 처리와 겹쳐서 저장하지 못했어요 — 잠시 뒤 다시 해주세요');
}

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
