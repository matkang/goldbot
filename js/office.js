// 픽셀 사무실 — 13명. 모든 그림은 이 파일의 픽셀 지도로 직접 그린다(외부 그림 없음).
// 캔버스 200×290 논리 픽셀, 직원은 2배로 그림. 글자(이름표·말풍선·전광판)는 HTML로 겹쳐 선명하게.
const W = 200;
const H = 290;
const K = 2;
const R1 = 64;
const R2 = 122;
const R3 = 180;
const R4 = 240;

// team: an(분석실) res(리서치룸) scalp(스캘핑 데스크) risk(리스크 위원회) desk(트레이딩 룸) ceo(대표실)
export const STAFF = [
  { id: 'tech', name: 'Mint', role: '기술적 분석', team: 'an', x: 25, y: R1, hair: '#3dd6b5', skin: '#f2c9a0', shirt: '#2b5aa8', style: 'bob', acc: 'glasses',
    desc: '5분·15분·1시간봉을 함께 읽어요. RSI·볼린저 밴드·이동평균 배열로 방향 편향을 점수로 냅니다.' },
  { id: 'fund', name: 'Rocky', role: '시장 체력', team: 'an', x: 75, y: R1, hair: '#8a5a2b', skin: '#e8b48a', shirt: '#b8475a', style: 'short', acc: null,
    desc: '바이비트 미결제약정(OI) 변화·펀딩비·24시간 거래대금으로 가격이 아니라 시장의 체력을 봅니다.' },
  { id: 'issue', name: 'Navi', role: '이슈 분석', team: 'an', x: 125, y: R1, hair: '#f0d24a', skin: '#f5d1b0', shirt: '#2f9a6a', style: 'side', acc: null,
    desc: '실제로 일어난 시장 이벤트를 잡아요. 급등락 봉, 거래량 폭증, 24시간 고점·저점 돌파를 점수화합니다. 프로 모드에서 뉴스 반영을 켜면 최근 12시간 뉴스의 좋은·나쁜 뉴스 수도 보고해요.' },
  { id: 'mood', name: 'Vibe', role: '시장 심리', team: 'an', x: 175, y: R1, hair: '#8b5cf6', skin: '#f5d1b0', shirt: '#5b3fa8', style: 'long', acc: 'headset',
    desc: '바이비트 롱/숏 계좌 비율로 군중이 한쪽으로 쏠렸는지 봅니다(쏠리면 반대로).' },
  { id: 'bull', name: 'Ollie', role: '매수 논거', team: 'res', x: 25, y: R2, hair: '#e8892b', skin: '#eab48c', shirt: '#d9822b', style: 'spiky', acc: 'up',
    desc: '방금 나온 네 보고서로 오를 이유를 가장 세게 모으는 강세 논객이에요.' },
  { id: 'bear', name: 'Ursa', role: '매도 논거', team: 'res', x: 75, y: R2, hair: '#7a2a2a', skin: '#e8b48a', shirt: '#b8362b', style: 'cap', cap: '#4a1a1a', acc: 'down',
    desc: '같은 자료로 내릴 이유를 모으는 약세 논객. Ollie와 2라운드 토론으로 서로의 허점을 검증해요.' },
  { id: 'scalp', name: 'Bolt', role: '스캘퍼', team: 'scalp', x: 125, y: R2, hair: '#38c8e8', skin: '#f0c49c', shirt: '#2a6ad8', style: 'band', acc: 'bolt',
    desc: '15분봉 이동평균과 박스권으로 진입 지점·무효화(손절) 지점·목표를 잡는 실행 트레이더예요.' },
  { id: 'guard', name: 'Aegis', role: '데스크 리스크', team: 'scalp', x: 175, y: R2, hair: '#a9adb8', skin: '#e8b48a', shirt: '#4a4f5c', style: 'short', acc: 'tie',
    desc: 'Bolt의 계획을 변동폭(ATR)과 배율 기준으로 검증해요. 손절이 너무 좁거나 청산가보다 멀면 고칩니다.' },
  { id: 'aggr', name: 'Red', role: '공격형 리스크', team: 'risk', x: 25, y: R3, hair: '#e2483d', skin: '#eab48c', shirt: '#7a1f2b', style: 'spiky', acc: null,
    desc: '기대수익 관점에서 기회를 놓치지 않는지 점검하는 위원이에요.' },
  { id: 'safe', name: 'Blue', role: '보수형 리스크', team: 'risk', x: 75, y: R3, hair: '#2c8a8a', skin: '#f0c49c', shirt: '#cfe8e8', style: 'bob', acc: null,
    desc: '최악의 시나리오와 손실 한도 관점에서 제동을 거는 위원이에요.' },
  { id: 'neutral', name: 'Gray', role: '중립 의장', team: 'risk', x: 125, y: R3, hair: '#8f95a3', skin: '#e8b48a', shirt: '#5a6274', style: 'side', acc: 'beard',
    desc: '두 의견을 조정해서 판정이 위원회를 통과할지 정하는 의장이에요.' },
  { id: 'chief', name: 'Captain', role: '수석 트레이더', team: 'desk', x: 175, y: R3, hair: '#26262e', skin: '#d9a37a', shirt: '#1f6f4a', style: 'short', acc: 'beard',
    desc: '모든 보고서·토론·계획을 종합해 최종 방향과 확신도를 정하는 데스크 헤드예요.' },
  { id: 'pm', name: 'CEO', role: '대표 · 최종 승인(PM)', team: 'ceo', x: 150, y: R4, cat: true,
    desc: '위원회를 통과한 판정을 최종 승인해요. 걱정이 크면 관망으로 돌립니다.' },
];

