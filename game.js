// ================================================================
//  RUBAMAZZO — PewPlay
//  @bg #2b1a10
//  @accent #e2b13c
//  @files art.js itcards.js
//  Il gioco di carte italiano dei bambini (e non solo): prendi le carte
//  uguali in tavola e ruba il mazzo dell'avversario. Vince chi ha più carte.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, easeInOut } = PP;
  const A = PP.art, I = window.ItCards;

  const GAME_ID = 'rubamazzo';
  const LEVELS = [{ label: 'Easy', desc: 'The computer often misses a steal' }, { label: 'Normal', desc: 'The computer never misses a steal' }];

  let level = 1;
  let deck, hands, table, piles, turn, wait, flying, over, lastMsg, steals;
  let geo = {};

  function start() {
    deck = PP.shuffle(I.deck());
    hands = [[], []]; piles = [[], []]; table = deck.splice(0, 4);
    turn = 0; wait = 0.5; flying = []; over = false; lastMsg = ''; steals = [0, 0];
    dealHands();
    store.set('played', store.get('played', 0) + 1);
  }
  function dealHands() {
    for (let k = 0; k < 3; k++) for (const p of [0, 1]) if (deck.length) hands[p].push(deck.pop());
    sfx.noise(0.12, 0.05, 2400);
  }
  const topOf = p => piles[p][piles[p].length - 1];

  // cosa succede giocando c: 'steal' | 'take' (+ indice in tavola) | 'drop'
  function outcome(p, c) {
    const other = topOf(1 - p);
    if (other && other.v === c.v) return { kind: 'steal' };
    const i = table.findIndex(t => t.v === c.v);
    if (i >= 0) return { kind: 'take', i };
    return { kind: 'drop' };
  }

  function play(p, idx) {
    const c = hands[p][idx];
    const from = handPos(p, idx, hands[p].length);
    hands[p].splice(idx, 1);
    const o = outcome(p, c);
    const who = p === 0 ? 'You' : 'The computer';
    if (o.kind === 'steal') {
      const stolen = piles[1 - p];
      piles[1 - p] = [];
      piles[p].push(...stolen, c);
      steals[p]++;
      flying.push({ card: c, x: from.x, y: from.y, tx: pilePos(p).x, ty: pilePos(p).y, t: 0 });
      for (let k = 0; k < Math.min(6, stolen.length); k++) flying.push({ card: stolen[stolen.length - 1 - k], x: pilePos(1 - p).x, y: pilePos(1 - p).y, tx: pilePos(p).x, ty: pilePos(p).y, t: -0.06 * k, fake: true });
      lastMsg = `${who} stole ${stolen.length} card${stolen.length === 1 ? '' : 's'}!`;
      PP.shake = 6;
      sfx.tone(p === 0 ? 880 : 200, 0.18, p === 0 ? 'triangle' : 'sawtooth', 0.09, p === 0 ? 1200 : 120);
      PP.floatText(`Stolen +${stolen.length}`, pilePos(p).x + geo.cw / 2, pilePos(p).y - 8, p === 0 ? '#ffe08a' : '#ff9a9a', 20);
    } else if (o.kind === 'take') {
      const t = table.splice(o.i, 1)[0];
      const tp = tablePos(o.i, table.length + 1);
      piles[p].push(t, c);
      flying.push({ card: c, x: from.x, y: from.y, tx: pilePos(p).x, ty: pilePos(p).y, t: 0 });
      flying.push({ card: t, x: tp.x, y: tp.y, tx: pilePos(p).x, ty: pilePos(p).y, t: -0.1, fake: true });
      lastMsg = `${who} took a ${c.v}`;
      sfx.tone(620, 0.06, 'triangle', 0.09); setTimeout(() => sfx.tone(780, 0.06, 'triangle', 0.07), 70);
    } else {
      table.push(c);
      const tp = tablePos(table.length - 1, table.length);
      flying.push({ card: c, x: from.x, y: from.y, tx: tp.x, ty: tp.y, t: 0, toTable: true });
      lastMsg = p === 0 ? 'No match: card on the table' : 'The computer put down a card';
      sfx.tone(360, 0.05, 'triangle', 0.06);
    }
    turn = 1 - p;
    wait = turn === 1 ? 0.85 : 0.3;
    if (!hands[0].length && !hands[1].length) {
      if (deck.length) dealHands();
      else finish();
    }
  }

  function aiMove() {
    const h = hands[1];
    const miss = level === 0 && Math.random() < 0.4;
    let best = -1, bestScore = -Infinity;
    h.forEach((c, i) => {
      const o = outcome(1, c);
      let s = o.kind === 'steal' ? (miss ? -1 : 100 + piles[0].length) : o.kind === 'take' ? 50 : 0;
      // non lasciare in cima al mazzo un valore che l'avversario potrebbe avere in mano più spesso
      if (o.kind !== 'drop') s -= table.filter(t => t.v === c.v).length * 3;
      else s -= c.v >= 8 ? 1 : 0;
      s += Math.random();
      if (s > bestScore) { bestScore = s; best = i; }
    });
    play(1, best);
  }

  function finish() {
    over = true;
    const a = piles[0].length, b = piles[1].length;
    const st = store.get('stats', { wins: 0, games: 0, best: 0 });
    st.games++; if (a > b) st.wins++;
    const rec = a > st.best; st.best = Math.max(st.best, a);
    store.set('stats', st);
    if (a > b) { sfx.win(); PP.burst(PP.W / 2, PP.H * 0.6, ['#e2b13c', '#fff', '#7cf0a4'], 60, 420, 5, 1.4, 300); } else sfx.lose();
    PP.game.overDelay = 1300;
    PP.result({ title: a > b ? 'You win!' : a === b ? 'It\'s a draw' : 'The computer wins', score: a, label: 'cards in your pile', record: rec && a > b,
      stats: [{ label: 'Computer', value: b }, { label: 'Your steals', value: steals[0] }, { label: 'Wins', value: st.wins }] });
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H;
    const cw = clamp(Math.min(W / 6.4, H / 6.6), 40, 112), ch = cw * 1.65;
    const top = 56;
    const oy = top - ch * 0.35, py = H - ch - Math.max(14, H * 0.025);
    geo = { W, H, cw, ch, oy, py, ty: (oy + ch + py) / 2 - ch / 2, deck: { x: Math.max(14, W * 0.04), y: (oy + ch + py) / 2 - ch / 2 } };
  }
  function handPos(p, i, n) {
    const { W, cw } = geo, step = cw * 1.12;
    return { x: W / 2 - ((n - 1) * step + cw) / 2 + i * step, y: p === 0 ? geo.py : geo.oy };
  }
  function pilePos(p) {
    const { W, cw, ch } = geo;
    const x = W - cw - Math.max(14, W * 0.04);
    return { x, y: p === 0 ? geo.py - (W < 600 ? ch * 0.75 : 0) : Math.max(62, geo.oy + (W < 600 ? ch * 0.75 : 0)) };
  }
  function tablePos(i, n) {
    const { W, cw, ch } = geo;
    const left = geo.deck.x + cw * 1.25, right = W - cw * 1.4 - Math.max(14, W * 0.04);
    const per = Math.max(1, Math.floor((right - left) / (cw * 1.08)));
    const rows = Math.ceil(n / per), row = Math.floor(i / per), inRow = Math.min(per, n - row * per);
    const step = cw * 1.08;
    const x0 = (left + right) / 2 - ((inRow - 1) * step + cw) / 2;
    const avail = geo.py - 40 - (geo.oy + ch) - ch;
    const rs = rows > 1 ? clamp(avail / (rows - 1), ch * 0.45, ch * 1.06) : 0;
    return { x: x0 + (i % per) * step, y: geo.ty + (row - (rows - 1) / 2) * rs };
  }

  // ── DISEGNO ─────────────────────────────────────
  function draw(ctx, W, H) {
    layout();
    A.fillTex(ctx, 'wood', { color: '#8a5a33', rings: 9 }, 0, 0, W, H);
    // tovaglia a quadri, come in cucina
    const m = Math.min(W, H) * 0.03;
    ctx.save(); ctx.beginPath(); ctx.roundRect(m, m, W - 2 * m, H - 2 * m, 18); ctx.clip();
    ctx.fillStyle = '#f3ead6'; ctx.fillRect(0, 0, W, H);
    const sq = Math.max(26, Math.min(W, H) / 12);
    ctx.fillStyle = 'rgba(178,40,48,.55)';
    for (let x = 0; x < W; x += sq * 2) ctx.fillRect(x, 0, sq, H);
    for (let y = 0; y < H; y += sq * 2) ctx.fillRect(0, y, W, sq);
    ctx.fillStyle = A.pat(ctx, 'paper', { color: '#f6efdf', scale: 0.7 }); ctx.globalAlpha = 0.35; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    A.vignette(ctx, W, H, 0.45);
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(m, m, W - 2 * m, H - 2 * m, 18); ctx.stroke();
    if (!deck) return;
    const { cw, ch } = geo;
    const flyingSet = new Set(flying.map(f => f.card));
    // mazzo
    if (deck.length) {
      for (let k = Math.min(4, Math.ceil(deck.length / 8)) - 1; k >= 0; k--) I.back(ctx, geo.deck.x - k * 1.5, geo.deck.y - k * 1.5, cw, ch);
      tag(ctx, geo.deck.x + cw / 2, geo.deck.y + ch + 14, `${deck.length}`);
    }
    // tavola
    table.forEach((c, i) => { if (flyingSet.has(c)) return; const q = tablePos(i, table.length); I.face(ctx, q.x, q.y, cw, ch, c); });
    // mazzetti
    for (const p of [0, 1]) {
      const q = pilePos(p), pile = piles[p];
      const shownPile = pile.filter(c => !flyingSet.has(c));
      if (shownPile.length) {
        for (let k = Math.min(5, Math.ceil(shownPile.length / 4)) - 1; k > 0; k--) I.back(ctx, q.x + k * 1.4, q.y + k * 1.4, cw, ch);
        I.face(ctx, q.x, q.y, cw, ch, shownPile[shownPile.length - 1], p === 1 && turn === 0 && hands[0].some(c => c.v === topOf(1).v) ? 'take' : null);
      } else { ctx.strokeStyle = 'rgba(80,40,20,.35)'; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(q.x, q.y, cw, ch, 8); ctx.stroke(); ctx.setLineDash([]); }
      tag(ctx, q.x + cw / 2, p === 0 ? q.y - 14 : q.y + ch + 14, `${p === 0 ? 'Your pile' : 'CPU'} · ${pile.length}`);
    }
    // mani
    hands[1].forEach((c, i) => { if (flyingSet.has(c)) return; const q = handPos(1, i, hands[1].length); I.back(ctx, q.x, q.y, cw, ch); });
    const myTurn = turn === 0 && !over && !flying.length;
    hands[0].forEach((c, i) => {
      if (flyingSet.has(c)) return;
      const q = handPos(0, i, hands[0].length), o = outcome(0, c);
      const lift = myTurn && hover === i ? 10 : 0;
      I.face(ctx, q.x, q.y - lift, cw, ch, c, myTurn && o.kind === 'steal' ? 'take' : myTurn && o.kind === 'take' ? 'sel' : null);
    });
    for (const f of flying) {
      if (f.t < 0) continue;
      const t = easeInOut(clamp(f.t, 0, 1));
      I.face(ctx, lerp(f.x, f.tx, t), lerp(f.y, f.ty, t) - Math.sin(t * Math.PI) * 24, cw, ch, f.card);
    }
    // messaggi
    if (lastMsg) { ctx.font = `800 14px ${PP.FONT}`; const w = ctx.measureText(lastMsg).width + 26, y = geo.py - 26; ctx.fillStyle = 'rgba(40,20,10,.72)'; ctx.beginPath(); ctx.roundRect(W / 2 - w / 2, y - 14, w, 28, 14); ctx.fill(); PP.text(lastMsg, W / 2, y + 0.5, 14, '#fff', 'center', 800); }
    PP.drawFx();
    A.grain(ctx, W, H, 0.04);
  }
  function tag(ctx, x, y, t) {
    ctx.font = `800 12px ${PP.FONT}`;
    const w = ctx.measureText(t).width + 18;
    ctx.fillStyle = 'rgba(40,20,10,.65)'; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 11, w, 22, 11); ctx.fill();
    PP.text(t, x, y + 0.5, 12, '#fff', 'center', 800);
  }

  // ── INPUT ───────────────────────────────────────
  let hover = -1;
  const at = p => hands[0].findIndex((c, i) => { const q = handPos(0, i, hands[0].length); return p.x >= q.x && p.x <= q.x + geo.cw && p.y >= q.y - 12 && p.y <= q.y + geo.ch; });
  function pointerDown(p) {
    if (!deck || over || turn !== 0 || flying.length) return;
    const i = at(p);
    if (i >= 0) play(0, i);
  }
  function pointerMove(p) { if (deck) hover = at(p); }
  function keyDown(code) {
    if (/^Digit[1-3]$/.test(code) && turn === 0 && !flying.length && !over) { const i = +code.slice(5) - 1; if (i < hands[0].length) play(0, i); }
  }
  function update(dt) {
    if (!deck) return;
    for (const f of flying) f.t += dt * 3.8;
    flying = flying.filter(f => f.t < 1);
    if (over || flying.length) return;
    wait -= dt;
    if (turn === 1 && wait <= 0 && hands[1].length) aiMove();
  }

  function demo(n) {
    start();
    const steps = [0, 7, 14, 3][n];
    for (let k = 0; k < steps; k++) { if (turn === 0) { const h = hands[0]; let i = h.findIndex(c => outcome(0, c).kind !== 'drop'); play(0, i < 0 ? 0 : i); } else aiMove(); }
    if (turn === 1) aiMove();
    flying = []; PP.clearFx(); wait = 99;
  }

  function icon(c, S) {
    c.fillStyle = '#f3ead6'; c.fillRect(0, 0, S, S);
    c.fillStyle = 'rgba(178,40,48,.55)'; const sq = S / 8;
    for (let x = 0; x < S; x += sq * 2) c.fillRect(x, 0, sq, S);
    for (let y = 0; y < S; y += sq * 2) c.fillRect(0, y, S, sq);
    A.vignette(c, S, S, 0.5);
    const w = S * 0.3, h = w * 1.65;
    for (let k = 4; k > 0; k--) I.back(c, S * 0.5 + k * 3, S * 0.18 + k * 3, w, h);
    I.face(c, S * 0.5, S * 0.18, w, h, { v: 9, s: 1 });
    c.save(); c.translate(S * 0.34, S * 0.58); c.rotate(-0.25); I.face(c, -w / 2, -h / 2, w, h, { v: 9, s: 0 }, 'take'); c.restore();
  }

  PP.run({
    id: GAME_ID,
    title: 'Rubamazzo',
    intro: 'Play a card equal to one on the table to take it, or equal to the top of the other pile to steal the whole pile.\nWhoever ends with the most cards wins.',
    stats: () => { const st = store.get('stats', { wins: 0, games: 0, best: 0 }); return [{ label: 'Wins', value: st.wins, hi: true }, { label: 'Games', value: st.games }, { label: 'Best pile', value: st.best }]; },
    choices: () => [{ label: 'Opponent', style: 'cards', value: level, options: LEVELS, onChange: i => { level = i; store.set('level', i); } }],
    pauseText: () => `Your pile ${piles[0].length} · Computer ${piles[1].length}`,
    init() { level = store.get('level', 1); },
    start, update, draw, pointerDown, pointerMove, keyDown, demo, icon,
  });
})();
