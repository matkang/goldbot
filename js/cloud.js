// 24시간 서버(Supabase) 연결 — 로그인, 서버 데이터 받기, 서버에 명령 보내기.
// Gold Desk 2단계(1.3.0~): 골드데스크 전용 Supabase 프로젝트(골드데스크, 서울) · 함수 gd.
//   바이트데스크 서버(bd)와 완전히 따로(계정·표·크론 모두 다른 프로젝트) — 절대 bd 주소로 바꾸지 말 것.
import * as store from './store.js';

export const OFF = false;
export const BASE = 'https://ywpdwcnzkykbbqocgzew.supabase.co'; // 1.4.3~ 바이트데스크 프로젝트(합침) · 표·함수는 gd_ 이름
const PK = 'sb_publishable_Bvs7Ce5JbiHncNAc51M6YQ_TQO5ErLy';
const KEYS = ['settings', 'paper', 'run', 'logs', 'tags', 'meets', 'prefs'];
const POLL = 4000;

let sess = OFF ? null : store.lsGet('cloudSess', null); // { access, refresh, exp, email, via: 'google' | 'email' }
let revs = {};
let cache = {}; // 서버 칸 key → { value, rev, at } (바뀐 칸만 다시 받으려고)
let fullAt = 0;
const FULL = 5 * 60e3; // 5분마다 한 번은 전부 받음(혹시 놓친 게 있어도 바로잡게)
let applying = false;
let hooks = { applied: async () => {}, status: () => {} };
let pollTimer = null;
let busy = false;
const pending = {};
let pendTimer = null;
export const info = { beat: null, err: null, at: 0 };

export const enabled = () => !!sess;

