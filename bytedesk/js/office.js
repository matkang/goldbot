// 픽셀 사무실 — 로봇 직원 넷이 지표를 보고 말한다. 그림은 전부 코드로 그린다(외부 그림 없음).
const W = 160;
const H = 120;

export const STAFF = [
  { id: 'chart', name: '차티', role: '차트 담당', color: '#4fd1c5', x: 14, y: 70 },
  { id: 'trend', name: '트렌', role: '추세 담당', color: '#f6ad55', x: 52, y: 70 },
  { id: 'risk', name: '가드', role: '리스크 담당', color: '#fc8181', x: 90, y: 70 },
  { id: 'trade', name: '오토', role: '매매 담당', color: '#9f7aea', x: 128, y: 70 },
];

export function createOffice(root) {
  root.innerHTML = `
    <div class="office-wrap">
      <canvas class="office-cv" width="${W}" height="${H}" aria-label="픽셀 사무실"></canvas>
      <div class="bubbles"></div>
    </div>
    <div class="office-feed"></div>`;
  const cv = root.querySelector('canvas');
  const ctx = cv.getContext('2d');
  const bubbles = root.querySelector('.bubbles');
  const feed = root.querySelector('.office-feed');
  let weather = 'cloudy';
  let board = { sym: 'BTC', price: '', up: true };
  let moods = { chart: 0, trend: 0, risk: 0, trade: 0 }; // 1 = 좋음, -1 = 나쁨
  let lines = {};
  let busy = false;
  let frame = 0;
  let rain = Array.from({ length: 14 }, () => ({ x: Math.random() * 40, y: Math.random() * 26 }));

  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };

  function drawRoom() {
    // 벽·바닥
    px(0, 0, W, 64, '#2a2a3d');
    for (let x = 0; x < W; x += 8) px(x, 0, 1, 64, '#2f2f45');
    px(0, 64, W, 56, '#3b3346');
    for (let y = 64; y < H; y += 8) for (let x = (y / 8) % 2 ? 0 : 8; x < W; x += 16) px(x, y, 8, 8, '#433a50');
    px(0, 62, W, 2, '#1d1d2b');
    // 창문 + 날씨
    px(8, 8, 44, 30, '#1b1b28');
    const sky = weather === 'clear' ? '#6ec3ff' : weather === 'cloudy' ? '#8a9bb0' : '#3b4558';
    px(10, 10, 40, 26, sky);
    if (weather === 'clear') {
      px(36, 13, 8, 8, '#ffe066'); px(34, 15, 12, 4, '#ffe066'); px(38, 11, 4, 12, '#ffe066');
    } else {
      const cx = 14 + ((frame / 6) % 30);
      px(cx, 16, 14, 5, '#e2e8f0'); px(cx + 3, 13, 8, 4, '#e2e8f0');
      px(18, 22, 12, 4, '#cbd5e0'); px(20, 20, 7, 3, '#cbd5e0');
    }
    if (weather === 'storm') {
      ctx.fillStyle = '#a0c4ff';
      rain.forEach((d) => {
        ctx.fillRect(10 + d.x, 10 + d.y, 1, 2);
        d.y += 1.5; if (d.y > 24) { d.y = 0; d.x = Math.random() * 39; }
      });
      if (frame % 90 < 4) px(30, 12, 2, 10, '#fff7a8');
    }
    px(29, 10, 2, 26, '#1b1b28'); px(10, 22, 40, 2, '#1b1b28');
    // 전광판
    px(62, 8, 90, 22, '#111');
    px(63, 9, 88, 20, '#0b0b0b');
    ctx.font = '8px monospace';
    ctx.fillStyle = board.up ? '#48f08b' : '#ff6b6b';
    ctx.fillText(`${board.sym} ${board.price}`, 66, 22);
    // 화분·시계
    px(146, 44, 8, 10, '#8b5a3c'); px(144, 36, 12, 8, '#3fae5a'); px(147, 32, 6, 5, '#55c271');
    px(66, 36, 10, 10, '#e2e8f0'); px(70, 38, 1, 4, '#222'); px(70, 41, 3, 1, '#222');
  }

  function drawBot(s, i) {
    const t = frame + i * 17;
    const bob = Math.floor(t / 15) % 2;
    const { x, y } = s;
    // 책상·모니터
    px(x - 4, y + 14, 30, 4, '#6b4f3a');
    px(x - 2, y + 18, 2, 12, '#4a3627'); px(x + 22, y + 18, 2, 12, '#4a3627');
    px(x + 4, y - 4, 16, 11, '#1a1a1a');
    const m = moods[s.id];
    const scr = m > 0 ? '#1e5f3a' : m < 0 ? '#6a1f2a' : '#1f3b5a';
    px(x + 5, y - 3, 14, 9, scr);
    // 모니터 속 작은 그래프
    ctx.fillStyle = m >= 0 ? '#48f08b' : '#ff6b6b';
    for (let k = 0; k < 12; k += 1) {
      const v = Math.sin((t / 10) + k) * 2 + (m >= 0 ? -k / 4 : k / 4);
      ctx.fillRect(x + 6 + k, y + 1 + Math.round(v), 1, 1);
    }
    px(x + 11, y + 7, 2, 3, '#333');
    // 로봇 몸
    const by = y + 6 - bob;
    px(x - 2, by, 10, 9, s.color);            // 머리
    px(x, by + 3, 2, 2, busy && s.id === 'trade' && t % 20 < 10 ? '#fff' : '#111'); // 눈
    px(x + 4, by + 3, 2, 2, '#111');
    px(x + 2, by - 3, 1, 3, '#ccc');           // 안테나
    px(x + 1, by - 4, 3, 2, (t % 40 < 20) ? '#ff5' : '#aa3');
    px(x - 1, by + 9, 8, 6, s.color);          // 몸
    px(x + 7, by + 11 - (t % 8 < 4 ? 1 : 0), 4, 2, s.color); // 타이핑 팔
    // 이름표(색 띠)
    px(x + 2, y + 36, 16, 3, s.color);
  }

  function tick() {
    frame += 1;
    drawRoom();
    STAFF.forEach(drawBot);
    raf = requestAnimationFrame(tick);
  }
  let raf = requestAnimationFrame(tick);

  function renderBubbles() {
    bubbles.innerHTML = '';
    STAFF.forEach((s) => {
      const txt = lines[s.id];
      if (!txt) return;
      const b = document.createElement('div');
      b.className = `bubble b-${s.id}`;
      b.style.setProperty('--c', s.color);
      b.innerHTML = '<b></b><span></span>';
      b.querySelector('b').textContent = s.name;
      b.querySelector('span').textContent = txt;
      bubbles.appendChild(b);
    });
  }

  return {
    update({ weatherTier, sym, price, up, staff, mood, running, feedItems }) {
      if (weatherTier) weather = weatherTier;
      if (sym) board = { sym, price: price || '', up };
      if (mood) moods = { ...moods, ...mood };
      busy = !!running;
      if (staff) { lines = staff; renderBubbles(); }
      if (feedItems) {
        feed.innerHTML = '';
        feedItems.forEach((f) => {
          const d = document.createElement('div');
          d.className = `feed-item k-${f.kind}`;
          const tm = new Date(f.t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
          d.innerHTML = '<span class="ft"></span><span class="fx"></span>';
          d.querySelector('.ft').textContent = tm;
          d.querySelector('.fx').textContent = f.text;
          feed.appendChild(d);
        });
      }
    },
    stop() { cancelAnimationFrame(raf); },
  };
}
