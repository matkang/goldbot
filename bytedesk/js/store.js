// 기기 저장소 — IndexedDB 하나(kv). API 비밀 키는 평문으로 저장하지 않고
// "꺼낼 수 없는(non-extractable)" HMAC CryptoKey 객체로만 저장한다. 앱도 다시 꺼내 볼 수 없다.
const DB = 'bytedesk';
let dbp = null;
let mem = null; // IndexedDB가 막힌 경우(사생활 보호 모드 등) 이번 실행 동안만
const watchers = new Set(); // 기기 연동·서버 연결이 변경을 알아채도록
export function watch(fn) { watchers.add(fn); }

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { mem = new Map(); resolve(null); };
    } catch {
      mem = new Map();
      resolve(null);
    }
  });
  return dbp;
}

export async function durable() {
  return !!(await open());
}

export async function get(key, fallback = null) {
  const db = await open();
  if (!db) return mem.has(key) ? mem.get(key) : fallback;
  return new Promise((resolve) => {
    const tx = db.transaction('kv', 'readonly');
    const r = tx.objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result === undefined ? fallback : r.result);
    r.onerror = () => resolve(fallback);
  });
}

export async function set(key, value) {
  const db = await open();
  if (!db) { mem.set(key, value); for (const w of watchers) { try { w(key); } catch { /* 무시 */ } } return; }
  await new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    if (value === undefined) tx.objectStore('kv').delete(key);
    else tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  for (const w of watchers) { try { w(key); } catch { /* 무시 */ } }
}

export const del = (key) => set(key, undefined);

// 작은 화면 설정용 — localStorage가 막혀도 죽지 않게
export function lsGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
export function lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 무시 */ }
}
