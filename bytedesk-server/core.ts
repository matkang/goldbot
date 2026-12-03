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

// ── 앱 모듈: GitHub에 올린 앱 코드(커밋 고정)를 그대로 씀 ─────────
import * as store from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@d129fc3741eb6f95168c021f5014bddcd13a5f44/bytedesk/js/store.js';
import * as state from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@d129fc3741eb6f95168c021f5014bddcd13a5f44/bytedesk/js/state.js';
import * as strategy from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@d129fc3741eb6f95168c021f5014bddcd13a5f44/bytedesk/js/strategy.js';
import * as bybit from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@d129fc3741eb6f95168c021f5014bddcd13a5f44/bytedesk/js/bybit.js';
import * as paper from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@d129fc3741eb6f95168c021f5014bddcd13a5f44/bytedesk/js/paper.js';
import * as engine from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@d129fc3741eb6f95168c021f5014bddcd13a5f44/bytedesk/js/engine.js';
import * as analysis from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@d129fc3741eb6f95168c021f5014bddcd13a5f44/bytedesk/js/analysis.js';
const M: any = { store, state, strategy, bybit, paper, engine, analysis, market: bybit.createMarket('live') };
export async function mods() { return M; }

// 바이비트 시세(REST) → 앱의 S.tickers 모양
export async function fillTickers(syms: string[]) {
  const { state, market } = await mods();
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
export async function prime(vals: Record<string, unknown>) {
  const { store, state, paper, market, strategy } = await mods();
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

export async function snapshot() {
  const { state, paper } = await mods();
  const S = state.S;
  return { paper: paper.state(), run: S.run ?? null, logs: S.logs, tags: S.tags, meets: S.meets };
}

// 사용자 하나를 처리(동시에 고친 게 있으면 새로 읽어서 다시)
export async function withUser(uid: string, work: (S: any, vals: Record<string, unknown>) => Promise<unknown>, extra: (vals: Record<string, unknown>) => Record<string, unknown> = () => ({})) {
  for (let i = 0; i < 4; i += 1) {
    const before = await loadKv(uid);
    const vals: Record<string, unknown> = {};
    for (const [k, r] of Object.entries(before)) vals[k] = r.value;
    const S = await prime(vals);
    const result = await work(S, vals);
    const after = { ...(await snapshot()), ...extra(vals) };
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
