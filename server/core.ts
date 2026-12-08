// @ts-nocheck — 앱 JS 모듈을 그대로 쓰는 서버라 타입 검사는 끔
// 골드데스크 서버 공용(바이트데스크 서버를 바탕으로) — 앱의 모듈(app/*.js)을 그대로 불러와 같은 규칙으로 계산한다.
// 1.4.3~: 바이트데스크 Supabase 프로젝트 안에서 돎(형 지시 2026-12-08, 프로젝트 합치기). Coin Desk 표와 안 겹치게
// 모든 표·함수 이름 앞에 gd_ 를 붙임 → 코드에선 예전 이름(/rest/v1/kv)을 쓰고 rest()가 /rest/v1/gd_kv 로 바꿔 보냄.
// 저장은 public.gd_kv(사용자별 key → value, rev). 동시에 고치면 rev가 달라 다시 시도.
const SB_URL = Deno.env.get('SUPABASE_URL')!;
let SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
if (!SB_KEY) { try { const ks = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); SB_KEY = Object.values(ks)[0] as string || ''; } catch { /* 없음 */ } }
const authH = () => (SB_KEY.startsWith('sb_secret_') ? { apikey: SB_KEY } : { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` });

export const gdPath = (p: string) => p.replace(/^\/rest\/v1\/(rpc\/)?([a-z_]+)/, '/rest/v1/$1gd_$2');
export async function rest(path: string, opt: RequestInit = {}) {
  const r = await fetch(`${SB_URL}${gdPath(path)}`, { ...opt, headers: { ...authH(), 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`DB ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
export async function secret(key: string) {
  const rows = await rest(`/rest/v1/app_secret?key=eq.${key}&select=value`);
  return rows && rows[0] ? rows[0].value : null;
}
export async function putSecret(key: string, value: string) {
  await rest('/rest/v1/app_secret?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ key, value }) });
}
export async function userFromJwt(auth: string | null) {
  if (!auth) return null;
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}
export async function adminUsers() {
  const out: any[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const r = await fetch(`${SB_URL}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: authH() });
    const j = await r.json().catch(() => null);
    // 실패를 '사용자 0명'으로 읽으면 모두 자리를 잃음 → 꼭 오류로 알림
    if (!r.ok || !j || !Array.isArray(j.users)) throw new Error(`사용자 목록 읽기 실패 ${r.status}`);
    const us = j.users;
    out.push(...us);
    if (us.length < 200) break;
  }
  return out;
}
export async function adminDeleteUser(uid: string) {
  const r = await fetch(`${SB_URL}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: authH() });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.msg || j.message || `계정 삭제 실패 ${r.status}`); }
}

// ── 자리(인원 상한) ───────────────────────────────────────────
// 무료 서버가 1분 안에 처리할 수 있는 만큼만: 가입 순서대로 앞의 N명(이메일 확인된 계정)만 서버를 씀.
// N = app_secret 'max_users'(없으면 20). 맨 처음 계정 = 관리자(형) — 앱에서 계정 삭제 못 하게 막음
export const DEFAULT_SEATS = 20;
type Seats = { at: number; cap: number; owner: string | null; ids: string[] | null; total: number | null; err?: string };
let seatCache: Seats | null = null;
// 목록을 못 읽으면(잠깐 장애) 마지막으로 읽은 목록을 쓰고, 그것도 없으면 ids = null(= 모두 허용).
// 자리 확인 때문에 실전 감시·매매가 멈추면 안 되기 때문
export async function seats(force = false): Promise<Seats> {
  if (!force && seatCache && seatCache.ids && Date.now() - seatCache.at < 60e3) return seatCache;
  let cap = DEFAULT_SEATS;
  try { const v = Number(await secret('max_users')); if (Number.isFinite(v) && v > 0) cap = Math.floor(v); } catch { /* 기본값 */ }
  try {
    const users = (await adminUsers())
      .filter((u: any) => u && u.id && u.email_confirmed_at)
      .sort((a: any, b: any) => Date.parse(a.created_at) - Date.parse(b.created_at));
    seatCache = { at: Date.now(), cap, owner: users[0] ? users[0].id : null, ids: users.slice(0, cap).map((u: any) => u.id), total: users.length };
  } catch (e) {
    const err = String((e as Error).message || e);
    seatCache = seatCache && seatCache.ids ? { ...seatCache, err } : { at: Date.now(), cap, owner: null, ids: null, total: null, err };
  }
  return seatCache;
}
export const seated = (s: Seats, uid: string) => !s.ids || s.ids.includes(uid);
// 방금 가입한 사람은 목록(1분 보관)에 아직 없을 수 있어 새로 봄
// (자리가 남아 있으면 바로, 다 찼으면 10초에 한 번까지만)
export async function hasSeat(uid: string) {
  let s = await seats();
  if (!seated(s, uid) && (s.total === null || s.total < s.cap || Date.now() - s.at > 10e3)) s = await seats(true);
  return seated(s, uid);
}
export function forgetSeats() { seatCache = null; }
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
const BUNDLED = 'a27a7272db6a4c23c11dfd79ae78fb7eb56ecf0f';
import * as store0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@562125c985be424aff491d45a9aeb1b77a31cacf/js/store.js';
import * as state0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@562125c985be424aff491d45a9aeb1b77a31cacf/js/state.js';
import * as strategy0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@562125c985be424aff491d45a9aeb1b77a31cacf/js/strategy.js';
import * as bybit0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@562125c985be424aff491d45a9aeb1b77a31cacf/js/bybit.js';
import * as paper0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@562125c985be424aff491d45a9aeb1b77a31cacf/js/paper.js';
import * as engine0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@562125c985be424aff491d45a9aeb1b77a31cacf/js/engine.js';
import * as analysis0 from 'https://cdn.jsdelivr.net/gh/matkang/goldbot@562125c985be424aff491d45a9aeb1b77a31cacf/js/analysis.js';
const M0 = { commit: BUNDLED, how: 'bundled', store: store0, state: state0, strategy: strategy0, bybit: bybit0, paper: paper0, engine: engine0, analysis: analysis0, market: bybit0.createMarket('live') };
// 따라갈 커밋: GitHub Pages가 안 될 때를 대비해 GitHub 원본 주소도 봄
const PIN_URLS = ['https://matkang.github.io/goldbot/server.json', 'https://raw.githubusercontent.com/matkang/goldbot/main/server.json'];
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
  const base = `https://cdn.jsdelivr.net/gh/matkang/goldbot@${commit}/js/`;
  const srcs = await Promise.all(ORDER.map(async (n) => {
    const r = await fetch(`${base}${n}.js`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${n}.js ${r.status}`);
    return r.text();
  }));
  const reg: Record<string, any> = {};
  const req = (f: string) => { if (!reg[f]) throw new Error(`${f}.js 순서 문제`); return reg[f]; };
  ORDER.forEach((n, i) => { reg[n] = Object.freeze(toFactory(srcs[i])(req)); });
  for (const k of ['serverTick', 'init']) if (typeof reg.engine[k] !== 'function') throw new Error(`engine.${k} 없음`);
  smokeTest(reg);
  return { commit, how: 'remote', store: reg.store, state: reg.state, strategy: reg.strategy, bybit: reg.bybit, paper: reg.paper, engine: reg.engine, analysis: reg.analysis, market: reg.bybit.createMarket('live') };
}
// 새 앱 코드를 쓰기 전 가짜 봉으로 한 번 돌려봄(계산 중 오류가 나는 코드는 아예 안 씀)
function smokeTest(reg: Record<string, any>) {
  const cfg = reg.strategy.merge(null).auto;
  const bars = Array.from({ length: 400 }, (_, i) => { const c = 100 + Math.sin(i / 9) * 4 + i * 0.01; return { t: i * 300e3, o: c - 0.3, h: c + 0.8, l: c - 0.8, c, v: 1000 + (i % 7) * 50 }; });
  try {
    if (!reg.strategy.analyze(bars, cfg)) throw new Error('분석 결과 없음');
    reg.analysis.meeting('XAUUSDT', { b5: bars, b15: bars, b60: bars, oi: null, ratio: null, fng: null, ticker: { last: bars[399].c } }, cfg);
  } catch (e) { throw new Error(`시험 계산 실패: ${String((e as Error).message || e)}`); }
}

let M: any = M0;
let pinAt = 0;
// ── 새 버전 안전장치: 새 앱 코드에서 1분 처리가 모두 오류로 5번 연속이면, 마지막으로 잘 돌던 버전으로 자동 되돌림
//    잘 돈 버전 = 1분 처리 5번 성공한 커밋(app_secret 'good_commit') · 되돌린 커밋은 'bad_commit'(새 커밋을 올리면 풀림)
export const GOOD_TICKS = 5;
export const BAD_TICKS = 5;
export const code = { ok: 0, bad: 0, good: '' as string, rolled: null as null | { bad: string; to: string; at: number; why: string } };
export async function tickHealth(anyOk: boolean, allFailed: boolean, why: string) {
  if (anyOk) {
    code.bad = 0; code.ok += 1;
    if (code.ok >= GOOD_TICKS && code.good !== M.commit) { try { await putSecret('good_commit', M.commit); code.good = M.commit; } catch { /* 다음에 */ } }
    return null;
  }
  if (!allFailed) return null;
  code.bad += 1;
  if (code.bad < BAD_TICKS) return null;
  let good = code.good;
  try { good = (await secret('good_commit')) || good; } catch { /* 메모리 값 */ }
  if (!good || good === M.commit) { code.bad = 0; return null; } // 되돌릴 버전이 없거나 이미 잘 돌던 버전 → 코드 문제 아님(바이비트·DB 장애)
  const bad = M.commit;
  try { M = good === BUNDLED ? M0 : await loadCommit(good); } catch { code.bad = 0; return null; } // 잘 돌던 버전도 못 받으면 그대로
  failed[bad] = Date.now();
  try { await putSecret('bad_commit', bad); } catch { /* 기록 실패해도 이 서버는 되돌린 채로 */ }
  code.ok = 0; code.bad = 0;
  code.rolled = { bad, to: M.commit, at: Date.now(), why: why.slice(0, 200) };
  return code.rolled;
}
let failed: Record<string, number> = {};
export let modsErr = '';
async function pickMods() {
  let want = M.commit;
  for (const u of PIN_URLS) {
    try {
      const r = await fetch(`${u}?t=${Date.now()}`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) { const j = await r.json(); if (j && /^[0-9a-f]{40}$/.test(j.commit)) { want = j.commit; break; } }
    } catch { /* 다음 주소로 · 다 못 받으면 쓰던 것 그대로 */ }
  }
  // 자동으로 되돌린 커밋이면 그 대신 마지막으로 잘 돌던 커밋(새 커밋을 올리면 다시 따라감)
  try {
    const bad = await secret('bad_commit');
    if (bad && want === bad) { const good = await secret('good_commit'); if (good) { code.good = good; want = good; } else want = M.commit === bad ? BUNDLED : M.commit; }
  } catch { /* 읽기 실패 → 그대로 */ }
  if (want === M.commit) return;
  if (want === BUNDLED) { M = M0; return; }
  if (failed[want] && Date.now() - failed[want] < 30 * 60e3) return;
  try { M = await loadCommit(want); modsErr = ''; code.ok = 0; code.bad = 0; } catch (e) { failed[want] = Date.now(); modsErr = String((e as Error).message || e); }
}
export function recheckSoon() { pinAt = 0; } // 다음 mods()에서 바로 server.json 다시 봄(시험·관리용)
export async function mods() {
  if (Date.now() - pinAt < 5 * 60e3) return M;
  pinAt = Date.now();
  await pickMods();
  await keepVersion(M.commit);
  return M;
}

// ── 버전별 백업: 서버가 어떤 앱 커밋을 쓰기 시작하면, 그 커밋의 글자 파일(앱·서버·문서 — 테스트·그림·글꼴 빼고)을
//    app_versions 표에 통째로 한 번 보관. 깃허브 저장소가 없어져도 서버에서 그 버전을 되살릴 수 있게
const TEXT_EXT = /\.(html|css|js|mjs|ts|json|md|webmanifest|txt|yml|yaml)$/i;
const backedUp = new Set<string>();
const bkFail: Record<string, number> = {};
export let verBackup: { commit: string; result: string } | null = null;
async function fileList(commit: string): Promise<string[]> {
  try {
    const r = await fetch(`https://data.jsdelivr.com/v1/packages/gh/matkang/goldbot@${commit}?structure=flat`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) { const j = await r.json(); const fs = ((j && j.files) || []).map((f: any) => String(f.name || '').replace(/^\//, '')); if (fs.length) return fs; }
  } catch { /* 깃허브 목록으로 */ }
  const r = await fetch(`https://api.github.com/repos/matkang/goldbot/git/trees/${commit}?recursive=1`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`파일 목록을 못 받음 ${r.status}`);
  return (((await r.json()).tree) || []).filter((t: any) => t.type === 'blob').map((t: any) => t.path);
}
export async function backupVersion(commit: string) {
  if (backedUp.has(commit)) return 'known';
  const have = await rest(`/rest/v1/app_versions?commit=eq.${commit}&select=commit`);
  if (have && have.length) { backedUp.add(commit); return 'exists'; }
  const names = (await fileList(commit)).filter((n) => TEXT_EXT.test(n) && !n.startsWith('tests/'));
  if (!names.includes('js/app.js')) throw new Error('js/app.js가 없는 커밋');
  const files: Record<string, string> = {};
  await Promise.all(names.map(async (n) => {
    const r = await fetch(`https://cdn.jsdelivr.net/gh/matkang/goldbot@${commit}/${n}`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`${n} ${r.status}`);
    files[n] = await r.text();
  }));
  const version = ((files['js/app.js'] || '').match(/const VERSION = '([^']+)'/) || [])[1] || null;
  await rest('/rest/v1/app_versions?on_conflict=commit', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ commit, version, files }) });
  backedUp.add(commit);
  return `saved ${version} (${names.length}개 파일)`;
}
async function keepVersion(commit: string) {
  if (backedUp.has(commit) || (bkFail[commit] && Date.now() - bkFail[commit] < 30 * 60e3)) return;
  try { verBackup = { commit, result: await backupVersion(commit) }; } catch (e) { bkFail[commit] = Date.now(); verBackup = { commit, result: `실패: ${String((e as Error).message || e)}` }; }
}

