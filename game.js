/* Rubamazzo by PewPlay — original PewPlay game, revised.
   40-card Italian deck (cards drawn from code in itcards.js), four cards
   face up on the table, three cards each, redealt until the deck runs
   out. Match a table card to take it; match the top of the other pile
   to steal the whole pile. Most cards in your pile at the end wins;
   cards left on the table count for nobody.
   Rules, card art, tablecloth and the Easy/Normal computer players are
   kept from the original; shell rebuilt on the common PewPlay UI with
   vs Computer (3 levels), 2 players on one device (pass-the-device,
   hands hidden) and Online (common lobby, host arbitrates).
   Rubamazzo is turn-based, so there is no pewplay-net.js / latency
   rule 4a: the host holds the deck and both hands, the guest sends
   only the card played, and the host broadcasts the table, the pile
   tops/counts and the guest's own hand after each card. The host's
   hand is never sent.
   Zero-bar HUD (Tank Duel standard, adapted): mode panel top-left,
   big pile scoreboard top-centre, red fullscreen + pause/sound
   top-right (also in the menu), mini ping bottom-left online only.
   Tap a card to play it: no touch buttons needed. */
(function () {
  'use strict';
  var IC = window.ItCards;
  var GAME_ID = 'rubamazzo';
  var RANK = { 1: 'Ace', 8: 'Jack', 9: 'Knight', 10: 'King' };
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function cardName(c) { return (RANK[c.v] || c.v) + ' of ' + IC.SUIT_NAMES[c.s]; }
  function sameCard(a, b) { return a && b && a.v === b.v && a.s === b.s; }
  function keyOf(c) { return c.v + '-' + c.s; }
  /* old save keys/formats kept: rubamazzo:level (default 1 Normal),
     :played, :stats {wins,games,best}, :muted (JSON) */
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 1800;
    var g = ac.createGain(); g.gain.value = vol || 0.05;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sDeal() { noise(0.12, 0.05, 2400); }
  function sDrop() { noise(0.07, 0.04, 2000); tone(360, 0.05, 'triangle', 0.06); }
  function sTake() { tone(620, 0.06, 'triangle', 0.09); setTimeout(function () { tone(780, 0.06, 'triangle', 0.07); }, 70); }
  function sSteal(mine) { tone(mine ? 880 : 200, 0.18, mine ? 'triangle' : 'sawtooth', 0.09, mine ? 1200 : 120); }
  function sWin() { [392, 523, 659, 784, 1046].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ---------- DOM ---------- */
  var startEl = document.getElementById('start');
  var stageEl = document.getElementById('stage');
  var hudModeEl = document.getElementById('hud-mode');
  var hudModeName = document.getElementById('hud-mode-name');
  var scoreEl = document.getElementById('scoreboard');
  var sbSideL = document.getElementById('sb-side-l'), sbSideR = document.getElementById('sb-side-r');
  var sbNameL = document.getElementById('sb-name-l'), sbNameR = document.getElementById('sb-name-r');
  var sbScoreL = document.getElementById('sb-score-l'), sbScoreR = document.getElementById('sb-score-r');
  var pingEl = document.getElementById('ping'), pingMs = document.getElementById('ping-ms');
  var btnPause = document.getElementById('btn-pause'), btnFs = document.getElementById('btn-fullscreen');
  var overlayEl = document.getElementById('overlay');
  var passEl = document.getElementById('pass');
  var resultEl = document.getElementById('result');
  var hintEl = document.getElementById('hint');
  var hudTurn = document.getElementById('hud-turn');
  var hudScore = document.getElementById('hud-score');
  var hudDeck = document.getElementById('hud-deck');
  var recordEl = document.getElementById('record');
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');

  /* ---------- state ---------- */
  var mode = 'cpu';            // cpu | duo | online
  var levelSaved = store('level');
  var level = clamp(levelSaved === null ? 1 : levelSaved, 0, 2);   // old saves: 0 Easy, 1 Normal
  var playing = false, paused = false, panelOpen = false, passOpen = false, counted = false;
  var sessionFirst = 0;        // who plays first; swaps every hand
  var viewer = 0;              // whose hand is at the bottom (duo: current player)
  var hoverIdx = -1;
  var room = null, mySlot = 0;
  var stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var netRtt = null;   // mini ping readout, online only
  var timers = [];
  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }

  var S = null;   // authoritative state (cpu / duo / online host)
  var G = null;   // guest snapshot view (online guest)
  var anims = [], bursts = [];

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0, t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function dealHands() {
    for (var k = 0; k < 3; k++) for (var p = 0; p < 2; p++) if (S.deck.length) S.hands[p].push(S.deck.pop());
    sDeal();
  }
  function resetMatch(first) {
    var deck = shuffle(IC.deck());
    S = {
      deck: deck, hands: [[], []], table: deck.splice(0, 4), piles: [[], []],
      turn: first, first: first, over: false, winner: -1, steals: [0, 0],
      last: null, moves: 0
    };
    dealHands();
    anims = []; bursts = []; hoverIdx = -1;
  }
  function names() {
    if (mode === 'cpu') return ['You', 'CPU'];
    if (mode === 'duo') return ['Player 1', 'Player 2'];
    return mySlot === 0 ? ['You', 'Rival'] : ['Rival', 'You'];
  }
  function marks() { return ['●', '■']; }   // round vs square, besides colour
  function topOf(p) { return S.piles[p][S.piles[p].length - 1] || null; }
  /* what happens playing c: 'steal' | 'take' (+ table index) | 'drop' */
  function outcome(p, c) {
    var other = topOf(1 - p);
    if (other && other.v === c.v) return { kind: 'steal' };
    var i = S.table.findIndex(function (t) { return t.v === c.v; });
    if (i >= 0) return { kind: 'take', i: i };
    return { kind: 'drop' };
  }
  function viewOutcome(v, c) {
    var other = v.pileTop[1 - v.viewer];
    if (other && other.v === c.v) return { kind: 'steal' };
    var i = v.table.findIndex(function (t) { return t.v === c.v; });
    if (i >= 0) return { kind: 'take', i: i };
    return { kind: 'drop' };
  }

  /* view model for drawing/HUD, whatever the mode */
  function view() {
    if (mode === 'online' && mySlot === 1) {
      if (!G) return null;
      return {
        viewer: 1, myHand: G.guestHand, oppCount: G.handN[0], table: G.table,
        deckN: G.deckN, pileN: G.pileN, pileTop: G.pileTop, turn: G.turn,
        over: G.over, winner: G.winner, steals: G.steals, last: G.last
      };
    }
    if (!S) return null;
    return {
      viewer: viewer, myHand: S.hands[viewer], oppCount: S.hands[1 - viewer].length,
      table: S.table, deckN: S.deck.length,
      pileN: [S.piles[0].length, S.piles[1].length], pileTop: [topOf(0), topOf(1)],
      turn: S.turn, over: S.over, winner: S.winner, steals: S.steals, last: S.last
    };
  }
  function myTurn() {
    var v = view();
    if (!playing || !v || v.over || panelOpen || passOpen || localLock) return false;
    if (mode === 'duo') return v.turn === viewer;
    if (mode === 'cpu') return v.turn === 0;
    return v.turn === mySlot;
  }
  function describe(last) {
    var n = names(), who = n[last.p];
    var you = who === 'You';
    if (last.kind === 'steal') return who + (you ? ' stole ' : ' stole ') + last.n +
      ' card' + (last.n === 1 ? '' : 's') + ' with the ' + cardName(last.card) + '!';
    if (last.kind === 'take') return who + (you ? ' took ' : ' took ') + 'the ' +
      (RANK[last.card.v] || last.card.v) + ' from the table.';
    return who + (you ? ' put ' : ' put ') + 'the ' + cardName(last.card) + ' on the table.';
  }

  /* ---------- computer player ----------
     Easy and Normal are the original PewPlay logic (Easy misses a steal
     40% of the time; Normal always steals, then takes, preferring tops
     whose value is scarce on the table). Hard counts the cards: it
     weighs the swing of a steal/take against the chance the rival is
     holding the same value and steals the whole pile straight back
     (copies of the value still unseen = in the deck or the rival's
     hand), and drops a duplicate as bait when it holds the pair.
     Calibrated bot-vs-bot on this exact logic, first player alternating:
     Normal beats Easy ~56%, Hard beats Normal ~62%. */
  function aiPick() {
    var h = S.hands[1];
    if (level < 2) {
      var miss = level === 0 && Math.random() < 0.4;
      var best = h[0], bestScore = -Infinity;
      h.forEach(function (c) {
        var o = outcome(1, c);
        var s = o.kind === 'steal' ? (miss ? -1 : 100 + S.piles[0].length) : o.kind === 'take' ? 50 : 0;
        if (o.kind !== 'drop') s -= S.table.filter(function (t) { return t.v === c.v; }).length * 3;
        else s -= c.v >= 8 ? 1 : 0;
        s += Math.random();
        if (s > bestScore) { bestScore = s; best = c; }
      });
      return best;
    }
    var oppN = S.hands[0].length, unseenN = S.deck.length + oppN;
    var seenCnt = {}, myCnt = {};
    S.table.concat(S.piles[0], S.piles[1]).forEach(function (c) { seenCnt[c.v] = (seenCnt[c.v] || 0) + 1; });
    h.forEach(function (c) { myCnt[c.v] = (myCnt[c.v] || 0) + 1; });
    function pHold(copies) {
      if (copies <= 0 || oppN <= 0) return 0;
      var p = 1;
      for (var i = 0; i < oppN; i++) p *= (unseenN - copies - i) / (unseenN - i);
      return 1 - p;
    }
    var best2 = h[0], bestScore2 = -Infinity;
    h.forEach(function (c) {
      var o = outcome(1, c);
      var copies = Math.max(0, 4 - (seenCnt[c.v] || 0) - (myCnt[c.v] || 0));
      var ph = pHold(copies);
      var s;
      if (o.kind === 'steal') {
        var afterSteal = S.piles[1].length + S.piles[0].length + 1;
        s = (2 * S.piles[0].length + 1) - 1.8 * ph * afterSteal;
      } else if (o.kind === 'take') {
        s = 2 - 1.8 * ph * (S.piles[1].length + 2);
      } else if ((myCnt[c.v] || 0) > 1) {
        s = 1.5 * ph * (S.piles[0].length + 2) - 0.2;   // bait: rival takes, we steal back
      } else {
        s = -2 * ph;
      }
      s += Math.random() * 0.01;
      if (s > bestScore2) { bestScore2 = s; best2 = c; }
    });
    return best2;
  }
  function maybeCpu() {
    if (mode !== 'cpu' || !playing || S.over || S.turn !== 1) return;
    after(reduced ? 0.35 : 0.8, function () {
      if (mode === 'cpu' && playing && !S.over && S.turn === 1) applyPlay(1, aiPick());
    });
  }

  /* ---------- playing a card (authoritative) ---------- */
  function applyPlay(p, card) {
    var idx = S.hands[p].findIndex(function (c) { return sameCard(c, card); });
    if (idx < 0 || S.over || S.turn !== p) return false;
    var g = geo();
    var from = handPos(p === viewer ? 0 : 1, idx, S.hands[p].length, g);
    var played = S.hands[p].splice(idx, 1)[0];
    var o = outcome(p, played);
    var n = 0;
    if (o.kind === 'steal') {
      var stolen = S.piles[1 - p];
      n = stolen.length;
      S.piles[1 - p] = [];
      S.piles[p].push.apply(S.piles[p], stolen.concat([played]));
      S.steals[p]++;
      var pp = pilePos(p === viewer ? 0 : 1, g), op = pilePos(p === viewer ? 1 : 0, g);
      anims.push({ card: played, fx: from.x, fy: from.y, tx: pp.x, ty: pp.y, t: 0 });
      for (var k = 0; k < Math.min(6, n); k++) {
        anims.push({ back: true, fx: op.x, fy: op.y, tx: pp.x, ty: pp.y, t: -0.06 * (k + 1) });
      }
      sSteal(p === viewer);
      if (p === viewer && n >= 6 && !reduced) burst();
    } else if (o.kind === 'take') {
      var tp = tablePos(o.i, S.table.length, g);
      var taken = S.table.splice(o.i, 1)[0];
      S.piles[p].push(taken, played);
      var pp2 = pilePos(p === viewer ? 0 : 1, g);
      anims.push({ card: played, fx: from.x, fy: from.y, tx: pp2.x, ty: pp2.y, t: 0 });
      anims.push({ card: taken, fx: tp.x, fy: tp.y, tx: pp2.x, ty: pp2.y, t: -0.1 });
      sTake();
    } else {
      S.table.push(played);
      var dp = tablePos(S.table.length - 1, S.table.length, g);
      anims.push({ card: played, fx: from.x, fy: from.y, tx: dp.x, ty: dp.y, t: 0 });
      sDrop();
    }
    S.moves++;
    S.last = { p: p, kind: o.kind, card: played, n: n, moves: S.moves };
    resultEl.textContent = describe(S.last);
    S.turn = 1 - p;
    if (!S.hands[0].length && !S.hands[1].length) {
      if (S.deck.length) dealHands();
      else {
        S.over = true;
        S.winner = S.piles[0].length === S.piles[1].length ? -1
          : (S.piles[0].length > S.piles[1].length ? 0 : 1);
      }
    }
    updateUI();
    if (mode === 'online') broadcast();
    if (S.over) { after(1.2, matchOver); return true; }
    if (mode === 'duo') {
      var next = S.turn, msg = resultEl.textContent;
      after(reduced ? 0.2 : 0.95, function () {
        if (playing && mode === 'duo' && !S.over) {
          passTo(next, msg + ' ' + names()[next] + ', your turn — green steals the pile, orange takes from the table.');
        }
      });
    } else maybeCpu();
    return true;
  }
  function burst() {
    var W = canvas.clientWidth, H = canvas.clientHeight;
    for (var i = 0; i < 26; i++) {
      var ang = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 200;
      bursts.push({ x: W / 2, y: H / 2, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 60, t: 0, col: i % 3 ? '#e2b13c' : '#fff' });
    }
  }

  /* ---------- human input ---------- */
  function humanPlay(card) {
    if (!myTurn()) return;
    if (mode === 'online' && mySlot === 1) {
      localLock = true;
      var m = { k: 'move', card: { v: card.v, s: card.s } };
      if (!room.sendDirect(m, { reliable: true })) room.send('move', m);
      resultEl.textContent = 'You play the ' + cardName(card) + '…';
      updateUI();
      return;
    }
    applyPlay(mode === 'duo' ? viewer : mySlot, card);
  }
  function geo() {
    var W = canvas.clientWidth, H = canvas.clientHeight;
    /* reserve room for the zero-bar HUD: mode + scoreboard on top,
       result + hint at the bottom; two HUD rows in portrait */
    var top = W <= 640 ? 164 : H <= 520 ? 76 : 128;
    var bottom = H <= 520 ? 50 : W <= 640 ? 112 : 94;
    var cw = clamp(Math.min(W / 6.2, (H - top - bottom) / 4.35), 40, 112), ch = cw * 1.65;
    var oppH = ch * (H <= 520 ? 0.42 : 0.58);
    var handY = H - ch - bottom, oppY = top;
    var deckX = Math.max(12, W * 0.035);
    var pileX = W - cw - Math.max(12, W * 0.035);
    return {
      W: W, H: H, cw: cw, ch: ch, oppH: oppH, oppY: oppY, handY: handY,
      deckX: deckX, pileX: pileX,
      midY: (oppY + oppH + handY) / 2
    };
  }
  /* side 0 = bottom (viewer), side 1 = top */
  function handPos(side, i, n, g) {
    var w = side === 0 ? g.cw : g.cw * 0.62, gap = side === 0 ? 12 : 8;
    return {
      x: g.W / 2 - (n * (w + gap) - gap) / 2 + i * (w + gap),
      y: side === 0 ? g.handY : g.oppY
    };
  }
  function pilePos(side, g) {
    return { x: g.pileX, y: side === 0 ? g.handY : g.oppY };
  }
  function tableGeo(n, g) {
    var left = g.deckX + g.cw * 1.16, right = g.pileX - g.cw * 0.14;
    var availW = Math.max(g.cw, right - left);
    var top = g.oppY + g.oppH + (g.H <= 520 ? 24 : 30), bottom = g.handY - (g.H <= 520 ? 24 : 34);
    var availH = Math.max(g.ch * 0.7, bottom - top);
    var per = Math.max(1, Math.floor(availW / (g.cw * 1.04)));
    var rows = Math.max(1, Math.ceil(n / per));
    var cap = g.ch * (g.H > g.W ? 1.28 : 1);
    var th = Math.min(cap, availH / rows * 0.97);
    var tw = th / 1.65;
    per = Math.max(1, Math.floor(availW / (tw * 1.07)));
    rows = Math.max(1, Math.ceil(n / per));
    th = Math.min(cap, availH / rows * 0.97); tw = th / 1.65;
    return { left: left, right: right, top: top, bottom: bottom, per: per, rows: rows, tw: tw, th: th };
  }
  function tablePos(i, n, g) {
    var t = tableGeo(n, g);
    var row = Math.floor(i / t.per), inRow = Math.min(t.per, n - row * t.per);
    var step = t.tw * 1.07;
    var x0 = (t.left + t.right) / 2 - (inRow * step - (step - t.tw)) / 2;
    var y0 = (t.top + t.bottom) / 2 - (t.rows * t.th * 1.04) / 2;
    return { x: x0 + (i % t.per) * step, y: y0 + row * t.th * 1.04, w: t.tw, h: t.th };
  }
  function cardAt(x, y) {
    var v = view(); if (!v) return -1;
    var g = geo();
    for (var i = v.myHand.length - 1; i >= 0; i--) {
      var q = handPos(0, i, v.myHand.length, g);
      var lift = (myTurn() ? 6 : 0) + (i === hoverIdx && myTurn() ? 10 : 0);
      if (x >= q.x && x <= q.x + g.cw && y >= g.handY - lift - 6 && y <= g.handY + g.ch) return i;
    }
    return -1;
  }
  canvas.addEventListener('pointermove', function (e) {
    var r = canvas.getBoundingClientRect();
    hoverIdx = myTurn() ? cardAt(e.clientX - r.left, e.clientY - r.top) : -1;
    canvas.style.cursor = hoverIdx >= 0 ? 'pointer' : 'default';
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (!myTurn()) return;
    var r = canvas.getBoundingClientRect();
    var i = cardAt(e.clientX - r.left, e.clientY - r.top);
    if (i >= 0) { e.preventDefault(); humanPlay(view().myHand[i]); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (e.key === 'Escape' && fsElement()) return;   // Esc exits fullscreen, no pause
      if (panelOpen && paused) { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen && !passOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (!myTurn()) return;
    var i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
    var v = view();
    if (i >= 0 && v.myHand[i]) { e.preventDefault(); humanPlay(v.myHand[i]); }
  });

  /* ---------- drawing ---------- */
  function tag(c, cx, cy, text, fill, col) {
    c.font = '900 11px system-ui, sans-serif';
    var w = Math.max(32, c.measureText(text).width + 16);
    c.fillStyle = fill;
    c.beginPath(); c.roundRect(cx - w / 2, cy - 10, w, 20, 5); c.fill();
    c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, cx, cy + 0.5);
  }
  function draw() {
    var v = view(); if (!v) return;
    var W = canvas.clientWidth, H = canvas.clientHeight;
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    /* the original kitchen tablecloth: cream checks on wood */
    ctx.fillStyle = light ? '#8a5a33' : '#2b1a10';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = light ? 'rgba(60,35,15,.35)' : 'rgba(0,0,0,.45)';
    ctx.lineWidth = 2;
    for (var px = 90; px < W; px += 180) { ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke(); }
    var m = Math.min(W, H) * 0.03;
    ctx.save();
    ctx.beginPath(); ctx.roundRect(m, m, W - 2 * m, H - 2 * m, 18); ctx.clip();
    ctx.fillStyle = light ? '#f3ead6' : '#4a3423';
    ctx.fillRect(0, 0, W, H);
    var sq = Math.max(26, Math.min(W, H) / 12);
    ctx.fillStyle = light ? 'rgba(178,40,48,.30)' : 'rgba(178,40,48,.26)';
    for (var x = 0; x < W; x += sq * 2) ctx.fillRect(x, 0, sq, H);
    for (var y = 0; y < H; y += sq * 2) ctx.fillRect(0, y, W, sq);
    var vg = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, light ? 'rgba(60,30,10,.28)' : 'rgba(0,0,0,.5)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(m, m, W - 2 * m, H - 2 * m, 18); ctx.stroke();
    ctx.strokeStyle = light ? 'rgba(143,29,36,.55)' : 'rgba(255,220,190,.4)';
    ctx.setLineDash([7, 6]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(m + 9, m + 9, W - 2 * m - 18, H - 2 * m - 18, 13); ctx.stroke();
    ctx.setLineDash([]);

    var g = geo();
    var n = names();
    var flyingKeys = {};
    anims.forEach(function (a) { if (a.card) flyingKeys[keyOf(a.card)] = 1; });
    var turn = myTurn();
    var stealAvailable = turn && v.myHand.some(function (c) {
      var t = v.pileTop[1 - v.viewer]; return t && t.v === c.v;
    });

    /* opponent backs (top) */
    for (var i = 0; i < v.oppCount; i++) {
      var oq = handPos(1, i, v.oppCount, g);
      IC.back(ctx, oq.x, oq.y, g.cw * 0.62, g.oppH);
    }
    tag(ctx, W / 2, g.oppY + g.oppH + 15,
      marks()[1 - v.viewer] + ' ' + n[1 - v.viewer] + ' · pile ' + v.pileN[1 - v.viewer],
      light ? 'rgba(255,250,240,.92)' : 'rgba(40,20,10,.78)', light ? '#3a2415' : '#fff3dd');

    /* deck (left, centre) */
    var deckY = g.midY - g.ch / 2;
    if (v.deckN > 0) {
      for (var k = Math.min(4, Math.ceil(v.deckN / 8)) - 1; k >= 0; k--) {
        IC.back(ctx, g.deckX - k * 1.5, deckY - k * 1.5, g.cw, g.ch);
      }
      tag(ctx, g.deckX + g.cw / 2, deckY + g.ch + 13, v.deckN + ' in deck', 'rgba(40,20,10,.72)', '#fff');
    } else {
      tag(ctx, g.deckX + g.cw / 2, g.midY, 'deck empty', 'rgba(40,20,10,.55)', '#fff');
    }

    /* table cards */
    v.table.forEach(function (c, ti) {
      if (flyingKeys[keyOf(c)]) return;
      var q = tablePos(ti, v.table.length, g);
      IC.face(ctx, q.x, q.y, q.w, q.h, c);
    });

    /* piles (right): rival top, mine bottom */
    [1, 0].forEach(function (side) {
      var p = side === 0 ? v.viewer : 1 - v.viewer;
      var q = pilePos(side, g);
      var top = v.pileTop[p];
      if (top && !flyingKeys[keyOf(top)]) {
        for (var k2 = Math.min(5, Math.ceil(v.pileN[p] / 4)) - 1; k2 > 0; k2--) {
          IC.back(ctx, q.x + k2 * 1.4, q.y + k2 * 1.4, g.cw, g.ch);
        }
        IC.face(ctx, q.x, q.y, g.cw, g.ch, top,
          side === 1 && stealAvailable ? 'take' : null);
      } else if (!top) {
        ctx.strokeStyle = light ? 'rgba(80,40,20,.4)' : 'rgba(255,255,255,.35)';
        ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.roundRect(q.x, q.y, g.cw, g.ch, 8); ctx.stroke(); ctx.setLineDash([]);
      }
      tag(ctx, q.x + g.cw / 2, side === 0 ? q.y - 13 : q.y + g.ch + 13,
        n[p] + ' · ' + v.pileN[p], 'rgba(40,20,10,.72)', '#fff');
    });

    /* my hand (bottom); hidden behind pass screen in duo */
    v.myHand.forEach(function (c, ci) {
      var q = handPos(0, ci, v.myHand.length, g);
      if (passOpen) { IC.back(ctx, q.x, g.handY, g.cw, g.ch); return; }
      var lift = (turn ? 6 : 0) + (ci === hoverIdx && turn ? 10 : 0);
      var o = viewOutcome(v, c);
      IC.face(ctx, q.x, g.handY - lift, g.cw, g.ch, c,
        turn && o.kind === 'steal' ? 'take' : turn && o.kind === 'take' ? 'sel' : null);
      if (turn && o.kind === 'steal') {
        tag(ctx, q.x + g.cw / 2, g.handY + g.ch + 12, 'STEAL ' + v.pileN[1 - v.viewer], '#1d7a43', '#fff');
      } else if (turn && o.kind === 'take') {
        tag(ctx, q.x + g.cw / 2, g.handY + g.ch + 12, 'TAKE', '#b97a06', '#fff');
      }
    });
    tag(ctx, W / 2, g.handY - 17,
      marks()[v.viewer] + ' ' + n[v.viewer] + ' · pile ' + v.pileN[v.viewer],
      light ? 'rgba(255,250,240,.92)' : 'rgba(40,20,10,.78)', light ? '#3a2415' : '#fff3dd');

    /* flying cards */
    anims.forEach(function (a) {
      if (a.t < 0) return;
      var t = reduced ? 1 : Math.min(1, a.t);
      var e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      var fx = a.fx + (a.tx - a.fx) * e;
      var fy = a.fy + (a.ty - a.fy) * e - Math.sin(e * Math.PI) * 24;
      if (a.back) IC.back(ctx, fx, fy, g.cw, g.ch);
      else IC.face(ctx, fx, fy, g.cw, g.ch, a.card);
    });
    bursts.forEach(function (b) {
      ctx.save(); ctx.globalAlpha = Math.max(0, 1 - b.t);
      ctx.fillStyle = b.col;
      ctx.beginPath(); ctx.arc(b.x, b.y, 4, 0, 7); ctx.fill(); ctx.restore();
    });
  }
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(canvas.clientHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);

  /* ---------- UI ---------- */
  var LEVEL_NAMES = ['Easy', 'Normal', 'Hard'];
  function syncChrome() {
    var inGame = playing;
    hudModeEl.classList.toggle('hidden', !inGame);
    scoreEl.classList.toggle('hidden', !inGame);
    btnPause.classList.toggle('hidden', !inGame);
    var ping = inGame && mode === 'online' && netRtt != null;
    pingEl.classList.toggle('hidden', !ping);
    if (ping) {
      var ms = Math.round(netRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function updateUI() {
    var v = view(); if (!v) return;
    var n = names(), mk = marks();
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer · ' + LEVEL_NAMES[level]
      : mode === 'duo' ? '2 players' : 'Online';
    sbNameL.textContent = mk[0] + ' ' + n[0]; sbNameR.textContent = mk[1] + ' ' + n[1];
    sbScoreL.textContent = v.pileN[0]; sbScoreR.textContent = v.pileN[1];
    sbSideL.classList.toggle('turn', !v.over && v.turn === 0);
    sbSideR.classList.toggle('turn', !v.over && v.turn === 1);
    syncChrome();
    hudTurn.textContent = v.over ? 'Hand over'
      : mk[v.turn] + ' ' + n[v.turn] + (myTurn() ? ' — your turn' : ' to play');
    hudScore.textContent = 'cards in pile';
    hudDeck.textContent = v.deckN + ' in deck · ' + v.table.length + ' on table';
    hintEl.textContent = v.over ? ''
      : passOpen ? 'Hands stay hidden until the next player is ready'
      : myTurn() ? (canvas.clientWidth <= 640 ? 'Green steals · orange takes' : 'Green steals the pile · orange takes from the table · keys 1–3 work too')
      : mode === 'cpu' ? 'CPU is playing…'
      : mode === 'online' ? 'Waiting for your rival…'
      : 'Pass the device';
    if (myTurn() && !passOpen) {
      canvas.setAttribute('aria-label', 'Rubamazzo table. Your hand: ' + v.myHand.map(cardName).join(', ') +
        '. On the table: ' + (v.table.map(cardName).join(', ') || 'nothing') +
        '. Your pile: ' + v.pileN[v.viewer] + ' cards' +
        (v.pileTop[v.viewer] ? ', top ' + cardName(v.pileTop[v.viewer]) : '') +
        '. Rival pile: ' + v.pileN[1 - v.viewer] + ' cards' +
        (v.pileTop[1 - v.viewer] ? ', top ' + cardName(v.pileTop[1 - v.viewer]) : '') +
        '. Press 1, 2 or 3 to play a card.');
    }
  }
  function updateRecord() {
    var st = store('stats') || { wins: 0, games: 0, best: 0 };
    recordEl.textContent = st.games
      ? 'vs Computer: won ' + st.wins + ' of ' + st.games + ' · best pile ' + st.best : '';
  }
  function matchOver() {
    var v = view();
    if (!v || !v.over || panelOpen) return;
    var n = names();
    var youWon = mode === 'duo' ? null : (mode === 'cpu' ? v.winner === 0 : v.winner === mySlot);
    if (mode === 'cpu' && !counted) {
      counted = true;
      var st = store('stats') || { wins: 0, games: 0, best: 0 };
      st.games++; if (v.winner === 0) st.wins++;
      st.best = Math.max(st.best, v.pileN[0]);
      store('stats', st); updateRecord();
    }
    if (youWon) sWin(); else if (youWon === false) sLose();
    var title = v.winner < 0 ? "It's a draw!"
      : mode === 'duo' ? n[v.winner] + ' wins the hand!'
      : youWon ? 'You win the hand!' : (mode === 'cpu' ? 'CPU wins the hand' : 'Rival wins the hand');
    showPanel('Hand over',
      title + '  ' + n[0] + ' ' + v.pileN[0] + ' — ' + v.pileN[1] + ' ' + n[1] + ' cards.' +
      '\nSteals: ' + n[0] + ' ' + v.steals[0] + ' · ' + n[1] + ' ' + v.steals[1] +
      '. Cards left on the table count for nobody.' +
      (mode === 'online' ? '\nPlay again if your rival agrees too — the first turn swaps.'
                         : '\nThe first turn swaps next hand.'),
      'Play again', function () {
        hidePanel();
        if (mode === 'online') requestRematch(); else startLocal(mode, true);
      },
      'Main menu', openMenu);
  }

  /* ---------- pass the device (duo) ---------- */
  var passPlayer = 0;
  function passTo(p, text) {
    passPlayer = p; passOpen = true; hoverIdx = -1;
    document.getElementById('pass-name').textContent = names()[p];
    document.getElementById('pass-text').textContent = text;
    passEl.classList.remove('hidden');
    document.getElementById('pass-ready').focus();
    updateUI();
  }
  document.getElementById('pass-ready').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    passOpen = false; viewer = passPlayer;
    passEl.classList.add('hidden');
    updateUI();
  });
  document.getElementById('pass-menu').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick(); openMenu();
  });

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, table: S.table, deckN: S.deck.length,
      pileN: [S.piles[0].length, S.piles[1].length], pileTop: [topOf(0), topOf(1)],
      handN: [S.hands[0].length, S.hands[1].length], guestHand: S.hands[1],
      turn: S.turn, first: S.first, over: S.over, winner: S.winner,
      steals: S.steals, last: S.last, moves: S.moves
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  /* Firebase RTDB elimina null e array vuoti e memorizza gli array come
     oggetti a chiavi numeriche: in relay pileTop [null,null], last null,
     table/guestHand vuoti spariscono. Normalizza in ricezione (indici
     preservati) prima di usare lo snapshot. */
  function asArray(v) {
    if (Array.isArray(v)) return v;
    var o = [];
    if (v && typeof v === 'object') {
      Object.keys(v).forEach(function (k) { if (/^\d+$/.test(k)) o[Number(k)] = v[k]; });
    }
    return o;
  }
  function asPair(v, dflt) {
    var a = asArray(v);
    return [a[0] === undefined ? dflt : a[0], a[1] === undefined ? dflt : a[1]];
  }
  function normalizeSnapshot(snap) {
    snap.table = asArray(snap.table).filter(Boolean);
    snap.guestHand = asArray(snap.guestHand).filter(Boolean);
    snap.pileTop = asPair(snap.pileTop, null);
    snap.pileN = asPair(snap.pileN, 0);
    snap.handN = asPair(snap.handN, 0);
    snap.steals = asPair(snap.steals, 0);
    snap.deckN = snap.deckN || 0;
    snap.turn = snap.turn || 0;
    snap.first = snap.first || 0;
    snap.over = !!snap.over;
    snap.winner = snap.winner === undefined ? -1 : snap.winner;
    snap.moves = snap.moves || 0;
    if (!snap.last || !snap.last.card) snap.last = null;
    return snap;
  }
  function hostReceiveMove(card) {
    if (!room || !room.isHost || !card || S.over || S.turn !== 1) return;
    applyPlay(1, card);   // validates the card is really in the guest's hand
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }  // host is authoritative
    var prevMoves = G ? G.moves : 0;
    var wasOver = G && G.over;
    appliedSeq = snap.seq; G = normalizeSnapshot(snap); snap = G; localLock = false;
    if (snap.last && snap.moves > prevMoves) {
      var g = geo();
      var fromSide = snap.last.p === 1 ? 0 : 1;
      var from = handPos(fromSide, 0, 3, g);
      var dest = snap.last.kind === 'drop'
        ? tablePos(Math.max(0, snap.table.length - 1), Math.max(1, snap.table.length), g)
        : pilePos(fromSide, g);
      anims.push({ card: snap.last.card, fx: from.x, fy: from.y, tx: dest.x, ty: dest.y, t: 0 });
      if (snap.last.kind === 'steal') sSteal(snap.last.p === 1);
      else if (snap.last.kind === 'take') sTake();
      else sDrop();
      resultEl.textContent = describe(snap.last);
    }
    if (!snap.over && panelOpen && againMe) hidePanel();   // rematch started
    updateUI();
    if (snap.over && !wasOver) after(1.2, matchOver);
    if (!snap.over) { againMe = false; againPeer = false; }
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Hand over', 'Waiting for your rival to accept the rematch…', 'Waiting…', function () {}, 'Leave match', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = [];
    resetMatch(1 - S.first);            // first turn swaps
    viewer = 0;
    resultEl.textContent = 'New hand — ' + names()[S.turn] + ' play first.';
    broadcast(); updateUI();
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1; viewer = mySlot;
    playing = true; paused = false; counted = false; passOpen = false; localLock = false;
    againMe = false; againPeer = false; timers = [];
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    startEl.classList.add('hidden'); passEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    netRtt = null;
    hidePanel(); resize(); syncChrome();
    sendProbe('ping', performance.now());
    if (r.isHost) {
      resetMatch(0);                    // host plays first
      resultEl.textContent = 'You play first. Green steals the pile, orange takes from the table.';
      broadcast();
    } else {
      resultEl.textContent = 'Your rival plays first.';
    }
    updateUI();
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, card: d.card };
      if (d.k === 'ping') { sendProbe('pong', d.t); return; }
      if (d.k === 'pong') {
        if (d.t) { var rtt = performance.now() - d.t; netRtt = netRtt == null ? rtt : netRtt + (rtt - netRtt) * 0.4; syncChrome(); }
        return;
      }
      if (d.k === 'move') hostReceiveMove(d.card);
      else if (d.k === 'again') { againPeer = true; checkRematch(); }
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function sendProbe(k, t) {
    if (!room) return;
    var m = { k: k, t: t };
    try {
      if (!room.sendDirect(m, { reliable: true })) {
        var pr = room.send(k, m);
        if (pr && pr.catch) pr.catch(function () {});
      }
    } catch (e) { /* ping is best-effort */ }
  }
  function leaveOnline() {
    netRtt = null; pingEl.classList.add('hidden');
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- screens ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, text, primary, pf, secondary, sf) {
    document.getElementById('ov-title').textContent = eyebrow;
    document.getElementById('ov-text').textContent = text;
    var p = document.getElementById('ov-primary'), s = document.getElementById('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  document.getElementById('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  document.getElementById('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function startLocal(m, swapFirst) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = []; passOpen = false;
    sessionFirst = swapFirst ? 1 - sessionFirst : 0;   // from the menu, player 1 / you play first
    viewer = m === 'duo' ? sessionFirst : 0;
    startEl.classList.add('hidden'); passEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    hidePanel(); resize(); syncChrome();
    resetMatch(sessionFirst);
    if (m === 'cpu') store('played', (store('played') || 0) + 1);
    resultEl.textContent = m === 'cpu'
      ? (sessionFirst === 0 ? 'You play first. Green steals the pile, orange takes from the table.'
                            : 'CPU plays first.')
      : names()[sessionFirst] + ' plays first.';
    updateUI();
    if (m === 'duo') {
      passTo(sessionFirst, resultEl.textContent + ' ' + names()[sessionFirst] +
        ', green steals the pile, orange takes from the table.');
    } else maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; passOpen = false; timers = [];
    hidePanel(); passEl.classList.add('hidden');
    stageEl.classList.add('hidden'); syncChrome();
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function pauseGame() {
    if (!playing || panelOpen || passOpen) return;
    var v = view(); if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Online games keep going — your rival can still play.', 'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      var n = names();
      showPanel('Paused', n[0] + ' pile ' + v.pileN[0] + ' · ' + n[1] + ' pile ' + v.pileN[1] +
        ' · ' + v.deckN + ' in deck',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }

  function segGroup(selector, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset.level;
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset.level;
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  segGroup('.seg-btn.lvl', level, function (v) { level = v; store('level', v); });
  document.getElementById('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  document.getElementById('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  document.getElementById('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Rubamazzo', onReady: startOnline, onCancel: openMenu });
  });
  btnPause.addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  /* fullscreen: red button inside the game, also in the menu.
     iPhone Safari has no element fullscreen: the button stays hidden.
     If the request is refused (iframe without allowfullscreen) hide it. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  var soundBtn = document.getElementById('btn-sound');
  function syncSound() { soundBtn.setAttribute('aria-pressed', String(!muted)); soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on'); }
  soundBtn.addEventListener('click', function (e) { e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound(); if (!muted) sClick(); });
  syncSound(); updateRecord();

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen && !passOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers, animations, heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
      anims.forEach(function (a) { a.t += dt * 3.8; });
      anims = anims.filter(function (a) { return a.t < 1; });
      bursts.forEach(function (b) { b.t += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 260 * dt; });
      bursts = bursts.filter(function (b) { return b.t < 1; });
      if (playing) draw();
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} sendProbe('ping', performance.now()); }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && !v.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && !v.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  resetMatch(0);
  playing = false;
  syncChrome();
  resize();
  requestAnimationFrame(frame);
})();
