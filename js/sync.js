// 기기 연동 — 형 깃허브 계정의 비공개 Gist 하나에 설정·모의 계좌·오토 상태·기록을 올려
// 아이폰·아이패드가 같은 화면을 본다. 서버 없음. 토큰은 gist 권한만 있는 것을 쓴다.
//
// 규칙: 한 번에 한 기기만 "작동 기기"(오토 모드 판단, 모의 익절·손절 체결, 상태 올리기).
// 나머지는 "보기 기기"로 5초마다 받아서 보여준다. 보기 기기에서 주문·설정 같은 걸 하면
// 그 기기가 작동 기기를 넘겨받는다. 작동 기기 앱이 잠들어 소식이 45초 끊기면
// 켜져 있는 다른 기기가 이어받는다(오토 모드도 거기서 계속).
import * as store from './store.js';

const API = 'https://api.github.com';
const FILE = 'golddesk-sync.json';
const POLL = 5e3;     // 받아오기 간격
const BEAT = 20e3;    // 작동 기기가 "살아 있음"을 올리는 간격
const LEASE = 45e3;   // 이 시간 동안 소식이 없으면(앱이 잠듦) 다른 기기가 이어받음
const GAP = 2500;     // 올리기 최소 간격(깃허브 제한 보호)
export const KEYS = ['settings', 'paper', 'run', 'logs', 'tags', 'meets', 'prefs'];

let cfg = null;       // { token, gistId, dev, name }
let hooks = { applied: async () => {}, role: () => {}, status: () => {}, mode: () => 'paper', canLead: () => true };
let etag = null;
let base = 0;         // 지금까지 본 가장 높은 rev
let lease = null;     // 원격 작동 기기 { dev, name, since, until }
let leader = true;
let since = 0;        // 이 기기가 작동을 맡은 시각
let applying = false;
let lastOther = 0;  // 다른 기기 문서 중 마지막으로 본 시각
let dirty = false;
let pushing = null;
let lastPush = 0;
let pushTimer = null;
let pollTimer = null;
let busy = false;
export const info = { state: 'off', err: null, at: 0, other: null };

export const enabled = () => !!(cfg && cfg.gistId);
export const isLeader = () => !enabled() || leader;
export const deviceName = () => (cfg ? cfg.name : guessName());

export function guessName() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return '아이패드';
  if (/iPhone/.test(ua)) return '아이폰';
  if (/Android/.test(ua)) return '안드로이드';
  return '이 기기';
}

async function gh(path, opt = {}) {
  const res = await fetch(API + path, {
    ...opt,
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, ...(opt.body ? { 'Content-Type': 'application/json' } : {}), ...(opt.headers || {}) },
  });
  if (res.status === 401) throw new Error('깃허브 토큰이 틀렸거나 만료됐어요');
  if (res.status === 403 || res.status === 429) throw new Error('깃허브 요청이 잠시 막혔어요(너무 잦음) — 곧 다시 시도해요');
  if (res.status === 404) throw new Error('연동 저장소(Gist)를 못 찾았어요 — 토큰에 gist 권한이 있는지 확인하세요');
  if (!res.ok && res.status !== 304) throw new Error(`깃허브 오류 ${res.status}`);
  return res;
}

async function snapshot() {
  const data = {};
  for (const k of KEYS) data[k] = await store.get(k);
  if (Array.isArray(data.logs)) data.logs = data.logs.slice(0, 150);
  return data;
}

function doc(data) {
  base += 1;
  return {
    v: 1, rev: base, dev: cfg.dev, name: cfg.name, at: Date.now(), mode: hooks.mode(),
    lease: leader ? { dev: cfg.dev, name: cfg.name, since, until: Date.now() + LEASE } : lease,
    data,
  };
}

const parse = (g) => { const f = g.files && g.files[FILE]; try { return f ? JSON.parse(f.content) : null; } catch { return null; } };

async function pull() {
  const res = await gh(`/gists/${cfg.gistId}`, { headers: etag ? { 'If-None-Match': etag } : {} });
  if (res.status === 304) return null;
  etag = res.headers.get('etag');
  return parse(await res.json());
}

async function apply(d) {
  applying = true;
  try {
    for (const k of KEYS) await store.set(k, d.data ? (d.data[k] ?? undefined) : undefined);
  } finally { applying = false; }
  base = Math.max(base, d.rev || 0);
  await hooks.applied(d);
}

const theirs = (l) => l && l.dev !== cfg.dev;
const alive = (l) => l && l.until > Date.now();

function setRole(on) {
  if (leader === on) return;
  leader = on;
  if (on) since = Date.now();
  hooks.role(on);
  report();
}

function report() {
  info.state = !enabled() ? 'off' : leader ? 'lead' : 'view';
  info.other = theirs(lease) && alive(lease) ? lease.name : null;
  hooks.status();
}

// 원격 문서를 받았을 때
async function seen(d) {
  if (!d) return;
  if (d.lease) lease = d.lease;
  const newer = d.dev !== cfg.dev && ((d.rev || 0) > base || (d.at || 0) > lastOther);
  if (d.dev !== cfg.dev) lastOther = Math.max(lastOther, d.at || 0);
  if (leader && theirs(d.lease) && alive(d.lease) && (d.lease.since || 0) > since) {
    setRole(false); // 다른 기기가 나중에 넘겨받음 → 나는 보기로
  }
  if (newer && !leader) await apply(d);
  else base = Math.max(base, d.rev || 0);
}

