// 효과음 — 파일 없이 브라우저에서 직접 만드는 8비트 소리(Web Audio). 설정에서 끄기·크기 조절.
// 아이폰은 무음 스위치를 켜면 안 들려요. 첫 터치 전에는 소리를 낼 수 없어서(브라우저 규칙) 첫 터치 때 깨움.
import * as store from './store.js';

let ctx = null;
let master = null;
const pref = () => store.lsGet('sfx', { on: true, vol: 0.5 });

function audio() {
  if (!ctx) {
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  master.gain.value = pref().vol * 0.5;
  return ctx;
}
if (typeof document !== 'undefined') {
  const wake = () => { audio(); };
  document.addEventListener('pointerdown', wake, { passive: true });
  document.addEventListener('touchend', wake, { passive: true });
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
