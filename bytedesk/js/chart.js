// 캔들 차트(캔버스) — 볼린저 밴드, 포지션 선(평단·익절·손절·청산가), 현재가
import { bb } from './ind.js';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function fmt(p) {
  if (!Number.isFinite(p)) return '';
  if (p >= 1000) return p.toFixed(1);
  if (p >= 10) return p.toFixed(2);
  if (p >= 1) return p.toFixed(3);
  return p.toFixed(5);
}
export { fmt as fmtPrice };

export function createChart(canvas) {
  const ctx = canvas.getContext('2d');
  let data = { bars: [], pos: null, show: 90 };

  function size() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: r.width, h: r.height };
  }

  function draw() {
    const { w, h } = size();
    ctx.clearRect(0, 0, w, h);
    const all = data.bars;
    if (!all.length) {
      ctx.fillStyle = css('--dim');
      ctx.font = '13px ui-monospace, Menlo, monospace';
      ctx.fillText('차트 불러오는 중…', 12, 24);
      return;
    }
    const n = Math.min(data.show, all.length);
    const band = bb(all.map((b) => b.c), 20, 2);
    const off = all.length - n;
    const bars = all.slice(off);
    const padR = 58;
    const cw = (w - padR) / n;
    let hi = -Infinity;
    let lo = Infinity;
    bars.forEach((b, i) => {
      hi = Math.max(hi, b.h, band.up[off + i] || -Infinity);
      lo = Math.min(lo, b.l, band.lo[off + i] || Infinity);
    });
    const p = data.pos;
    if (p) {
      for (const v of [p.avg, p.tp, p.sl]) if (v) { hi = Math.max(hi, v); lo = Math.min(lo, v); }
    }
    const pad = (hi - lo) * 0.06 || 1;
    hi += pad;
    lo -= pad;
    const y = (v) => ((hi - v) / (hi - lo)) * (h - 18) + 6;

    // 격자
    ctx.strokeStyle = css('--grid');
    ctx.lineWidth = 1;
    ctx.fillStyle = css('--dim');
    ctx.font = '10px ui-monospace, Menlo, monospace';
    for (let i = 0; i <= 4; i += 1) {
      const v = lo + ((hi - lo) * i) / 4;
      const yy = Math.round(y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
      ctx.fillText(fmt(v), w - padR + 4, yy + 3);
    }

    // 볼린저 밴드
    const line = (arr, color, dash = []) => {
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      bars.forEach((_, i) => {
        const v = arr[off + i];
        if (!Number.isFinite(v)) return;
        const x = i * cw + cw / 2;
        if (!started) { ctx.moveTo(x, y(v)); started = true; } else ctx.lineTo(x, y(v));
      });
      ctx.stroke();
      ctx.setLineDash([]);
    };
    line(band.up, css('--band'));
    line(band.lo, css('--band'));
    line(band.mid, css('--band'), [3, 3]);

    // 캔들
    const up = css('--up');
    const down = css('--down');
    bars.forEach((b, i) => {
      const x = i * cw;
      const c = b.c >= b.o ? up : down;
      ctx.strokeStyle = c;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(Math.round(x + cw / 2) + 0.5, y(b.h));
      ctx.lineTo(Math.round(x + cw / 2) + 0.5, y(b.l));
      ctx.stroke();
      const top = y(Math.max(b.o, b.c));
      const bh = Math.max(1, y(Math.min(b.o, b.c)) - top);
      ctx.fillRect(Math.round(x + cw * 0.15), top, Math.max(1, Math.round(cw * 0.7)), bh);
    });

    // 포지션 선
    const hline = (v, color, label) => {
      if (!v || v < lo || v > hi) return;
      const yy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = color;
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.fillRect(w - padR, yy - 8, padR, 16);
      ctx.fillStyle = '#111';
      ctx.fillText(label, w - padR + 3, yy + 3);
    };
    if (p) {
      hline(p.avg, css('--accent'), '평단');
      hline(p.tp, css('--up'), '익절');
      hline(p.sl, css('--down'), '손절');
      hline(p.liq, '#ff4d9d', '청산');
    }
    // 현재가
    const last = bars[bars.length - 1].c;
    const yy = Math.round(y(last)) + 0.5;
    ctx.fillStyle = css('--text');
    ctx.fillRect(w - padR, yy - 8, padR, 16);
    ctx.fillStyle = css('--bg');
    ctx.fillText(fmt(last), w - padR + 3, yy + 3);
  }

  const ro = new ResizeObserver(() => draw());
  ro.observe(canvas);

  // 손가락으로 확대/축소(좌우 밀기)
  let sx = null;
  let ss = 0;
  canvas.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; ss = data.show; }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (sx === null) return;
    const dx = e.touches[0].clientX - sx;
    data.show = Math.max(30, Math.min(280, Math.round(ss - dx / 3)));
    draw();
  }, { passive: true });
  canvas.addEventListener('touchend', () => { sx = null; });

  return {
    set(bars, pos) { data.bars = bars || []; data.pos = pos || null; draw(); },
    draw,
  };
}