// ── 실전 키 서버 보관: 서버 비밀값(서비스 키)에서 뽑은 열쇠로 AES-GCM 잠금(클라이언트는 이 표를 못 읽음)
let aesKey: CryptoKey | null = null;
async function serverKey() {
  if (aesKey) return aesKey;
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(SB_KEY), 'HKDF', false, ['deriveKey']);
  aesKey = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('golddesk-live-key-v1'), info: new Uint8Array() }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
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

// 손실 브레이크 알림: 새로 걸린 브레이크(run.pauseUntil)마다 한 번(notify.sent에 'brake|시각' 기록) — 기기가 건 것도 동기화된 run으로 알아챔
export async function brakeAlert(uid: string, n: any, run: any, logs: any[]) {
  if (!run || !run.on || !(Number(run.pauseUntil) > Date.now())) return;
  const key = `brake|${run.pauseUntil}`;
  const sent: string[] = Array.isArray(n.sent) ? n.sent : [];
  if (sent.includes(key)) return;
  await putNotify(uid, { sent: [...sent, key].slice(-200) });
  n.sent = [...sent, key];
  const until = new Date(Number(run.pauseUntil) + 9 * 3600e3).toISOString().slice(11, 16);
  const why = ((logs || []).find((l: any) => /^손실 브레이크 —/.test(l.text)) || {}).text;
  const m = why && why.match(/연달아 (\d+)번 손실/);
  await tgSend(n, `⏸ ${run.env === 'live' ? '[실전] ' : '[모의] '}손실 브레이크 — ${m ? `연달아 ${m[1]}번 손실이라 ` : '연달아 손실이 나서 '}한국 시간 ${until}까지 새 진입을 쉬어요. 열린 포지션 관리는 계속해요.\n바로 다시 하려면 앱 오토 카드의 "손실 브레이크 풀기"를 누르세요.`);
}

