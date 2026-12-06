// 효과음 — 파일 없이 브라우저에서 직접 만드는 8비트 소리(Web Audio). 설정에서 끄기·크기 조절.
// 아이폰은 무음 모드(옆 스위치 · 제어 센터 종)면 안 들려요. 첫 터치 전에는 소리를 낼 수 없어서(브라우저 규칙) 터치 때 깨움.
import * as store from './store.js';

let ctx = null;
let master = null;
let fresh = true; // 새로 만든 소리 장치 — 터치 때 한 번 '빈 소리'를 틀어 아이폰 소리를 깨움
const pref = () => store.lsGet('sfx', { on: true, vol: 0.5 });

function make() {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.connect(ctx.destination);
  fresh = true;
  return ctx;
}
function audio() {
  if ((!ctx || ctx.state === 'closed') && !make()) return null;
  // 아이폰은 화면을 껐다 켜거나 다른 앱에 다녀오면 'interrupted'(멈춤)가 됨 → 'suspended'만 보면 다시 안 깨어나 소리가 영영 안 남
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  master.gain.value = pref().vol * 0.5;
  return ctx;
}
// 터치(사용자 동작) 안에서 깨우기: resume + 아주 짧은 빈 소리 재생(아이폰은 터치 안에서 소리를 한 번 틀어야 풀림)
function unlock() {
  if (!pref().on) return; // 꺼 두면 소리 장치를 만들지 않음
  const a = audio();
  if (!a || (!fresh && a.state === 'running')) return;
  try {
    const src = a.createBufferSource();
    src.buffer = a.createBuffer(1, 1, 22050);
    src.connect(a.destination);
    src.start(0);
    fresh = false;
  } catch { /* 무시 */ }
}
if (typeof document !== 'undefined') {
  for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) document.addEventListener(ev, unlock, { passive: true, capture: true });
  // 아이폰 홈 화면 앱: 백그라운드에 다녀오면 소리 장치가 '켜짐'이라면서 소리를 안 내는 일이 있음 → 돌아오면 새로 만들게(다음 터치 때 깨움)
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (hiddenAt && ctx) { const old = ctx; ctx = null; master = null; old.close().catch(() => {}); }
    hiddenAt = 0;
  });
}

// 음 하나: 주파수(Hz), 길이(초), 파형, 시작 지연(초), 크기, 끝 주파수(미끄러짐)
function tone(f, dur, type = 'square', at = 0, vol = 0.3, f2 = null) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + at;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}
const seq = (notes, type = 'square', vol = 0.25) => notes.forEach(([f, d, at]) => tone(f, d, type, at, vol));

// 직원마다 목소리 높이가 다른 '삐빅' 말소리
const voice = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 997; return 330 + (h % 9) * 55; };

const SOUNDS = {
  talk: (id) => { const f = voice(id); for (let i = 0; i < 3; i += 1) tone(f * (1 + (i % 2) * 0.12), 0.05, 'square', i * 0.07, 0.12); },
  meetStart: () => seq([[523, 0.08, 0], [659, 0.08, 0.09], [784, 0.14, 0.18]], 'triangle', 0.3),
  long: () => seq([[523, 0.09, 0], [659, 0.09, 0.1], [784, 0.09, 0.2], [1047, 0.25, 0.3]], 'square', 0.22),
  short: () => seq([[784, 0.09, 0], [659, 0.09, 0.1], [523, 0.09, 0.2], [392, 0.25, 0.3]], 'square', 0.22),
  flat: () => seq([[440, 0.12, 0], [440, 0.18, 0.16]], 'triangle', 0.25),
  open: () => seq([[988, 0.07, 0], [1319, 0.16, 0.08]], 'square', 0.2), // 코인 '띠링'
  win: () => seq([[784, 0.08, 0], [988, 0.08, 0.09], [1175, 0.08, 0.18], [1568, 0.3, 0.27]], 'triangle', 0.3),
  loss: () => { tone(392, 0.18, 'sawtooth', 0, 0.16, 330); tone(294, 0.32, 'sawtooth', 0.2, 0.16, 220); },
  liq: () => { for (let i = 0; i < 4; i += 1) tone(880, 0.12, 'square', i * 0.22, 0.22, 440); },
  power: () => tone(220, 0.35, 'square', 0, 0.18, 880),
  powerDown: () => tone(880, 0.35, 'square', 0, 0.18, 200),
  click: () => tone(1200, 0.03, 'square', 0, 0.08),
};

export function play(name, arg) {
  const p = pref();
  if (!p.on) return;
  try { SOUNDS[name] && SOUNDS[name](arg); } catch { /* 소리 실패는 무시 */ }
}
export const settings = () => pref();
export function set(v) { store.lsSet('sfx', { ...pref(), ...v }); if (master) master.gain.value = pref().vol * 0.5; }
