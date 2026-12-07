// 수동 주문 — 트레이딩 탭 버튼들
import { S, log, posOf, unit, tagTrade } from './state.js';
import { roundStep, floorStep } from './bybit.js';
import { entryPlan, tpPrice, fixedSlPrice, short } from './strategy.js';

function need() {
  if (!S.client) throw new Error('먼저 바이비트 키를 연결하세요');
}
const lastPx = (sym) => (S.tickers[sym] && S.tickers[sym].last) || (S.bars[sym] && S.bars[sym].length && S.bars[sym][S.bars[sym].length - 1].c);

export async function preview({ sym, pct, lev }) {
  const inst = await S.market.instrument(sym);
  const px = lastPx(sym);
  const available = S.wallet ? S.wallet.available : 0;
  return { inst, px, ...entryPlan({ available, price: px, lev: Math.min(lev, inst.maxLev), pct, inst }) };
}

export async function openManual({ sym, side, pct, lev, tpPct, slPct, tpPrice: tpAt, slPrice: slAt, src = 'manual' }) {
  need();
  const inst = await S.market.instrument(sym);
  lev = Math.min(lev, inst.maxLev);
  const px = lastPx(sym);
  const w = await S.client.wallet();
  const plan = entryPlan({ available: w.available, price: px, lev, pct, inst });
  if (plan.tooSmall) throw new Error(`잔고가 적어요 — 최소 ${plan.minQty} 개(약 ${(plan.minQty * px / lev).toFixed(2)} ${unit()} 증거금) 필요`);
  if (posOf(sym) && posOf(sym).side !== side) throw new Error('반대 방향 포지션이 있어요 — 먼저 닫아주세요');
  await S.client.setLeverage(sym, lev);
  const tp = tpAt ? roundStep(tpAt, inst.tick) : (tpPct ? roundStep(tpPrice(px, side, lev, tpPct), inst.tick) : undefined);
  const sl = slAt ? roundStep(slAt, inst.tick) : (slPct ? roundStep(fixedSlPrice(px, side, lev, slPct), inst.tick) : undefined);
  const dir = side === 'long' ? 1 : -1;
  if (tp && (Number(tp) - px) * dir <= 0) throw new Error('지금 가격이 이미 목표가를 넘었어요 — 회의를 다시 열어주세요');
  if (sl && (px - Number(sl)) * dir <= 0) throw new Error('지금 가격이 이미 손절가를 넘었어요 — 회의를 다시 열어주세요');
  await S.client.marketOrder({ symbol: sym, side: side === 'long' ? 'Buy' : 'Sell', qty: roundStep(plan.qty, inst.step), tp, sl });
  await tagTrade(sym, src, { side, hand: 1 }); // hand = 사람이 직접 연 진입(오토 '이어받기'가 찾음)
  log('open', sym, `[${slAt ? '판정' : '수동'}] ${short(sym)} ${side === 'long' ? '롱' : '숏'} · ${lev}배 · 증거금 ${plan.used.toFixed(2)} ${unit()}${tp ? ` · 익절 ${tp}` : ''}${sl ? ` · 손절 ${sl}` : ''}`);
}

export async function addManual({ sym, pct, keepTpPct }) {
  need();
  const p = posOf(sym);
  if (!p) throw new Error('추가할 포지션이 없어요');
  const inst = await S.market.instrument(sym);
  const w = await S.client.wallet();
  const plan = entryPlan({ available: w.available * 0.95, price: lastPx(sym), lev: p.lev, pct, inst });
  if (plan.tooSmall) throw new Error('추가할 잔고가 부족해요');
  await S.client.marketOrder({ symbol: sym, side: p.side === 'long' ? 'Buy' : 'Sell', qty: roundStep(plan.qty, inst.step) });
  log('add', sym, `[수동] ${short(sym)} 추가 진입 · 증거금 ${plan.used.toFixed(2)} ${unit()}`);
  return keepTpPct;
}