// ── 뉴스(회의 '분석 근거' 화면용) — 구글 뉴스 RSS(한국어)에서 최근 기사 제목·출처·링크만. 판정에는 프로 '뉴스 반영'을 켠 사람만(index.ts newsArg)
export const NEWS_Q: Record<string, string> = { XAUUSDT: '금값', XAGUSDT: '은값', CLUSDT: '국제유가', USDJPYUSDT: '엔달러 환율', EURUSDUSDT: '유로 달러 환율', GBPUSDUSDT: '파운드 환율', SPYUSDT: 'S&P500', QQQUSDT: '나스닥' };
const unent = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '') // CDATA 풀고 태그 지운 뒤 글자 기호를 되돌림
  .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
export function parseNews(xml: string, max = 8) {
  const items: { title: string; src: string; link: string; at: number }[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const x = m[1];
    const get = (tag: string) => { const r = x.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`)); return r ? unent(r[1]).trim() : ''; };
    const src = get('source');
    let title = get('title');
    if (src && title.endsWith(` - ${src}`)) title = title.slice(0, -(src.length + 3)); // 제목 끝 ' - 출처'는 출처 칸에 따로
    const link = get('link');
    const at = Date.parse(get('pubDate')) || 0;
    if (title && /^https:\/\//.test(link)) items.push({ title: title.slice(0, 200), src: src.slice(0, 40), link: link.slice(0, 600), at });
  }
  return items.sort((a, b) => b.at - a.at).slice(0, max);
}
const newsCache: Record<string, { at: number; items: unknown[] }> = {};
export async function news(sym: string) {
  const q = NEWS_Q[sym];
  if (!q) throw new Error('모르는 종목');
  const c = newsCache[sym];
  if (c && Date.now() - c.at < 10 * 60e3) return { items: c.items, cached: true };
  try {
    const r = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:2d`)}&hl=ko&gl=KR&ceid=KR:ko`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; golddesk-news)' }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`뉴스 ${r.status}`);
    const items = parseNews(await r.text());
    newsCache[sym] = { at: Date.now(), items };
    return { items };
  } catch (e) {
    if (c) return { items: c.items, stale: true }; // 못 받으면 마지막으로 받은 것
    throw e;
  }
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