export async function push(force = false) {
  if (!enabled() || !leader) return;
  if (pushing) { dirty = true; return pushing; }
  const wait = GAP - (Date.now() - lastPush);
  if (!force && wait > 0) { schedule(wait); return; }
  dirty = false;
  pushing = (async () => {
    try {
      if (!force) { await seen(await pull()); if (!leader) return; } else {
        // 넘겨받을 때도 최신 번호(rev)를 먼저 확인 — 낡은 번호로 올리면 다른 기기가 '옛날 것'으로 보고 무시함
        try { etag = null; const d = await pull(); if (d) base = Math.max(base, d.rev || 0); } catch { /* 그래도 올림 */ }
      }
      const body = JSON.stringify({ files: { [FILE]: { content: JSON.stringify(doc(await snapshot())) } } });
      const res = await gh(`/gists/${cfg.gistId}`, { method: 'PATCH', body, keepalive: body.length < 60000 && document.visibilityState !== 'visible' });
      etag = null;
      const g = await res.json().catch(() => null);
      const d = g && parse(g);
      if (d) { lease = d.lease; base = Math.max(base, d.rev || 0); }
      lastPush = Date.now();
      info.at = lastPush; info.err = null;
    } catch (e) { info.err = e.message; dirty = true; }
    finally { pushing = null; report(); }
  })();
  return pushing;
}

function schedule(ms = 1200) {
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; push(); }, ms);
}

// 저장소에 쓸 때마다 불림
function onWrite(key) {
  if (applying || !enabled() || !KEYS.includes(key)) return;
  if (!leader) {
    if (key === 'logs') return; // 보기 기기의 자잘한 기록은 올리지 않음
    claim();                    // 주문·설정 같은 직접 조작 → 이 기기가 작동을 넘겨받음
    return;
  }
  dirty = true;
  schedule();
}

// 이 기기가 작동 기기가 됨
export async function claim() {
  if (!enabled()) return;
  setRole(true);
  since = Date.now();
  await push(true);
}

export async function tick() {
  if (!enabled() || busy) return;
  if (!leader && document.visibilityState !== 'visible') return; // 작동 기기는 뒤에서도(살아 있는 동안) 계속 알림
  busy = true;
  try {
    await seen(await pull());
    info.err = null; info.at = info.at || Date.now();
    if (leader) {
      if (dirty || Date.now() - lastPush > BEAT || (lease && lease.dev === cfg.dev && lease.until < Date.now() + LEASE / 2)) await push();
    } else if (!alive(lease) || !lease) {
      if (hooks.canLead(lease)) await claim();
    }
  } catch (e) { info.err = e.message; }
  finally { busy = false; report(); }
}

// 화면 꺼질 때: 작동 기기면 지금 상태를 바로 올림. 아이폰처럼 앱이 잠들면 알림이 끊기고
// 45초 뒤 켜져 있는 다른 기기가 이어받는다(둘이 동시에 주문하는 일이 없게).
function onVisibility() {
  if (!enabled()) return;
  if (document.visibilityState === 'hidden') {
    if (leader) { lastPush = 0; push(true); }
  } else {
    etag = null;
    tick();
  }
}

export async function init(h) {
  hooks = { ...hooks, ...h };
  store.watch(onWrite);
  cfg = await store.get('sync');
  document.addEventListener('visibilitychange', onVisibility);
  if (!enabled()) { report(); return; }
  leader = false; // 먼저 받아보고 정함
  try {
    const d = await pull();
    if (d) {
      lease = d.lease;
      if (d.dev !== cfg.dev || (d.rev || 0) > base) await apply(d);
      base = Math.max(base, d.rev || 0);
    }
    if (!alive(lease) || !theirs(lease)) { if (hooks.canLead(lease)) await claim(); }
  } catch (e) { info.err = e.message; }
  report();
  startPolling();
}

function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(tick, POLL);
}

// 처음 연결: 같은 토큰의 연동 Gist가 있으면 그걸 받아오고, 없으면 이 기기 데이터로 새로 만듦
export async function connect(token, name) {
  token = String(token || '').trim();
  if (!token) throw new Error('토큰을 넣어주세요');
  const prev = cfg;
  cfg = { token, gistId: null, dev: (prev && prev.dev) || crypto.randomUUID(), name: (name || '').trim() || guessName() };
  try {
    let found = null;
    for (let page = 1; page <= 3 && !found; page += 1) {
      const list = await (await gh(`/gists?per_page=100&page=${page}`)).json();
      found = list.find((g) => g.files && g.files[FILE]);
      if (list.length < 100) break;
    }
    let created = false;
    if (found) {
      cfg.gistId = found.id;
      etag = null;
      const d = await pull();
      await store.set('sync', cfg);
      if (d) { lease = d.lease; base = d.rev || 0; await apply(d); }
      leader = false;
      if (!alive(lease) || !theirs(lease)) { if (hooks.canLead(lease)) await claim(); }
    } else {
      leader = true; since = Date.now();
      const body = JSON.stringify({ description: 'Gold Desk 기기 연동(지우지 마세요)', public: false, files: { [FILE]: { content: JSON.stringify(doc(await snapshot())) } } });
      const g = await (await gh('/gists', { method: 'POST', body })).json();
      cfg.gistId = g.id;
      await store.set('sync', cfg);
      created = true;
      lastPush = Date.now(); info.at = lastPush;
    }
    report();
    hooks.role(leader);
    startPolling();
    return { created };
  } catch (e) {
    cfg = prev;
    throw e;
  }
}

export async function disconnect() {
  clearInterval(pollTimer);
  cfg = null; lease = null; etag = null; base = 0;
  await store.del('sync');
  setRole(true);
  info.err = null; info.at = 0;
  report();
}

export async function rename(name) {
  if (!cfg) return;
  cfg.name = String(name || '').trim() || guessName();
  await store.set('sync', cfg);
  if (leader) push(true);
  report();
}
