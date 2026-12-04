// 24시간 서버(Supabase) 연결 — 로그인, 서버 데이터 받기, 서버에 명령 보내기.
// 서버가 1분마다 모의 익절·손절 감시와 오토 모드를 돌린다(폰·패드가 꺼져 있어도).
// 이 기기는 보기 화면: 주문·설정·오토 켜기/끄기를 서버로 보내고, 4초마다 결과를 받아온다.
import * as store from './store.js';

export const BASE = 'https://ywpdwcnzkykbbqocgzew.supabase.co';
const PK = 'sb_publishable_Bvs7Ce5JbiHncNAc51M6YQ_TQO5ErLy';
const KEYS = ['settings', 'paper', 'run', 'logs', 'tags', 'meets', 'prefs'];
const POLL = 4000;

let sess = store.lsGet('cloudSess', null); // { access, refresh, exp, email }
let revs = {};
let applying = false;
let hooks = { applied: async () => {}, status: () => {} };
let pollTimer = null;
let busy = false;
const pending = {};
let pendTimer = null;
export const info = { beat: null, err: null, at: 0 };

export const enabled = () => !!sess;

async function http(path, { method = 'GET', body, auth = false, headers = {} } = {}) {
  const h = { apikey: PK, 'Content-Type': 'application/json', 'x-region': 'ap-northeast-2', ...headers };
  if (auth) h.Authorization = `Bearer ${await token()}`;
  const r = await fetch(`${BASE}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  let j = null;
  try { j = await r.json(); } catch { /* 빈 응답 */ }
  if (!r.ok) {
    const msg = (j && (j.error_description || j.error || j.msg || j.message)) || `서버 오류 ${r.status}`;
    if (/invalid login|invalid_grant/i.test(msg)) throw new Error('이메일이나 비밀번호가 틀렸어요');
    throw new Error(typeof msg === 'string' ? msg : `서버 오류 ${r.status}`);
  }
  return j;
}

function keep(t, mail) {
  sess = { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in || 3600) * 1000, email: mail || (sess && sess.email) || '' };
  store.lsSet('cloudSess', sess);
}
async function token() {
  if (!sess) throw new Error('로그인이 필요해요');
  if (Date.now() > sess.exp - 60e3) {
    const t = await http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: sess.refresh } }).catch(() => null);
    if (!t) { logout(); throw new Error('로그인이 풀렸어요 — 다시 로그인해주세요'); }
    keep(t);
  }
  return sess.access;
}

export async function login(mail, pw) {
  const t = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: String(mail).trim().toLowerCase(), password: pw } });
  keep(t, String(mail).trim().toLowerCase());
  revs = {};
}
export async function signup(mail, pw) {
  await http('/functions/v1/bd/signup', { method: 'POST', body: { email: mail, password: pw } });
  await login(mail, pw);
}
export function logout() {
  sess = null;
  store.lsSet('cloudSess', null);
  clearInterval(pollTimer);
  revs = {};
  hooks.status();
}

// 서버 값 → 이 기기 저장소(바뀐 것만), 그다음 화면 갱신
async function apply(kv) {
  if (!kv) return false;
  let changed = false;
  applying = true;
  try {
    for (const k of KEYS) {
      const row = kv[k];
      if (!row || (revs[k] && row.rev <= revs[k])) continue;
      revs[k] = row.rev;
      await store.set(k, row.value === null ? undefined : row.value);
      changed = true;
    }
  } finally { applying = false; }
  if (kv.beat) info.beat = kv.beat.value;
  info.vault = kv.keyvault ? kv.keyvault.value : null;
  info.livesrv = kv.livesrv ? kv.livesrv.value : null;
  info.livepos = kv.livepos ? kv.livepos.value : null;
  info.at = Date.now();
  if (changed) {
    const data = {};
    for (const k of KEYS) data[k] = await store.get(k);
    await hooks.applied({ data });
  }
  hooks.status();
  return changed;
}

export async function pull() {
  if (!sess || busy) return;
  busy = true;
  try {
    const rows = await http('/rest/v1/kv?select=key,value,rev', { auth: true });
    const kv = {};
    for (const r of rows || []) kv[r.key] = { value: r.value, rev: r.rev };
    info.err = null;
    await apply(kv);
    return kv;
  } catch (e) { info.err = e.message; hooks.status(); return null; } finally { busy = false; }
}

// 실전 키 금고(암호문만 서버에): 이 계정 행만 쓰고 지울 수 있음(서버 규칙으로 keyvault만 허용)
const uidOf = () => { try { return JSON.parse(atob(sess.access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub; } catch { return null; } };
export const email = () => (sess ? sess.email : '');
export const vault = () => info.vault || null;
export const livePos = () => info.livepos || null; // 서버가 본 실전 포지션(처음 본 때 seenAt)
export const liveSrv = () => info.livesrv || null; // 서버에 맡긴 실전 키 상태 {on, hint, paused, err}
export async function putVault(box) {
  await token();
  await http('/rest/v1/kv?on_conflict=user_id,key', { method: 'POST', auth: true, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: { user_id: uidOf(), key: 'keyvault', value: box, rev: 1 } });
  info.vault = box;
  hooks.status && hooks.status();
}
export async function delVault() {
  await http('/rest/v1/kv?key=eq.keyvault', { method: 'DELETE', auth: true, headers: { Prefer: 'return=minimal' } });
  info.vault = null;
}
// 서버 로그인 비밀번호가 맞는지(금고 잠글 때)
export async function checkPassword(pw) {
  if (!sess) throw new Error('먼저 24시간 서버에 로그인하세요');
  const t = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: sess.email, password: pw } });
  keep(t, sess.email);
  return true;
}

export async function get(path) { return http(path, { auth: true }); }
export async function rpc(name, body) { return http(`/rest/v1/rpc/${name}`, { method: 'POST', body, auth: true }); }
export async function command(ops) { return http('/functions/v1/bd/act', { method: 'POST', body: { ops }, auth: true }); }

// 서버에 명령(여러 개 한 번에). 결과로 온 최신 값을 바로 반영
export async function act(ops) {
  const j = await http('/functions/v1/bd/act', { method: 'POST', body: { ops }, auth: true });
  if (j && j.kv) await apply(j.kv);
  return j;
}

// 모의 계좌 명령(주문·익절손절·배율·초기화)을 서버에서 실행
export async function paperCall(fn, args) {
  const j = await act([{ op: 'paper', fn, args }]);
  return j && j.results ? j.results[0] : {};
}

// 이 기기에서 바뀐 설정·오토·회의·기록을 서버로(모아서 보냄)
function onWrite(key) {
  if (applying || !sess || !KEYS.includes(key) || key === 'paper') return;
  pending[key] = true;
  clearTimeout(pendTimer);
  pendTimer = setTimeout(flush, key === 'logs' ? 3000 : 400);
}
async function flush() {
  const keys = Object.keys(pending);
  keys.forEach((k) => delete pending[k]);
  if (!keys.length || !sess) return;
  const ops = [];
  for (const k of keys) {
    const v = await store.get(k);
    if (k === 'settings' || k === 'prefs') ops.push({ op: 'set', key: k, value: v });
    else if (k === 'run') ops.push({ op: 'run', value: v });
    else if (k === 'meets') ops.push({ op: 'meets', value: v || {} });
    else if (k === 'tags') ops.push({ op: 'tags', value: (v || []).slice(-200) });
    else if (k === 'logs') ops.push({ op: 'logs', value: (v || []).slice(0, 50) });
  }
  try { await act(ops); } catch (e) { info.err = e.message; hooks.status(); }
}

// 처음 연결: 서버가 비어 있으면 이 기기 데이터를 올리고, 있으면 서버 걸 받아옴
export async function start(h, { firstTime = false } = {}) {
  hooks = { ...hooks, ...h };
  store.watch(onWrite);
  if (!sess) return { imported: false };
  let imported = false;
  if (firstTime) {
    const rows = await http('/rest/v1/kv?select=key,rev&key=eq.paper', { auth: true });
    if (!rows || !rows.length) {
      const data = {};
      for (const k of KEYS) data[k] = await store.get(k);
      // 오토가 이 기기에서 켜져 있었으면 서버가 이어받게 모의/실전 표시 유지
      await act([{ op: 'import', data }]);
      imported = true;
    } else {
      // 서버 데이터로 바꾸기 전에 이 기기 데이터를 한 번 보관(되돌릴 수 있게)
      const backup = {};
      for (const k of KEYS) backup[k] = await store.get(k);
      await store.set('preCloud', { at: Date.now(), data: backup });
    }
  }
  await pull();
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') pull(); }, POLL);
  return { imported };
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && sess) pull(); });
