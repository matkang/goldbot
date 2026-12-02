// 픽셀 사무실 — 모든 그림은 이 파일의 픽셀 지도로 직접 그린다(외부 그림 없음).
// 캔버스는 192×160 논리 픽셀, CSS로 정수 배율 확대. 글자(이름표·말풍선·전광판)는 HTML로 겹쳐 선명하게.
const W = 200;
const H = 214;
const K = 2; // 직원 그림 배율(크고 또렷하게)

// ── 직원 ─────────────────────────────────────────────────────
// look: hair(머리색) skin shirt style(머리 모양) acc(소품)
export const STAFF = [
  { id: 'chart', name: '민트', role: '차트 분석', team: 'an', x: 28, y: 68, hair: '#3dd6b5', skin: '#f2c9a0', shirt: '#2b5aa8', style: 'bob', acc: 'glasses' },
  { id: 'trend', name: '루키', role: '추세 분석', team: 'an', x: 76, y: 68, hair: '#6b3e1f', skin: '#e8b48a', shirt: '#d9822b', style: 'cap', acc: null, cap: '#e04848' },
  { id: 'volume', name: '보라', role: '거래량 분석', team: 'an', x: 40, y: 122, hair: '#8b5cf6', skin: '#f5d1b0', shirt: '#3b3b55', style: 'long', acc: 'headset' },
  { id: 'aggr', name: '레드', role: '공격형 리스크', team: 'risk', x: 130, y: 68, hair: '#e2483d', skin: '#eab48c', shirt: '#7a1f2b', style: 'spiky', acc: null },
  { id: 'safe', name: '블루', role: '보수형 리스크', team: 'risk', x: 176, y: 68, hair: '#2c4a8a', skin: '#f0c49c', shirt: '#e8ecf4', style: 'side', acc: 'tie' },
  { id: 'chief', name: '캡틴', role: '수석 트레이더', team: 'desk', x: 128, y: 128, hair: '#26262e', skin: '#d9a37a', shirt: '#1f6f4a', style: 'short', acc: 'beard' },
  { id: 'boss', name: '냥사장', role: '최종 승인', team: 'boss', x: 150, y: 174, cat: true },
];

const ZONES = [
  { label: '분석팀', x: 52, y: 52 },
  { label: '리스크룸', x: 153, y: 52 },
  { label: '트레이딩 데스크', x: 128, y: 110 },
  { label: '사장실', x: 178, y: 154 },
];

// 사람 상반신 12×11 (앉은 모습). H 머리 S 피부 E 눈 M 입 C 셔츠 D 셔츠 그림자 K 손
const BODY = [
  '............',
  '...HHHHHH...',
  '..HHHHHHHH..',
  '..HSSSSSSH..',
  '..SSESSESS..',
  '..SSSSSSSS..',
  '...SSMMSS...',
  '....SSSS....',
  '..CCCCCCCC..',
  '.CCCCDDCCCC.',
  '.CCCCCCCCCC.',
];

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (s) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}

