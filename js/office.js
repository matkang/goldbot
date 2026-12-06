// 둥근 사무실 — 직원 13명은 동그란 로봇(네모난 화면 얼굴 + 둥근 네모 눈). 모든 그림은 이 파일에서 직접 그림(외부 그림 없음).
// 좌표는 200×290 논리 단위, 캔버스는 Q배 크게 만들어 매끄럽게. 글자(이름표·말풍선·전광판)는 HTML로 겹쳐 선명하게.
//   눈 모양이 상태를 보여줌: 평소 = 둥근 네모 · 말할 때 = 웃는 눈(^ ^) · 일할 때 = 눈이 좌우로 · 깜빡임 = 가는 줄
const W = 200;
const H = 290;
const Q = 4; // 캔버스 해상도 배수(논리 1 = 실제 4픽셀)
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
    desc: '바이비트 롱/숏 계좌 비율과 공포·탐욕 지수로 군중이 과열인지 겁먹었는지 봅니다(쏠리면 반대로).' },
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
  { id: 'res', name: '리서치룸 · 토론', x: 50, y: R2 - 16 },
  { id: 'scalp', name: '스캘핑 데스크', x: 150, y: R2 - 16 },
  { id: 'risk', name: '리스크 위원회', x: 75, y: R3 - 16 },
  { id: 'desk', name: '트레이딩 룸', x: 175, y: R3 - 16 },
  { id: 'ceo', name: '대표실', x: 124, y: R4 - 16 },
];

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (s) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}
function rr(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

// 로봇 직원 — (cx, cy) = 머리 가운데. look = 눈이 보는 쪽(-1~1). 크기는 논리 단위.
function drawBot(ctx, s, cx, cy, { talk = false, blink = false, look = 0, t = 0 } = {}) {
  const body = s.shirt;
  // 몸(둥근 반원 모양)
  rr(ctx, cx - 9, cy + 7, 18, 11, 6, body);
  rr(ctx, cx - 9, cy + 7, 18, 4, 3, shade(body, 1.15));
  // 안테나 + 동그란 끝(머리색)
  ctx.strokeStyle = '#d9d2c0'; ctx.lineWidth = 1; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx, cy - 9); ctx.lineTo(cx, cy - 12.5); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy - 13.5, 2, 0, Math.PI * 2); ctx.fillStyle = s.hair; ctx.fill();
  // 머리(둥근 네모) + 얼굴 화면
  rr(ctx, cx - 10, cy - 9.5, 20, 17, 7, '#f4efe4');
  rr(ctx, cx - 8, cy - 7.5, 16, 12.5, 5, '#1d2230');
  // 귀(머리색)
  rr(ctx, cx - 12, cy - 4, 2.5, 6, 1.2, s.hair); rr(ctx, cx + 9.5, cy - 4, 2.5, 6, 1.2, s.hair);
  // 눈
  const eye = s.eye || '#7ff0d8';
  const ex = look * 1.6;
  ctx.fillStyle = eye; ctx.strokeStyle = eye;
  [-3.6, 3.6].forEach((dx) => {
    const x = cx + dx + ex;
    if (blink) { rr(ctx, x - 2, cy - 1.6, 4, 1, 0.5, eye); return; }
    if (talk) { // 웃는 눈 ^ ^
      ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(x, cy - 0.6, 1.9, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); return;
    }
    rr(ctx, x - 2, cy - 4, 4, 4.6, 1.5, eye);
    rr(ctx, x - 1.1, cy - 3.4, 1.2, 1.2, 0.6, 'rgba(255,255,255,.85)');
  });
  // 입: 말할 때 동그랗게 열렸다 닫힘
  if (talk) { const o = t % 12 < 6 ? 1.6 : 0.8; rr(ctx, cx - 1.5, cy + 2, 3, o, 0.8, eye); }
  // 볼 터치
  ctx.fillStyle = 'rgba(255,120,150,.45)';
  ctx.beginPath(); ctx.ellipse(cx - 6, cy + 2.2, 1.4, 0.9, 0, 0, Math.PI * 2); ctx.ellipse(cx + 6, cy + 2.2, 1.4, 0.9, 0, 0, Math.PI * 2); ctx.fill();
  // 소품
  ctx.lineWidth = 0.9;
  if (s.acc === 'glasses') { ctx.strokeStyle = '#f5d04a'; [-3.6, 3.6].forEach((dx) => { ctx.beginPath(); ctx.roundRect(cx + dx - 2.8, cy - 4.6, 5.6, 5.6, 2); ctx.stroke(); }); }
  if (s.acc === 'headset') { ctx.strokeStyle = '#3a3a48'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(cx, cy - 2, 11.5, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke(); }
  if (s.acc === 'tie') rr(ctx, cx - 1, cy + 8, 2, 6, 1, '#e2483d');
  if (s.acc === 'beard') rr(ctx, cx - 4, cy + 5, 8, 2.4, 1.2, shade(s.hair, 1.3));
  if (s.acc === 'up') { ctx.fillStyle = '#7dff9a'; ctx.beginPath(); ctx.moveTo(cx, cy + 9); ctx.lineTo(cx + 3, cy + 13); ctx.lineTo(cx - 3, cy + 13); ctx.fill(); }
  if (s.acc === 'down') { ctx.fillStyle = '#ffb0b0'; ctx.beginPath(); ctx.moveTo(cx, cy + 14); ctx.lineTo(cx + 3, cy + 10); ctx.lineTo(cx - 3, cy + 10); ctx.fill(); }
  if (s.acc === 'bolt') { ctx.fillStyle = '#f5d04a'; ctx.beginPath(); ctx.moveTo(cx + 1, cy + 8.5); ctx.lineTo(cx - 2, cy + 12.5); ctx.lineTo(cx + 0.5, cy + 12.5); ctx.lineTo(cx - 1, cy + 16); ctx.lineTo(cx + 2.5, cy + 11.5); ctx.lineTo(cx, cy + 11.5); ctx.fill(); }
  if (s.style === 'cap') rr(ctx, cx - 9, cy - 11, 18, 4, 2, s.cap);
  if (s.style === 'band') rr(ctx, cx - 10, cy - 7, 20, 1.6, 0.8, '#f5d04a');
}

