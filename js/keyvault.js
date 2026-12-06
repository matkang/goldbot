// 실전 키를 다른 기기와 연동: 비밀번호(이메일 계정 = 서버 로그인 비밀번호, Google 계정 = 직접 정한 잠금 비밀번호)로 이 기기에서 잠근 뒤(암호문만) 서버에 올림.
// 서버·앱 운영자는 비밀번호를 모르니 내용을 못 봄. 다른 기기에서 같은 비밀번호로 풀어 연결.
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (u8) => { let s = ''; for (const c of u8) s += String.fromCharCode(c); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const ITER = 310000;

async function derive(pw, salt, iter = ITER) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export const hintOf = (apiKey) => `${apiKey.slice(0, 4)}••••${apiKey.slice(-3)}`;

export async function seal(pw, { apiKey, secret, env }) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await derive(pw, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify({ apiKey, secret, env }))));
  return { v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct), hint: hintOf(apiKey), env, at: Date.now() };
}

export async function unseal(pw, box) {
  if (!box || box.v !== 1) throw new Error('서버에 있는 키 모양을 모르겠어요 — 키를 올린 기기에서 다시 연동해주세요');
  const k = await derive(pw, unb64(box.salt), box.iter || ITER);
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, k, unb64(box.ct)); } catch { throw new Error('비밀번호가 달라요 — 키를 올릴 때 쓴 비밀번호(이메일 계정이면 서버 로그인 비밀번호)를 넣어주세요'); }
  return JSON.parse(dec.decode(plain));
}
