// 캔들 차트(캔버스) — 이동평균·볼린저·거래량·RSI 켜고 끄기, 포지션 선, 시간축
import { bb, sma, ema, rsi } from './ind.js';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const FONT = '10px -apple-system, system-ui, sans-serif';

// 금(수천 달러) 소수 2자리 · 은·원유(수십 달러) 3자리
function fmt(p) {
  if (!Number.isFinite(p)) return '';
  if (p >= 1000) return p.toFixed(2);
  if (p >= 10) return p.toFixed(3);
  return p.toFixed(5);
}
export { fmt as fmtPrice };

export const LINES = {
  ma20: { name: 'MA20', color: '#f0b44c', fn: (c) => sma(c, 20) },
  ma50: { name: 'MA50', color: '#4cc3f0', fn: (c) => sma(c, 50) },
  ma200: { name: 'MA200', color: '#e86ad0', fn: (c) => sma(c, 200) },
  ema20: { name: 'EMA20', color: '#9be36a', fn: (c) => ema(c, 20) },
};

export function createChart(canvas) {
  const ctx = canvas.getContext('2d');
  const data = { bars: [], pos: null, plan: null, show: 90, on: { ma20: true, bb: true, vol: true }, tf: '5' };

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
    ctx.font = FONT;
    const all = data.bars;
    if (!all.length) { ctx.fillStyle = css('--dim'); ctx.fillText('차트 불러오는 중…', 12, 24); return; }
    const on = data.on;
    const closes = all.map((b) => b.c);
    const n = Math.min(data.show, all.length);
    const off = all.length - n;
    const bars = all.slice(off);
    const padR = 60;
    const axisH = 16;
    const rsiH = on.rsi ? Math.round(h * 0.2) : 0;
    const mainH = h - axisH - rsiH;
    const volH = on.vol ? Math.round(mainH * 0.18) : 0;
    const cw = (w - padR) / n;
    const band = on.bb ? bb(closes, 20, 2) : null;
    const lines = Object.keys(LINES).filter((k) => on[k]).map((k) => ({ ...LINES[k], v: LINES[k].fn(closes) }));
    let hi = -Infinity;
    let lo = Infinity;
    bars.forEach((b, i) => {
      hi = Math.max(hi, b.h); lo = Math.min(lo, b.l);
      if (band && Number.isFinite(band.up[off + i])) { hi = Math.max(hi, band.up[off + i]); lo = Math.min(lo, band.lo[off + i]); }
    });
    const p = data.pos;
    const pl = !p && data.plan ? data.plan : null;
    if (p) for (const v of [p.avg, p.tp, p.sl]) if (v) { hi = Math.max(hi, v); lo = Math.min(lo, v); }
    if (pl) for (const v of [pl.entry, pl.tp, pl.sl]) if (v) { hi = Math.max(hi, v); lo = Math.min(lo, v); }
    const pad = (hi - lo) * 0.06 || 1;
    hi += pad; lo -= pad;
    const top = 6;
    const bottom = mainH - volH - 4;
    const y = (v) => top + ((hi - v) / (hi - lo)) * (bottom - top);
    const xc = (i) => i * cw + cw / 2;

    ctx.strokeStyle = css('--grid');
    ctx.lineWidth = 1;
    ctx.fillStyle = css('--dim');
    for (let i = 0; i <= 4; i += 1) {
      const v = lo + ((hi - lo) * i) / 4;
      const yy = Math.round(y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
      ctx.fillText(fmt(v), w - padR + 4, yy + 3);
    }
    ctx.strokeStyle = css('--line');
    ctx.beginPath(); ctx.moveTo(w - padR + 0.5, 0); ctx.lineTo(w - padR + 0.5, h - axisH); ctx.stroke();

    if (on.vol) {
      const vmax = Math.max(...bars.map((b) => b.v || 0)) || 1;
      bars.forEach((b, i) => {
        const vh = ((b.v || 0) / vmax) * volH;
        ctx.fillStyle = b.c >= b.o ? 'rgba(47,212,122,.35)' : 'rgba(255,92,108,.35)';
        ctx.fillRect(Math.round(i * cw + cw * 0.15), mainH - vh, Math.max(1, Math.round(cw * 0.7)), vh);
      });
    }

    const line = (arr, color, dash = []) => {
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      let started = false;
      bars.forEach((_, i) => {
        const v = arr[off + i];
        if (!Number.isFinite(v)) return;
        if (!started) { ctx.moveTo(xc(i), y(v)); started = true; } else ctx.lineTo(xc(i), y(v));
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    };
    if (band) { line(band.up, css('--band')); line(band.lo, css('--band')); line(band.mid, css('--band'), [3, 3]); }
    lines.forEach((l) => line(l.v, l.color));

    const up = css('--up');
    const down = css('--down');
    bars.forEach((b, i) => {
      const c = b.c >= b.o ? up : down;
      ctx.strokeStyle = c;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(Math.round(xc(i)) + 0.5, y(b.h));
      ctx.lineTo(Math.round(xc(i)) + 0.5, y(b.l));
      ctx.stroke();
      const t = y(Math.max(b.o, b.c));
      const bh = Math.max(1, y(Math.min(b.o, b.c)) - t);
      ctx.fillRect(Math.round(i * cw + cw * 0.15), t, Math.max(1, Math.round(cw * 0.7)), bh);
    });

    const drawn = [];
    const hline = (v, color, label, faint = false) => {
      if (!v || v < lo || v > hi) return;
      drawn.push(`${label}:${color}:${fmt(v)}`);
      const yy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = color;
      ctx.globalAlpha = faint ? 0.55 : 1;
      ctx.lineWidth = faint ? 1 : 1.5;
      ctx.setLineDash(faint ? [3, 5] : [6, 4]);
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.globalAlpha = 1;
      tags.push({ y: yy, color, text: label, faint });
    };
    const tags = [];
    if (p) {
      hline(p.liq, '#ff4d9d', '청산');
      hline(p.sl, '#ff4d5e', '손절');
      hline(p.tp, '#2fe07a', '목표');
      hline(p.avg, '#ffffff', '평단');
    } else if (pl) {
      hline(pl.sl, '#ff4d5e', '손절', true);
      hline(pl.tp, '#2fe07a', '목표', true);
      hline(pl.entry, '#ffffff', '진입', true);
    }
    canvas.dataset.lines = drawn.join('|');
    const lastB = bars[bars.length - 1];
    const ly = Math.round(y(lastB.c)) + 0.5;
    const lc = lastB.c >= lastB.o ? up : down;
    ctx.strokeStyle = lc;
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(w - padR, ly); ctx.stroke();
    ctx.setLineDash([]);
    // 오른쪽 가격표: 현재가 + 선 이름표 — 겹치면 위아래로 밀어서 다 보이게
    tags.push({ y: ly, color: lc, text: fmt(lastB.c), now: true });
    tags.sort((a, b) => a.y - b.y);
    const minY = 8;
    const maxY = mainH - volH - 8;
    for (let i = 0; i < tags.length; i += 1) { tags[i].ty = Math.max(minY, tags[i].y); if (i && tags[i].ty < tags[i - 1].ty + 16) tags[i].ty = tags[i - 1].ty + 16; }
    for (let i = tags.length - 1; i >= 0; i -= 1) { if (tags[i].ty > maxY) tags[i].ty = maxY; if (i < tags.length - 1 && tags[i].ty > tags[i + 1].ty - 16) tags[i].ty = tags[i + 1].ty - 16; }
    tags.forEach((g) => {
      ctx.globalAlpha = g.faint ? 0.75 : 1;
      if (Math.abs(g.ty - g.y) > 1) { ctx.strokeStyle = g.color; ctx.beginPath(); ctx.moveTo(w - padR - 6, g.y); ctx.lineTo(w - padR, g.ty); ctx.stroke(); }
      ctx.fillStyle = g.color;
      ctx.fillRect(w - padR, g.ty - 8, padR, 16);
      ctx.fillStyle = g.now ? '#fff' : '#111';
      ctx.fillText(g.text, w - padR + 3, g.ty + 3);
      ctx.globalAlpha = 1;
    });

    if (on.rsi) {
      const r = rsi(closes, 14);
      const t0 = mainH + 2;
      const ry = (v) => t0 + ((100 - v) / 100) * (rsiH - 4);
      ctx.strokeStyle = css('--grid');
      ctx.setLineDash([2, 3]);
      [30, 70].forEach((v) => { ctx.beginPath(); ctx.moveTo(0, ry(v)); ctx.lineTo(w - padR, ry(v)); ctx.stroke(); });
      ctx.setLineDash([]);
      ctx.fillStyle = css('--dim');
      ctx.fillText('RSI', w - padR + 4, t0 + 10);
      const lr = r[r.length - 1];
      if (Number.isFinite(lr)) ctx.fillText(lr.toFixed(0), w - padR + 4, t0 + 22);
      ctx.strokeStyle = '#c9a0ff';
      ctx.beginPath();
      let st = false;
      bars.forEach((_, i) => { const v = r[off + i]; if (!Number.isFinite(v)) return; if (!st) { ctx.moveTo(xc(i), ry(v)); st = true; } else ctx.lineTo(xc(i), ry(v)); });
      ctx.stroke();
    }

    ctx.fillStyle = css('--dim');
    const step = Math.max(1, Math.round(n / 4));
    for (let i = step; i < n; i += step) {
      const d = new Date(bars[i].t);
      const label = data.tf === '60' ? `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}시` : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      ctx.fillText(label, Math.max(0, xc(i) - 14), h - 4);
    }
  }

  const ro = new ResizeObserver(() => draw());
  ro.observe(canvas);
  if (document.fonts) document.fonts.ready.then(draw);

  let sx = null;
  let ss = 0;
  canvas.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; ss = data.show; }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (sx === null) return;
    data.show = Math.max(30, Math.min(280, Math.round(ss - (e.touches[0].clientX - sx) / 3)));
    draw();
  }, { passive: true });
  canvas.addEventListener('touchend', () => { sx = null; });

  return {
    set(bars, pos, opts = {}) {
      data.bars = bars || [];
      data.pos = pos || null;
      if (opts.on) data.on = opts.on;
      if (opts.tf) data.tf = opts.tf;
      data.plan = opts.plan || null;
      draw();
    },
    draw,
  };
}
