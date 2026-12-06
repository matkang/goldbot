// 지표 — 입력은 숫자 배열(오래된 → 최신), 출력도 같은 길이 배열(앞쪽은 NaN)

export function sma(x, n) {
  const out = new Array(x.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < x.length; i += 1) {
    s += x[i];
    if (i >= n) s -= x[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

export function ema(x, n) {
  const out = new Array(x.length).fill(NaN);
  const k = 2 / (n + 1);
  let prev = NaN;
  for (let i = 0; i < x.length; i += 1) {
    if (i === n - 1) {
      let s = 0;
      for (let j = 0; j < n; j += 1) s += x[j];
      prev = s / n;
      out[i] = prev;
    } else if (i >= n) {
      prev = x[i] * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

// 와일더 RSI
export function rsi(x, n = 14) {
  const out = new Array(x.length).fill(NaN);
  if (x.length <= n) return out;
  let g = 0;
  let l = 0;
  for (let i = 1; i <= n; i += 1) {
    const d = x[i] - x[i - 1];
    if (d > 0) g += d; else l -= d;
  }
  g /= n;
  l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < x.length; i += 1) {
    const d = x[i] - x[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

export function bb(x, n = 20, k = 2) {
  const mid = sma(x, n);
  const up = new Array(x.length).fill(NaN);
  const lo = new Array(x.length).fill(NaN);
  for (let i = n - 1; i < x.length; i += 1) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j += 1) s += (x[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / n);
    up[i] = mid[i] + k * sd;
    lo[i] = mid[i] - k * sd;
  }
  return { mid, up, lo };
}

export function atr(bars, n = 14) {
  const tr = bars.map((b, i) => (i === 0 ? b.h - b.l
    : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c))));
  const out = new Array(bars.length).fill(NaN);
  if (bars.length < n) return out;
  let a = 0;
  for (let i = 0; i < n; i += 1) a += tr[i];
  a /= n;
  out[n - 1] = a;
  for (let i = n; i < bars.length; i += 1) {
    a = (a * (n - 1) + tr[i]) / n;
    out[i] = a;
  }
  return out;
}