async function http(path, { method = 'GET', body, auth = false, headers = {} } = {}) {
  if (OFF) throw new Error('Gold Desk는 아직 24시간 서버가 없어요');
  const h = { apikey: PK, 'Content-Type': 'application/json', 'x-region': 'ap-northeast-2', ...headers };
  if (auth) h.Authorization = `Bearer ${await token()}`;
  // Coin Desk 표와 안 겹치게 /rest/v1/kv → /rest/v1/gd_kv, /rest/v1/rpc/x → /rest/v1/rpc/gd_x
  path = path.replace(/^\/rest\/v1\/(rpc\/)?([a-z_]+)/, '/rest/v1/$1gd_$2');
  const r = await fetch(`${BASE}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  let j = null;
  try { j = await r.json(); } catch { /* 빈 응답 */ }
  if (!r.ok) {
    const msg = (j && (j.error_description || j.error || j.msg || j.message)) || `서버 오류 ${r.status}`;
    if (/invalid login|invalid_grant/i.test(msg) && /grant_type=password/.test(path)) throw new Error('이메일이나 비밀번호가 틀렸어요');
    const e = new Error(typeof msg === 'string' ? msg : `서버 오류 ${r.status}`);
    e.code = (j && j.code) || null;
    e.status = r.status;
    throw e;
  }
  return j;
}

function keep(t, mail, via) {
  const u = t.user || {};
  sess = {
    access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in || 3600) * 1000,
    email: mail || u.email || (sess && sess.email) || '',
    via: via || (sess && sess.via) || 'email',
  };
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

// 새 계정: 서버(gd/signup)가 이메일+비밀번호로 바로 만들어 줌(Google 로그인 대신) → 이어서 로그인
export async function signup(mail, pw) {
  await http('/functions/v1/gd/signup', { method: 'POST', body: { email: mail, password: pw } });
  return login(mail, pw);
}
export async function login(mail, pw) {
  const t = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: String(mail).trim().toLowerCase(), password: pw } });
  keep(t, String(mail).trim().toLowerCase(), 'email');
  revs = {};
}
// 이메일 계정은 서버 비밀번호가 있음(키 금고를 그 비밀번호로 잠금) · Google 계정은 없음(잠금 비밀번호를 따로 정함)
export const viaGoogle = () => !!(sess && sess.via === 'google');

// ── Google 로그인(PKCE) ──
// 이 기기에서 만든 비밀값(verifier)이 있어야 돌아온 코드를 로그인으로 바꿀 수 있어서, 주소창에 코드가 보여도 남이 못 씀
const b64url = (u8) => { let s = ''; for (const c of u8) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const appUrl = () => `${location.origin}${location.pathname}`;
// 서버에 Google 로그인이 켜져 있는지(Supabase 대시보드에서 켜면 true) — 켜져 있을 때만 버튼을 보여 줌. 마지막 값은 기기에 기억
export const googleReady = () => !OFF && !!store.lsGet('gOn', false);
export async function checkGoogle() {
  if (OFF) return false;
  try {
    const r = await fetch(`${BASE}/auth/v1/settings`, { headers: { apikey: PK }, cache: 'no-store' });
    const j = await r.json();
    const on = !!(j && j.external && j.external.google);
    const changed = on !== googleReady();
    store.lsSet('gOn', on);
    return changed;
  } catch { return false; }
}
export async function googleStart() {
  if (OFF) throw new Error('Gold Desk는 아직 24시간 서버가 없어요');
  const v = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const ch = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));
  store.lsSet('pkce', { v, at: Date.now() });
  const q = new URLSearchParams({ provider: 'google', redirect_to: appUrl(), code_challenge: ch, code_challenge_method: 's256' });
  location.assign(`${BASE}/auth/v1/authorize?${q}`);
}
// Google에서 돌아왔으면(주소에 code 또는 error) 로그인으로 바꿈 · 아니면 null
export async function googleReturn() {
  if (OFF) return null;
  const u = new URL(location.href);
  const hp = new URLSearchParams(/error=|code=/.test(u.hash) ? u.hash.slice(1) : '');
  const code = u.searchParams.get('code') || hp.get('code');
  const err = u.searchParams.get('error_description') || u.searchParams.get('error') || hp.get('error_description') || hp.get('error');
  if (!code && !err) return null;
  // 주소 정리(새로고침해도 다시 하지 않게)
  ['code', 'error', 'error_code', 'error_description', 'state'].forEach((k) => u.searchParams.delete(k));
  history.replaceState(null, '', `${u.pathname}${u.searchParams.toString() ? `?${u.searchParams}` : ''}${hp.toString() ? '' : u.hash}`);
  const p = store.lsGet('pkce', null);
  store.lsSet('pkce', null);
  if (err) throw new Error(/access_denied|cancel/i.test(err) ? 'Google 로그인을 취소했어요' : `Google 로그인 실패: ${err.replace(/\+/g, ' ')}`);
  if (!p || !p.v || Date.now() - p.at > 30 * 60e3) throw new Error('로그인을 처음부터 다시 해주세요(이 화면에서 시작한 로그인이 아니거나 시간이 지났어요)');
  const t = await http('/auth/v1/token?grant_type=pkce', { method: 'POST', body: { auth_code: code, code_verifier: p.v } });
  keep(t, (t.user && t.user.email) || '', 'google');
  revs = {};
  return { email: sess.email };
}
export function logout() {
  sess = null;
  store.lsSet('cloudSess', null);
  clearInterval(pollTimer);
  revs = {};
  cache = {}; fullAt = 0;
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
  info.keyinfo = kv.keyinfo ? kv.keyinfo.value : null;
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
    // 데이터 아끼기: 먼저 칸 이름·번호(rev)·고친 시각만 받고, 바뀐 칸만 내용까지 받음
    const row = (r) => ({ value: r.value, rev: r.rev, at: r.updated_at });
    if (Date.now() - fullAt > FULL) {
      const rows = await http('/rest/v1/kv?select=key,value,rev,updated_at', { auth: true });
      cache = {};
      for (const r of rows || []) cache[r.key] = row(r);
      fullAt = Date.now();
    } else {
      const heads = (await http('/rest/v1/kv?select=key,rev,updated_at', { auth: true })) || [];
      const want = heads.filter((h) => h.updated_at == null || !cache[h.key] || cache[h.key].rev !== h.rev || cache[h.key].at !== h.updated_at).map((h) => h.key);
      const got = {};
      if (want.length) {
        const rows = await http(`/rest/v1/kv?select=key,value,rev,updated_at&key=in.(${want.map(encodeURIComponent).join(',')})`, { auth: true });
        for (const r of rows || []) got[r.key] = row(r);
      }
      const next = {};
      for (const h of heads) if (got[h.key] || cache[h.key]) next[h.key] = got[h.key] || cache[h.key];
      cache = next;
    }
    const kv = {};
    for (const [k, r] of Object.entries(cache)) kv[k] = { value: r.value, rev: r.rev };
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
export const keyInfo = () => info.keyinfo || null; // 서버가 본 실전 키 만료일 {expires, chk}
export async function putVault(box) {
  await token();
  await http('/rest/v1/kv?on_conflict=user_id,key', { method: 'POST', auth: true, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: { user_id: uidOf(), key: 'keyvault', value: box, rev: 1, updated_at: new Date().toISOString() } });
  info.vault = box;
  hooks.status && hooks.status();
}
export async function delVault() {
  await http('/rest/v1/kv?key=eq.keyvault', { method: 'DELETE', auth: true, headers: { Prefer: 'return=minimal' } });
  info.vault = null;
}
// 서버 로그인 비밀번호가 맞는지(금고 잠글 때) · Google 계정은 서버 비밀번호가 없어서 길이만 확인(잠금 비밀번호를 직접 정함)
export async function checkPassword(pw) {
  if (!sess) throw new Error('먼저 24시간 서버에 로그인하세요');
  if (viaGoogle()) { if (String(pw || '').length < 8) throw new Error('잠금 비밀번호는 8자 이상으로 정해주세요'); return true; }
  const t = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: sess.email, password: pw } });
  keep(t, sess.email);
  return true;
}

export async function get(path) { return http(path, { auth: true }); }
export async function rpc(name, body) { return http(`/rest/v1/rpc/${name}`, { method: 'POST', body, auth: true }); }
export async function command(ops) { return http('/functions/v1/gd/act', { method: 'POST', body: { ops }, auth: true }); }
// 계정 삭제: 서버의 내 Gold Desk 데이터(모의 계좌·기록·텔레그램·맡긴 실전 키)를 지움 · 로그인 계정은 Coin Desk와 같이 써서 남김(1.4.3~)
export async function deleteAccount() {
  await http('/functions/v1/gd/act', { method: 'POST', body: { ops: [{ op: 'deleteMe', confirm: 'DELETE' }] }, auth: true });
  logout();
}

// 서버에 명령(여러 개 한 번에). 결과로 온 최신 값을 바로 반영
export async function act(ops) {
  const j = await http('/functions/v1/gd/act', { method: 'POST', body: { ops }, auth: true });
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
  if (OFF) return { imported: false };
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