// 대표 고양이 — 동그란 얼굴, 둥근 네모 눈
function drawCat(ctx, cx, cy, { talk = false, blink = false } = {}) {
  const fur = '#f6b25a';
  ctx.fillStyle = fur;
  ctx.beginPath(); ctx.moveTo(cx - 9, cy - 3); ctx.lineTo(cx - 8, cy - 11); ctx.lineTo(cx - 3, cy - 7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(cx + 9, cy - 3); ctx.lineTo(cx + 8, cy - 11); ctx.lineTo(cx + 3, cy - 7); ctx.fill();
  rr(ctx, cx - 10, cy - 8, 20, 16, 8, fur);
  rr(ctx, cx - 6, cy + 1, 12, 6, 3, '#fde3bd');
  const e = '#2a2230';
  [-4, 4].forEach((dx) => { if (blink) rr(ctx, cx + dx - 1.8, cy - 2, 3.6, 0.9, 0.45, e); else { rr(ctx, cx + dx - 1.8, cy - 4, 3.6, 4, 1.4, e); rr(ctx, cx + dx - 1, cy - 3.5, 1.1, 1.1, 0.55, '#fff'); } });
  rr(ctx, cx - 1, cy + 1, 2, 1.4, 0.7, '#e86a8a');
  if (talk) rr(ctx, cx - 1.6, cy + 3.2, 3.2, 1.6, 0.8, '#7a2a3a');
  ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 0.6; ctx.lineCap = 'round';
  [[-1, 2], [1, 2], [-1, 3.6], [1, 3.6]].forEach(([d, y]) => { ctx.beginPath(); ctx.moveTo(cx + d * 6, cy + y); ctx.lineTo(cx + d * 12, cy + y - 0.8 + (y > 3 ? 1.6 : 0)); ctx.stroke(); });
  rr(ctx, cx - 8, cy + 8, 16, 7, 4, '#2b2b3a');
  rr(ctx, cx - 1.2, cy + 8, 2.4, 5, 1.2, '#e0b84a');
}

// 초상화(판정 보드·가이드용) — 64×56 캔버스에 둥근 배경
export function portrait(canvas, id) {
  const s = STAFF.find((x) => x.id === id);
  canvas.width = 64;
  canvas.height = 56;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(4, 0, 0, 4, 0, 0);
  rr(ctx, 0, 0, 16, 14, 4, '#2a2333');
  if (!s) return;
  ctx.translate(8, 7.4); ctx.scale(0.42, 0.42);
  if (s.cat) drawCat(ctx, 0, 0, {}); else drawBot(ctx, s, 0, 0, {});
}

export function createOffice(root) {
  root.innerHTML = `
    <div class="office-wrap">
      <canvas class="office-cv" width="${W * Q}" height="${H * Q}" aria-label="사무실"></canvas>
      <div class="ov led"><span class="led-dot"></span><span class="led-txt"></span></div>
      <div class="ov live-board"><b class="lb-t">● LIVE</b><span class="lb-s">분석 대기</span></div>
      ${TEAMS.map((z) => `<div class="ov zone" data-team="${z.id}" data-x="${z.x}" data-y="${z.y}">${z.name}</div>`).join('')}
      ${STAFF.map((s) => `<div class="ov tag${s.cat ? ' plate' : ''}" data-id="${s.id}" data-x="${s.x}" data-y="${s.y + (s.cat ? 27 : 32)}">${s.name}</div>`).join('')}
      <div class="bubbles"></div>
      <div class="stamp" hidden></div>
    </div>`;
  const wrap = root.querySelector('.office-wrap');
  const cv = root.querySelector('canvas');
  const ctx = cv.getContext('2d');
  ctx.setTransform(Q, 0, 0, Q, 0, 0);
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
  const R = (x, y, w, h, r, c) => rr(ctx, x, y, w, h, r, c);
  const dot = (x, y, r, c) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill(); };

  function skyColors() {
    const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Seoul' }).format(new Date()));
    if (h >= 7 && h < 17) return { sky: '#8fd3fb', night: false };
    if (h >= 17 && h < 19) return { sky: '#f6a97c', night: false };
    if (h >= 5 && h < 7) return { sky: '#c3b2ec', night: false };
    return { sky: '#26305f', night: true };
  }

  function drawRoom() {
    // 벽: 부드러운 그라데이션
    const g = ctx.createLinearGradient(0, 0, 0, 46);
    g.addColorStop(0, '#463c5e'); g.addColorStop(1, '#383050');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, 46);
    // 창문(둥근)
    const sc = skyColors();
    R(4, 4, 46, 32, 7, '#f1e6d0');
    R(6, 6, 42, 28, 5.5, weather === 'storm' ? '#46506e' : sc.sky);
    ctx.save(); ctx.beginPath(); ctx.roundRect(6, 6, 42, 28, 5.5); ctx.clip();
    if (sc.night) {
      dot(39, 13, 3.4, '#f7f1c4'); dot(40.6, 12, 3, '#26305f');
      for (let i = 0; i < 8; i += 1) if ((frame / 30 + i) % 7 > 1) dot(10 + (i * 5) % 32, 10 + (i * 7) % 18, 0.6, '#ffe28a');
    } else if (weather === 'clear') {
      dot(38, 14, 5, '#ffe066'); dot(38, 14, 7, 'rgba(255,224,102,.25)');
    }
    if (weather !== 'clear') {
      const cx = 4 + ((frame / 8) % 46);
      dot(cx, 16, 3.4, '#eef2f8'); dot(cx + 4, 14.5, 4.2, '#eef2f8'); dot(cx + 8.5, 16, 3.2, '#eef2f8');
      dot(16, 25, 2.4, '#d5dce6'); dot(19.5, 24, 3, '#d5dce6'); dot(23, 25, 2.2, '#d5dce6');
    }
    if (weather === 'storm') {
      ctx.fillStyle = '#a8cbff';
      drops.forEach((d) => { ctx.fillRect(6 + d.x, 6 + d.y, 0.6, 2.2); d.y += 1.4; if (d.y > 26) { d.y = 0; d.x = Math.random() * 40; } });
      if (frame % 100 < 3) { ctx.fillStyle = 'rgba(255,255,220,.6)'; ctx.fillRect(6, 6, 42, 28); }
    }
    ctx.restore();
    R(26.2, 6, 1.6, 28, 0.8, '#f1e6d0'); R(6, 19.2, 42, 1.6, 0.8, '#f1e6d0');
    // 차트 액자
    R(55, 6, 22, 28, 5, '#f1e6d0'); R(57, 8, 18, 24, 3.5, '#1d2230');
    [[60, 24, 5, '#2fd47a'], [63, 20, 8, '#2fd47a'], [66, 22, 5, '#ff6f7d'], [69, 16, 9, '#2fd47a'], [72, 12, 8, '#2fd47a']].forEach(([x, y, h, c]) => R(x - 1, y, 2, h, 1, c));
    // 동그란 시계
    dot(89, 15, 7, '#f1e6d0'); dot(89, 15, 5.6, '#fff');
    const t = new Date();
    const hh = (t.getHours() % 12) / 12 * Math.PI * 2 + (t.getMinutes() / 60) * (Math.PI / 6);
    const mm = t.getMinutes() / 60 * Math.PI * 2;
    ctx.strokeStyle = '#3a3048'; ctx.lineCap = 'round';
    ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(89, 15); ctx.lineTo(89 + Math.sin(hh) * 2.8, 15 - Math.cos(hh) * 2.8); ctx.stroke();
    ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(89, 15); ctx.lineTo(89 + Math.sin(mm) * 4.2, 15 - Math.cos(mm) * 4.2); ctx.stroke();
    // 전광판 자리(글자는 HTML)
    R(106, 5, 90, 16, 6, '#14121c'); R(106, 23, 90, 13, 6, '#151a24');
    // 바닥: 따뜻한 한 가지 색 + 부드러운 줄
    const f = ctx.createLinearGradient(0, 46, 0, H);
    f.addColorStop(0, '#b0865a'); f.addColorStop(1, '#9a7350');
    ctx.fillStyle = f; ctx.fillRect(0, 46, W, H - 46);
    // 팀 구역(둥근 카펫)
    R(3, R1 - 18, 194, 54, 10, 'rgba(90,130,220,.22)');
    R(3, R2 - 18, 94, 54, 10, 'rgba(240,150,60,.22)');
    R(103, R2 - 18, 94, 54, 10, 'rgba(60,190,230,.2)');
    R(3, R3 - 18, 144, 54, 10, 'rgba(230,90,110,.2)');
    R(153, R3 - 18, 44, 54, 10, 'rgba(60,190,120,.24)');
    R(101, R4 - 18, 96, 50, 10, 'rgba(150,100,60,.3)');
    // 정수기·화분·커피
    R(10, R4 - 6, 14, 24, 5, '#7c8394'); R(12, R4 - 3, 10, 8, 3, '#2a2e3a'); R(14, R4 + 8, 6, 4, 2, '#eef0f4');
    if (frame % 120 < 60) dot(17, R4 - 9 - ((frame / 10) % 4), 0.8, 'rgba(255,255,255,.6)');
    R(34, R4 + 4, 10, 15, 4, '#b9784e'); dot(39, R4 - 1, 7, '#4cc06a'); dot(35, R4 - 5, 4.5, '#5fd07c'); dot(43, R4 - 4, 4, '#5fd07c');
    R(58, R4 - 4, 10, 22, 4, '#d8ecf5'); R(59, R4 - 11, 8, 8, 3, '#8fd3fb');
  }

  function desk(x, y) {
    R(x - 12, y + 16, 24, 5, 2.5, '#6e4a30');
    R(x - 10, y + 21, 2.4, 6, 1.2, '#523522'); R(x + 7.6, y + 21, 2.4, 6, 1.2, '#523522');
  }
  function laptop(x, y, mood, t) {
    R(x - 5, y + 11, 10, 6, 2, '#d7dce6');
    dot(x, y + 14, 1.3, mood > 0 ? '#2fd47a' : mood < 0 ? '#ff6f7d' : '#8f9cff');
    if (t % 40 < 20) R(x - 3.5, y + 11.6, 7, 0.8, 0.4, 'rgba(160,220,255,.5)');
  }

  function drawStaff(s, i) {
    const t = frame + i * 23;
    const dim = focus && !focus.has(s.id);
    const talk = speaking === s.id;
    ctx.save();
    if (dim) ctx.globalAlpha = 0.35;
    if (s.cat) {
      const bob = Math.sin(t / 20) * 0.6;
      R(s.x - 22, s.y + 14, 44, 7, 3.5, '#5a3a24');
      dot(s.x - 17, s.y + 11, 3.2, '#5fd07c');
      dot(s.x + 16, s.y + 11.5, 2.6, '#f5d04a');
      drawCat(ctx, s.x, s.y + 4 + bob, { talk: talk && t % 12 < 6, blink: t % 170 < 5 });
    } else {
      // 말할 때는 통통 튀고, 일할 때는 눈이 좌우로
      const bob = talk ? Math.abs(Math.sin(t / 5)) * 1.6 : Math.sin(t / 30) * 0.4;
      const look = !talk && (busy || t % 90 < 50) ? Math.sin(t / 14) : 0;
      if (talk) { ctx.globalAlpha = (dim ? 0.35 : 1) * (0.3 + 0.15 * Math.sin(frame / 6)); R(s.x - 12, s.y + 26, 24, 3, 1.5, '#ffe066'); ctx.globalAlpha = dim ? 0.35 : 1; }
      drawBot(ctx, s, s.x, s.y + 2 - bob, { talk, blink: t % 150 < 5, look, t });
      desk(s.x, s.y);
      laptop(s.x, s.y, moods[s.id] || 0, t);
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