export const TEAMS = [
  { id: 'an', name: '분석실', x: 100, y: R1 - 16 },
  { id: 'res', name: '리서치룸 · 토론', x: 50, y: R2 - 10 },
  { id: 'scalp', name: '스캘핑 데스크', x: 150, y: R2 - 10 },
  { id: 'risk', name: '리스크 위원회', x: 75, y: R3 - 10 },
  { id: 'desk', name: '트레이딩 룸', x: 175, y: R3 - 10 },
  { id: 'ceo', name: '대표실', x: 150, y: R4 - 10 },
];

// 사람 상반신 12×11 (앉은 모습). H 머리 S 피부 E 눈 M 입 C 셔츠 D 셔츠 그림자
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

// 사람 그리기(사무실과 초상화가 같이 씀). (bx,by) = 스프라이트 왼쪽 위
export function drawPerson(ctx, s, bx, by, { talk = false, blink = false, t = 0 } = {}) {
  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  const mouthOpen = talk && t % 12 < 6;
  for (let r = 0; r < BODY.length; r += 1) {
    for (let c = 0; c < 12; c += 1) {
      const ch = BODY[r][c];
      if (ch === '.') continue;
      let col;
      if (ch === 'H') col = s.hair;
      else if (ch === 'S') col = s.skin;
      else if (ch === 'E') col = blink ? s.skin : '#1a1a22';
      else if (ch === 'M') col = mouthOpen ? '#7a2a2a' : shade(s.skin, 0.75);
      else if (ch === 'C') col = s.shirt;
      else col = shade(s.shirt, 0.8);
      px(bx + c, by + r, 1, 1, col);
    }
  }
  const hx = bx;
  const hy = by;
  if (s.style === 'bob') { px(hx + 1, hy + 3, 1, 4, s.hair); px(hx + 10, hy + 3, 1, 4, s.hair); }
  if (s.style === 'long') { px(hx + 1, hy + 3, 2, 6, s.hair); px(hx + 9, hy + 3, 2, 6, s.hair); }
  if (s.style === 'spiky') { [3, 5, 7].forEach((c) => px(hx + c, hy, 1, 1, s.hair)); px(hx + 4, hy - 1, 1, 1, s.hair); px(hx + 8, hy, 1, 1, s.hair); }
  if (s.style === 'side') px(hx + 3, hy + 2, 6, 1, shade(s.hair, 1.3));
  if (s.style === 'short') { px(hx + 2, hy + 3, 1, 1, s.hair); px(hx + 9, hy + 3, 1, 1, s.hair); }
  if (s.style === 'cap') { px(hx + 2, hy, 8, 3, s.cap); px(hx + 6, hy + 2, 5, 1, shade(s.cap, 0.7)); }
  if (s.style === 'band') px(hx + 2, hy + 2, 8, 1, '#f5d04a');
  if (s.acc === 'glasses') { px(hx + 3, hy + 4, 3, 1, '#222'); px(hx + 7, hy + 4, 3, 1, '#222'); px(hx + 6, hy + 4, 1, 1, '#222'); }
  if (s.acc === 'headset') { px(hx + 1, hy + 2, 1, 4, '#222'); px(hx + 10, hy + 2, 1, 4, '#222'); px(hx + 2, hy + 1, 8, 1, '#222'); px(hx + 8, hy + 6, 3, 1, '#222'); }
  if (s.acc === 'tie') { px(hx + 6, hy + 8, 1, 3, '#c0392b'); px(hx + 5, hy + 8, 1, 1, '#c0392b'); }
  if (s.acc === 'beard') { px(hx + 3, hy + 5, 6, 2, shade(s.hair, 1.2)); px(hx + 5, hy + 6, 2, 1, mouthOpen ? '#7a2a2a' : shade(s.hair, 1.2)); }
  if (s.acc === 'up') { px(hx + 5, hy + 8, 2, 1, '#7dff9a'); px(hx + 4, hy + 9, 4, 1, '#7dff9a'); }
  if (s.acc === 'down') { px(hx + 4, hy + 8, 4, 1, '#ffb0b0'); px(hx + 5, hy + 9, 2, 1, '#ffb0b0'); }
  if (s.acc === 'bolt') { px(hx + 6, hy + 8, 1, 1, '#f5d04a'); px(hx + 5, hy + 9, 2, 1, '#f5d04a'); px(hx + 5, hy + 10, 1, 1, '#f5d04a'); }
}