export async function closeManual({ sym, pct }) {
  need();
  const p = posOf(sym);
  if (!p) throw new Error('닫을 포지션이 없어요');
  const inst = await S.market.instrument(sym);
  let qty = pct >= 100 ? p.size : Number(floorStep(p.size * pct / 100, inst.step));
  if (qty < inst.minQty) qty = Math.min(p.size, inst.minQty);
  await S.client.marketOrder({ symbol: sym, side: p.side === 'long' ? 'Sell' : 'Buy', qty: roundStep(qty, inst.step), reduceOnly: true });
  log('close', sym, `[수동] ${short(sym)} ${pct >= 100 ? '전부' : `${pct}%`} 닫음`);
}

export async function setTpPct({ sym, tpPct }) {
  need();
  const p = posOf(sym);
  if (!p) throw new Error('포지션이 없어요');
  const inst = await S.market.instrument(sym);
  const tp = tpPct ? roundStep(tpPrice(p.avg, p.side, p.lev, tpPct), inst.tick) : 0;
  // 바이비트는 롱 익절을 지금 가격보다 위(숏은 아래)로만 받아요 — 이미 그 수익률을 넘었으면 10001 오류라 미리 막음
  const px = Number(lastPx(sym)) || Number(p.mark) || 0; // 화면에 보이는 지금 가격
  if (tp && px > 0) {
    const long = p.side === 'long';
    if (long ? Number(tp) <= px : Number(tp) >= px) {
      const roeNow = ((long ? px - p.avg : p.avg - px) / p.avg) * p.lev * 100;
      throw new Error(`이미 수익률 ${tpPct}%를 넘었어요(지금 약 ${roeNow >= 0 ? '+' : ''}${roeNow.toFixed(1)}%). 익절은 지금 가격보다 ${long ? '위' : '아래'}로만 걸 수 있어요 — 더 큰 %를 고르거나 '닫기'로 수익을 챙기세요`);
    }
  }
  await S.client.setTpSl(sym, { tp });
  log('tp', sym, tp ? `${short(sym)} 익절 ${tp} (평단 대비 수익 ${tpPct}%)` : `${short(sym)} 익절 없앰`);
}

// 손절 다시 걸기(증거금 대비 손실 %) — 평단 기준. 이미 그 손실을 넘었으면 바이비트가 거절(10001)해서 미리 막음
export async function setSlPct({ sym, slPct }) {
  need();
  const p = posOf(sym);
  if (!p) throw new Error('포지션이 없어요');
  const inst = await S.market.instrument(sym);
  const sl = slPct ? roundStep(fixedSlPrice(p.avg, p.side, p.lev, slPct), inst.tick) : 0;
  const px = Number(lastPx(sym)) || Number(p.mark) || 0;
  if (sl && px > 0) {
    const long = p.side === 'long';
    if (long ? Number(sl) >= px : Number(sl) <= px) {
      const roeNow = ((long ? px - p.avg : p.avg - px) / p.avg) * p.lev * 100;
      throw new Error(`이미 손실률 -${slPct}%를 넘었어요(지금 약 ${roeNow.toFixed(1)}%). 손절은 지금 가격보다 ${long ? '아래' : '위'}로만 걸 수 있어요 — 바로 끊으려면 '닫기'를 쓰세요`);
    }
  }
  await S.client.setTpSl(sym, { sl });
  log('sl', sym, sl ? `${short(sym)} 손절 ${sl} (평단 대비 손실 ${slPct}%)` : `${short(sym)} 손절 없앰`);
}

export async function setSlPrice({ sym, price }) {
  need();
  const inst = await S.market.instrument(sym);
  const sl = price ? roundStep(price, inst.tick) : 0;
  // 손절도 마찬가지 — 롱은 지금 가격보다 아래, 숏은 위로만 걸 수 있어요(아니면 바이비트 10001)
  const p = posOf(sym);
  const px = p ? Number(lastPx(sym)) || Number(p.mark) || 0 : 0;
  if (sl && px > 0) {
    const long = p.side === 'long';
    if (long ? Number(sl) >= px : Number(sl) <= px) throw new Error(`손절은 지금 가격(${px})보다 ${long ? '아래' : '위'}로만 걸 수 있어요 — 바로 끊으려면 '닫기'를 쓰세요`);
  }
  await S.client.setTpSl(sym, { sl });
  log('sl', sym, sl ? `${short(sym)} 손절 ${sl}` : `${short(sym)} 손절 없앰`);
}