export function createOffice(root) {
  root.innerHTML = `
    <div class="office-wrap">
      <canvas class="office-cv" width="${W}" height="${H}" aria-label="픽셀 사무실"></canvas>
      <div class="ov led"><span class="led-dot"></span><span class="led-txt"></span></div>
      <div class="ov live-board"><b class="lb-t">● LIVE</b><span class="lb-s">분석 대기</span></div>
      ${ZONES.map((z) => `<div class="ov zone" data-x="${z.x}" data-y="${z.y}">◆ ${z.label} ◆</div>`).join('')}
      ${STAFF.map((s) => `<div class="ov tag" data-id="${s.id}" data-x="${s.x}" data-y="${s.y + (s.cat ? 34 : 32)}">${s.name}</div>`).join('')}
      <div class="bubbles"></div>
      <div class="stamp" hidden></div>
    </div>`;
  const wrap = root.querySelector('.office-wrap');
  const cv = root.querySelector('canvas');
  const ctx = cv.getContext('2d');
  const bubbles = root.querySelector('.bubbles');
  const stamp = root.querySelector('.stamp');
  const led = root.querySelector('.led-txt');
  const lbS = root.querySelector('.lb-s');
  const lbT = root.querySelector('.lb-t');
  const pos = (el, x, y) => { el.style.left = `${(x / W) * 100}%`; el.style.top = `${(y / H) * 100}%`; };
  wrap.querySelectorAll('[data-x]').forEach((el) => pos(el, +el.dataset.x, +el.dataset.y));

  let weather = 'cloudy';
  let frame = 0;
  let speaking = null;   // 말하는 직원 id
  let focus = null;      // 분석 중이면 Set(참여 직원) — 나머지는 흐리게
  let moods = {};        // id → 1 / -1 / 0 (모니터 색)
  let busy = false;
  const drops = Array.from({ length: 16 }, () => ({ x: Math.random() * 38, y: Math.random() * 24 }));
  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };

  function skyColors() {
    const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Seoul' }).format(new Date()));
    if (h >= 7 && h < 17) return { sky: '#7ec8f5', night: false };
    if (h >= 17 && h < 19) return { sky: '#f09a6b', night: false };
    if (h >= 5 && h < 7) return { sky: '#b6a3e0', night: false };
    return { sky: '#1c2350', night: true };
  }

  function drawRoom() {
    // 벽
    px(0, 0, W, 44, '#3a3350');
    for (let x = 0; x < W; x += 12) px(x, 0, 1, 44, '#342e49');
    px(0, 40, W, 4, '#2a2540');
    // 창문(서울 시간 + 날씨)
    const sc = skyColors();
    px(5, 5, 44, 30, '#5a4630');
    px(7, 7, 40, 26, weather === 'storm' ? '#3b4561' : sc.sky);
    if (sc.night) {
      px(38, 10, 5, 5, '#f4f1c9'); px(37, 11, 1, 3, '#f4f1c9');
      for (let i = 0; i < 6; i += 1) px(9 + i * 6, 22 + (i % 2) * 3, 4, 10, '#2c3366');
      for (let i = 0; i < 10; i += 1) if ((frame / 30 + i) % 7 > 1) px(10 + (i * 4) % 34, 24 + (i % 3) * 3, 1, 1, '#ffd75e');
    } else if (weather === 'clear') {
      px(35, 10, 8, 8, '#ffe066'); px(33, 12, 12, 4, '#ffe066'); px(37, 8, 4, 12, '#ffe066');
    }
    if (weather !== 'clear') {
      const cx = 8 + ((frame / 8) % 34);
      px(cx, 13, 12, 4, '#e6ebf2'); px(cx + 3, 11, 6, 3, '#e6ebf2');
      px(14, 20, 10, 3, '#cbd3de');
    }
    if (weather === 'storm') {
      drops.forEach((d) => { px(7 + d.x, 7 + d.y, 1, 2, '#9fc3ff'); d.y += 1.4; if (d.y > 24) { d.y = 0; d.x = Math.random() * 38; } });
      if (frame % 100 < 3) px(7, 7, 40, 26, 'rgba(255,255,220,.6)');
    }
    px(26, 7, 2, 26, '#5a4630'); px(7, 19, 40, 2, '#5a4630');
    px(3, 34, 48, 3, '#6b5539');
    // 포스터(캔들 그림)
    px(56, 7, 20, 26, '#efe6d2'); px(57, 8, 18, 24, '#1b1d2a');
    [[59, 22, 6, '#2fd47a'], [62, 18, 8, '#2fd47a'], [65, 20, 5, '#ff5c6c'], [68, 14, 9, '#2fd47a'], [71, 11, 7, '#2fd47a']].forEach(([x, y, h, c]) => { px(x, y, 2, h, c); px(x + 0.5, y - 2, 1, h + 4, c); });
    // 시계
    px(83, 9, 12, 12, '#f2efe6'); px(84, 10, 10, 10, '#fff');
    const t = new Date();
    const hh = (t.getHours() % 12) / 12 * Math.PI * 2;
    const mm = t.getMinutes() / 60 * Math.PI * 2;
    ctx.fillStyle = '#222';
    for (let r = 0; r < 3; r += 0.5) ctx.fillRect(89 + Math.sin(hh) * r, 15 - Math.cos(hh) * r, 1, 1);
    for (let r = 0; r < 4; r += 0.5) ctx.fillRect(89 + Math.sin(mm) * r, 15 - Math.cos(mm) * r, 1, 1);
    // 전광판 틀(글자는 HTML)
    px(106, 5, 90, 16, '#111'); px(107, 6, 88, 14, '#080808');
    // 라이브 보드 틀
    px(106, 23, 90, 13, '#111'); px(107, 24, 88, 11, '#0d1218');
    // 바닥(나무 판자)
    for (let y = 44; y < H; y += 6) {
      px(0, y, W, 6, (y / 6) % 2 ? '#a7794b' : '#9d7045');
      px(0, y + 5, W, 1, '#7d5634');
      for (let x = ((y * 7) % 31); x < W; x += 31) px(x, y, 1, 5, '#7d5634');
    }
    // 구역 카펫
    px(3, 48, 99, 124, 'rgba(60,90,160,.22)');
    px(106, 48, 92, 50, 'rgba(170,50,60,.2)');
    px(94, 104, 70, 56, 'rgba(40,140,90,.2)');
    px(108, 162, 90, 50, 'rgba(110,70,40,.35)');
    // 리스크룸 유리벽
    px(104, 46, 1, 54, '#cfe3ef'); px(104, 99, 96, 1, '#cfe3ef');
    // 커피머신·화분
    px(10, 180, 14, 24, '#5b5f6b'); px(12, 183, 10, 8, '#20222a'); px(15, 194, 6, 4, '#e6e6e6');
    if (frame % 120 < 60) px(17, 177 - ((frame / 10) % 4), 1, 3, 'rgba(255,255,255,.6)');
    px(34, 190, 10, 16, '#8b5a3c'); px(31, 179, 16, 12, '#3fae5a'); px(35, 173, 8, 7, '#55c271');
    px(184, 120, 8, 10, '#8b5a3c'); px(181, 112, 14, 9, '#3fae5a');
  }

  function desk(x, y, wide = false) {
    const w = wide ? 30 : 22;
    px(x - w / 2, y + 10, w, 4, '#5c3d26');
    px(x - w / 2, y + 14, w, 1, '#3f2918');
    px(x - w / 2 + 1, y + 15, 2, 8, '#3f2918'); px(x + w / 2 - 3, y + 15, 2, 8, '#3f2918');
  }

  function laptop(x, y, mood, t) {
    // 노트북 뒷면 + 화면 빛
    px(x - 4, y + 7, 8, 4, '#c9ced8'); px(x - 3, y + 8, 6, 2, '#b3b9c5');
    px(x - 1, y + 8, 2, 2, mood > 0 ? '#2fd47a' : mood < 0 ? '#ff5c6c' : '#7d8cff');
    px(x - 5, y + 10, 10, 1, '#8e94a0');
    if (t % 40 < 20) px(x - 3, y + 6, 6, 1, 'rgba(160,220,255,.35)');
  }

  function person(s, t) {
    const bx = Math.round(s.x - 6);
    const talk = speaking === s.id;
    const bob = talk ? (Math.floor(t / 6) % 2) : (Math.floor(t / 20) % 2 === 0 ? 0 : 0);
    const by = Math.round(s.y - 1 - bob);
    const blink = t % 150 < 5;
    const mouthOpen = talk && t % 12 < 6;
    for (let r = 0; r < BODY.length; r += 1) {
      for (let c = 0; c < 12; c += 1) {
        let ch = BODY[r][c];
        if (ch === '.') continue;
        let col;
        if (ch === 'H') col = s.hair;
        else if (ch === 'S') col = s.skin;
        else if (ch === 'E') col = blink ? s.skin : '#1a1a22';
        else if (ch === 'M') col = mouthOpen ? '#7a2a2a' : shade(s.skin, 0.75);
        else if (ch === 'C') col = s.shirt;
        else if (ch === 'D') col = shade(s.shirt, 0.8);
        px(bx + c, by + r, 1, 1, col);
      }
    }
    // 머리 모양
    const hx = bx;
    const hy = by;
    if (s.style === 'bob') { px(hx + 1, hy + 3, 1, 4, s.hair); px(hx + 10, hy + 3, 1, 4, s.hair); }
    if (s.style === 'long') { px(hx + 1, hy + 3, 2, 6, s.hair); px(hx + 9, hy + 3, 2, 6, s.hair); }
    if (s.style === 'spiky') { [3, 5, 7].forEach((c) => px(hx + c, hy, 1, 1, s.hair)); px(hx + 4, hy - 1, 1, 1, s.hair); px(hx + 8, hy, 1, 1, s.hair); }
    if (s.style === 'side') { px(hx + 3, hy + 2, 6, 1, shade(s.hair, 1.3)); }
    if (s.style === 'short') { px(hx + 2, hy + 3, 1, 1, s.hair); px(hx + 9, hy + 3, 1, 1, s.hair); }
    if (s.style === 'cap') { px(hx + 2, hy, 8, 3, s.cap); px(hx + 6, hy + 2, 5, 1, shade(s.cap, 0.7)); }
    // 소품
    if (s.acc === 'glasses') { px(hx + 3, hy + 4, 3, 1, '#222'); px(hx + 7, hy + 4, 3, 1, '#222'); px(hx + 6, hy + 4, 1, 1, '#222'); }
    if (s.acc === 'headset') { px(hx + 1, hy + 2, 1, 4, '#222'); px(hx + 10, hy + 2, 1, 4, '#222'); px(hx + 2, hy + 1, 8, 1, '#222'); px(hx + 8, hy + 6, 3, 1, '#222'); }
    if (s.acc === 'tie') { px(hx + 6, hy + 8, 1, 3, '#c0392b'); px(hx + 5, hy + 8, 1, 1, '#c0392b'); }
    if (s.acc === 'beard') { px(hx + 3, hy + 5, 6, 2, shade(s.hair, 1.2)); px(hx + 5, hy + 6, 2, 1, mouthOpen ? '#7a2a2a' : shade(s.hair, 1.2)); }
    // 타이핑 손
    if (!talk && (busy || t % 90 < 50)) {
      const k = t % 8 < 4 ? 0 : 1;
      px(bx + 2, by + 10 + k, 2, 1, s.skin); px(bx + 8, by + 11 - k, 2, 1, s.skin);
    }
  }

  function cat(s, t) {
    const x = Math.round(s.x - 7);
    const y = Math.round(s.y - 2);
    // 의자 등받이
    px(x - 1, y - 2, 16, 14, '#5a2a2a'); px(x, y - 1, 14, 12, '#7a3535');
    const fur = '#f0a54a';
    const dark = '#c97a2a';
    const talk = speaking === s.id;
    // 귀
    px(x + 2, y, 2, 2, fur); px(x + 10, y, 2, 2, fur); px(x + 3, y + 1, 1, 1, '#f7c6c6'); px(x + 10, y + 1, 1, 1, '#f7c6c6');
    // 머리
    px(x + 1, y + 2, 12, 7, fur);
    px(x + 3, y + 2, 1, 2, dark); px(x + 7, y + 2, 1, 2, dark); px(x + 10, y + 2, 1, 2, dark);
    const blink = t % 170 < 5;
    px(x + 4, y + 5, 2, blink ? 1 : 2, '#1a1a22'); px(x + 9, y + 5, 2, blink ? 1 : 2, '#1a1a22');
    px(x + 7, y + 7, 1, 1, '#e86a8a');
    if (talk && t % 12 < 6) px(x + 6, y + 8, 3, 1, '#7a2a2a');
    // 수염
    px(x - 1, y + 7, 3, 1, '#fff'); px(x + 12, y + 7, 3, 1, '#fff');
    // 넥타이·몸
    px(x + 2, y + 9, 10, 4, '#2b2b3a'); px(x + 6, y + 9, 2, 3, '#e0b84a');
    // 꼬리 흔들기
    const k = Math.floor(t / 15) % 2;
    px(x + 14, y + 6 + k, 2, 1, fur); px(x + 15, y + 4 + k, 1, 2, fur);
    // 큰 책상 + 돈더미 + 트로피(별)
    px(x - 10, y + 13, 36, 5, '#4a2e1b'); px(x - 10, y + 18, 36, 1, '#2e1c10');
    px(x - 9, y + 11, 6, 2, '#3fae5a'); px(x - 9, y + 9, 6, 2, '#55c271');
    px(x + 20, y + 8, 3, 3, '#f5d04a'); px(x + 19, y + 9, 5, 1, '#f5d04a'); px(x + 21, y + 11, 1, 2, '#c9a32e');
  }

  function drawStaff(s, i) {
    const t = frame + i * 23;
    const dim = focus && !focus.has(s.id);
    ctx.save();
    ctx.translate(s.x, s.y); ctx.scale(K, K); ctx.translate(-s.x, -s.y);
    if (dim) ctx.globalAlpha = 0.35;
    if (s.cat) { cat(s, t); ctx.restore(); return; }
    person(s, t);
    desk(s.x, s.y, s.id === 'chief');
    laptop(s.x, s.y, moods[s.id] || 0, t);
    if (s.id === 'chief') { // 보조 모니터 둘
      px(s.x - 15, s.y + 2, 7, 8, '#20232c'); px(s.x - 14, s.y + 3, 5, 5, (moods.chief || 0) >= 0 ? '#1e5f3a' : '#6a1f2a');
      px(s.x + 8, s.y + 2, 7, 8, '#20232c'); px(s.x + 9, s.y + 3, 5, 5, '#1f3b5a');
    }
    if (speaking === s.id) { // 말할 때 발밑 빛
      ctx.globalAlpha = 0.25 + 0.15 * Math.sin(frame / 6);
      px(s.x - 9, s.y + 22, 18, 2, '#ffe066');
    }
    ctx.restore();
  }

  let raf = 0;
  function tick() {
    frame += 1;
    drawRoom();
    STAFF.forEach(drawStaff);
    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else { cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); }
  });

  // 말풍선
  const timers = new Map();
  function say(id, text, ms = 5000) {
    const s = STAFF.find((x) => x.id === id);
    if (!s) return;
    let b = bubbles.querySelector(`[data-b="${id}"]`);
    if (!b) {
      b = document.createElement('div');
      b.className = 'pbubble';
      b.dataset.b = id;
      bubbles.appendChild(b);
    }
    b.textContent = text;
    b.classList.toggle('right', s.x > W * 0.62);
    b.classList.toggle('left', s.x < W * 0.3);
    pos(b, s.x, s.y - (s.cat ? 10 : 6));
    clearTimeout(timers.get(id));
    if (ms) timers.set(id, setTimeout(() => b.remove(), ms));
  }
  function clearBubbles() { bubbles.innerHTML = ''; timers.forEach((t) => clearTimeout(t)); timers.clear(); }

  function showStamp(verdict) {
    stamp.hidden = false;
    stamp.className = `stamp v-${verdict}`;
    stamp.textContent = verdict === 'long' ? 'LONG' : verdict === 'short' ? 'SHORT' : '관망';
    stamp.classList.remove('go');
    void stamp.offsetWidth;
    stamp.classList.add('go');
    setTimeout(() => { stamp.hidden = true; }, 2600);
  }

  return {
    say,
    clearBubbles,
    showStamp,
    setSpeaking(id) {
      speaking = id;
      wrap.querySelectorAll('.tag').forEach((t) => t.classList.toggle('on', t.dataset.id === id));
    },
    setFocus(ids) {
      focus = ids ? new Set(ids) : null;
      wrap.querySelectorAll('.tag').forEach((t) => t.classList.toggle('dim', !!focus && !focus.has(t.dataset.id)));
    },
    update({ weatherTier, board, mood, running, live }) {
      if (weatherTier) weather = weatherTier;
      if (board) { led.textContent = board.text; led.className = `led-txt ${board.up ? 'up' : 'down'}`; }
      if (mood) moods = { ...moods, ...mood };
      if (live) { lbS.textContent = live.text; lbT.classList.toggle('on', !!live.on); }
      busy = !!running;
    },
    stop() { cancelAnimationFrame(raf); },
  };
}