export function drawCat(ctx, bx, by, { talk = false, blink = false } = {}) {
  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  const fur = '#f0a54a';
  const dark = '#c97a2a';
  px(bx + 2, by, 2, 2, fur); px(bx + 10, by, 2, 2, fur); px(bx + 3, by + 1, 1, 1, '#f7c6c6'); px(bx + 10, by + 1, 1, 1, '#f7c6c6');
  px(bx + 1, by + 2, 12, 7, fur);
  px(bx + 3, by + 2, 1, 2, dark); px(bx + 7, by + 2, 1, 2, dark); px(bx + 10, by + 2, 1, 2, dark);
  px(bx + 4, by + 5, 2, blink ? 1 : 2, '#1a1a22'); px(bx + 9, by + 5, 2, blink ? 1 : 2, '#1a1a22');
  px(bx + 7, by + 7, 1, 1, '#e86a8a');
  if (talk) px(bx + 6, by + 8, 3, 1, '#7a2a2a');
  px(bx - 1, by + 7, 3, 1, '#fff'); px(bx + 12, by + 7, 3, 1, '#fff');
  px(bx + 2, by + 9, 10, 4, '#2b2b3a'); px(bx + 6, by + 9, 2, 3, '#e0b84a');
}

// 초상화(판정 보드·가이드용)
export function portrait(canvas, id) {
  const s = STAFF.find((x) => x.id === id);
  canvas.width = 16;
  canvas.height = 14;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 16, 14);
  if (!s) return;
  if (s.cat) drawCat(ctx, 1, 1, {}); else drawPerson(ctx, s, 2, 2, {});
}

export function createOffice(root) {
  root.innerHTML = `
    <div class="office-wrap">
      <canvas class="office-cv" width="${W}" height="${H}" aria-label="픽셀 사무실"></canvas>
      <div class="ov led"><span class="led-dot"></span><span class="led-txt"></span></div>
      <div class="ov live-board"><b class="lb-t">● LIVE</b><span class="lb-s">분석 대기</span></div>
      ${TEAMS.map((z) => `<div class="ov zone" data-team="${z.id}" data-x="${z.x}" data-y="${z.y}">◆ ${z.name} ◆</div>`).join('')}
      ${STAFF.map((s) => `<div class="ov tag${s.cat ? ' plate' : ''}" data-id="${s.id}" data-x="${s.x}" data-y="${s.y + (s.cat ? 27 : 32)}">${s.name}</div>`).join('')}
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
  let speaking = null;
  let focus = null;
  let moods = {};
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
    px(0, 0, W, 44, '#0c0c0c'); // 위쪽 벽(1.3.9~ 검은색)
    for (let x = 0; x < W; x += 12) px(x, 0, 1, 44, '#161616');
    px(0, 40, W, 4, '#1e1e1e');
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
    px(56, 7, 20, 26, '#efe6d2'); px(57, 8, 18, 24, '#1b1d2a');
    [[59, 22, 6, '#2fd47a'], [62, 18, 8, '#2fd47a'], [65, 20, 5, '#ff5c6c'], [68, 14, 9, '#2fd47a'], [71, 11, 7, '#2fd47a']].forEach(([x, y, h, c]) => { px(x, y, 2, h, c); });
    px(83, 9, 12, 12, '#f2efe6'); px(84, 10, 10, 10, '#fff');
    const t = new Date();
    const hh = (t.getHours() % 12) / 12 * Math.PI * 2;
    const mm = t.getMinutes() / 60 * Math.PI * 2;
    ctx.fillStyle = '#222';
    for (let r = 0; r < 3; r += 0.5) ctx.fillRect(89 + Math.sin(hh) * r, 15 - Math.cos(hh) * r, 1, 1);
    for (let r = 0; r < 4; r += 0.5) ctx.fillRect(89 + Math.sin(mm) * r, 15 - Math.cos(mm) * r, 1, 1);
    px(106, 5, 90, 16, '#111'); px(107, 6, 88, 14, '#080808');
    px(106, 23, 90, 13, '#111'); px(107, 24, 88, 11, '#0d1218');
    for (let y = 44; y < H; y += 6) {
      px(0, y, W, 6, (y / 6) % 2 ? '#070707' : '#000000'); // 바닥(1.3.9~ 검은색)
      px(0, y + 5, W, 1, '#141414');
      for (let x = ((y * 7) % 31); x < W; x += 31) px(x, y, 1, 5, '#141414');
    }
    // 팀 칸막이(1.4.0~ · Coin Desk 3.4.11~3.4.12와 같게): 방 배경색 대신 흰 칸막이로 팀을 나눔 — 가로(줄 사이)·세로(같은 줄 안)
    const wallH = (y) => { px(0, y, W, 2, '#e9e9e9'); px(0, y + 2, W, 1, '#6f6f6f'); for (let x = 0; x < W; x += 25) px(x, y - 1, 2, 4, '#bdbdbd'); };
    const wallV = (x, y0, y1) => { px(x, y0, 2, y1 - y0, '#e9e9e9'); px(x + 2, y0, 1, y1 - y0, '#6f6f6f'); };
    // 가로 칸막이는 윗줄 책상 다리 끝(직원은 2배로 그려서 다리 끝 = 줄 + 46)에 맞춤
    const legEnd = (r) => r + 47;
    [R1, R2, R3].forEach((r) => wallH(legEnd(r)));
    wallV(99, legEnd(R1) + 2, legEnd(R2));
    wallV(149, legEnd(R2) + 2, legEnd(R3));
    wallV(98, legEnd(R3) + 2, H);
    px(10, R4 - 6, 14, 24, '#5b5f6b'); px(12, R4 - 3, 10, 8, '#20222a'); px(15, R4 + 8, 6, 4, '#e6e6e6');
    if (frame % 120 < 60) px(17, R4 - 9 - ((frame / 10) % 4), 1, 3, 'rgba(255,255,255,.6)');
    px(34, R4 + 4, 10, 16, '#8b5a3c'); px(31, R4 - 7, 16, 12, '#3fae5a'); px(35, R4 - 13, 8, 7, '#55c271');
    px(58, R4 - 4, 10, 22, '#cfe3ef'); px(59, R4 - 10, 8, 7, '#7ec8f5');
  }

  function desk(x, y) {
    px(x - 11, y + 10, 22, 4, '#5c3d26');
    px(x - 11, y + 14, 22, 1, '#3f2918');
    px(x - 10, y + 15, 2, 8, '#3f2918'); px(x + 8, y + 15, 2, 8, '#3f2918');
  }
  function laptop(x, y, mood, t) {
    px(x - 4, y + 7, 8, 4, '#c9ced8'); px(x - 3, y + 8, 6, 2, '#b3b9c5');
    px(x - 1, y + 8, 2, 2, mood > 0 ? '#2fd47a' : mood < 0 ? '#ff5c6c' : '#7d8cff');
    px(x - 5, y + 10, 10, 1, '#8e94a0');
    if (t % 40 < 20) px(x - 3, y + 6, 6, 1, 'rgba(160,220,255,.35)');
  }

  function drawStaff(s, i) {
    const t = frame + i * 23;
    const dim = focus && !focus.has(s.id);
    const talk = speaking === s.id;
    ctx.save();
    ctx.translate(s.x, s.y); ctx.scale(K, K); ctx.translate(-s.x, -s.y);
    if (dim) ctx.globalAlpha = 0.35;
    if (s.cat) {
      const bx = Math.round(s.x - 7);
      const by = Math.round(s.y - 2);
      px(bx - 1, by - 2, 16, 14, '#5a2a2a'); px(bx, by - 1, 14, 12, '#7a3535');
      drawCat(ctx, bx, by, { talk: talk && t % 12 < 6, blink: t % 170 < 5 });
      const k = Math.floor(t / 15) % 2;
      px(bx + 14, by + 6 + k, 2, 1, '#f0a54a'); px(bx + 15, by + 4 + k, 1, 2, '#f0a54a');
      px(bx - 10, by + 13, 36, 5, '#4a2e1b'); px(bx - 10, by + 18, 36, 1, '#2e1c10');
      px(bx - 9, by + 11, 6, 2, '#3fae5a'); px(bx - 9, by + 9, 6, 2, '#55c271');
      px(bx + 20, by + 8, 3, 3, '#f5d04a'); px(bx + 19, by + 9, 5, 1, '#f5d04a'); px(bx + 21, by + 11, 1, 2, '#c9a32e');
    } else {
      const bob = talk ? Math.floor(t / 6) % 2 : 0;
      drawPerson(ctx, s, Math.round(s.x - 6), Math.round(s.y - 1 - bob), { talk, blink: t % 150 < 5, t });
      if (!talk && (busy || t % 90 < 50)) {
        const k2 = t % 8 < 4 ? 0 : 1;
        px(s.x - 4, s.y + 9 + k2, 2, 1, s.skin); px(s.x + 2, s.y + 10 - k2, 2, 1, s.skin);
      }
      desk(s.x, s.y);
      laptop(s.x, s.y, moods[s.id] || 0, t);
      if (talk) { ctx.globalAlpha = 0.25 + 0.15 * Math.sin(frame / 6); px(s.x - 9, s.y + 22, 18, 2, '#ffe066'); }
    }
    ctx.restore();
  }

  // 사무실이 화면에 보일 때만 그림(트레이딩 탭·설정 화면에선 멈춰서 배터리 절약)
  let raf = 0;
  let idle = 0;
  function tick() {
    raf = 0;
    if (wrap.offsetParent === null) { idle = setTimeout(tick, 700); return; }
    frame += 1;
    drawRoom();
    STAFF.forEach(drawStaff);
    raf = requestAnimationFrame(tick);
  }
  const kick = () => { cancelAnimationFrame(raf); clearTimeout(idle); if (!document.hidden) tick(); };
  kick();
  document.addEventListener('visibilitychange', kick);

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
    b.classList.toggle('right', s.x > W * 0.7);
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
      const teams = focus ? new Set(STAFF.filter((s) => focus.has(s.id)).map((s) => s.team)) : null;
      wrap.querySelectorAll('.zone').forEach((z) => z.classList.toggle('dim', !!teams && !teams.has(z.dataset.team)));
    },
    update({ weatherTier, board, mood, running, live }) {
      if (weatherTier) weather = weatherTier;
      if (board) { led.textContent = board.text; led.className = `led-txt ${board.up ? 'up' : 'down'}`; }
      if (mood) moods = { ...moods, ...mood };
      if (live) { lbS.textContent = live.text; lbT.classList.toggle('on', !!live.on); }
      busy = !!running;
    },
  };
}
