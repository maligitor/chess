'use strict';

const el = id => document.getElementById(id);
const board = el('board'), table = el('table'), arrows = el('arrows'), army = el('army');
const shade = el('shade'), choice = el('choice'), result = el('result'), badge = el('badge');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const names = {k:'king', q:'queen', n:'knight', r:'rook', p:'pawn', b:'bishop'};
const colourName = c => c === 'w' ? 'White' : 'Black';
const sideOf = n => 'abcdefgh'[n%8] + String(8 - Math.floor(n/8));
const cells = Array.from({length:64}, (_, i) => {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cell';
  cell.tabIndex = i === 52 ? 0 : -1;
  board.append(cell);
  return cell;
});
let game, selected, pointer, dialog;
let lastRound, priorPly, lastFacing, focusBefore;
let preview, heldDrop;
const rematch = el('rematch');

// Browsers can require a real user gesture before allowing a notification.
let audio, bell;
function enableSound() {
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!audio || audio.state === 'closed') {
      audio = new Context();
      const rate = audio.sampleRate;
      bell = audio.createBuffer(1, Math.ceil(rate * .26), rate);
      const samples = bell.getChannelData(0);
      // A single soft bell strike with a short, click-free decay.
      for (let i=0; i<samples.length; i++) {
        const t = i / rate;
        const fade = Math.min(1, t * 350, (samples.length-i) / (rate*.015));
        samples[i] = fade * (.15 * Math.sin(5548*t) * Math.exp(-19*t) +
          .042 * Math.sin(14580*t) * Math.exp(-36*t));
      }
    }
    if (audio.state !== 'running') audio.resume().catch(()=>{});
  } catch { /* The game also works on devices without sound. */ }
}
for (const event of ['pointerdown','pointerup','touchend','keydown','click']) {
  window.addEventListener(event,enableSound,{capture:true,passive:true});
}
document.addEventListener('visibilitychange',() => {
  if (!document.hidden && audio && audio.state !== 'running') enableSound();
});
function ding() {
  if (audio?.state !== 'running' || !bell) return;
  try {
    const source = audio.createBufferSource();
    source.buffer = bell;
    source.connect(audio.destination);
    source.start();
  } catch {}
}

function coords(sq) {
  let x = sq.charCodeAt(0)-97, y = 8 - Number(sq[1]);
  if (game.colour === 'b') { x = 7-x; y = 7-y; }
  return [x,y];
}
function cellFor(sq) {
  const [x,y] = coords(sq);
  return cells[y*8+x];
}
function squareAt(x,y) {
  const r = board.getBoundingClientRect();
  const file = Math.floor((x-r.left) * 8/r.width);
  const rank = Math.floor((y-r.top) * 8/r.height);
  return Math.min(file,rank) >= 0 && Math.max(file,rank) < 8 ? cells[rank*8+file].dataset.sq : null;
}
function pieceAt(sq) { return sq ? game.round.chess.get(sq) : null; }
function shape(type,colour) {
  return '<svg viewBox="0 0 100 100" class="figure '+colour+'" aria-hidden="true"><use href="#'+type+'"/></svg>';
}
function icon(id) {
  return '<svg class="icon" aria-hidden="true"><use href="#'+id+'"/></svg>';
}
function canUse() {
  return game.online && game.state === 'play' && !game.slow && !dialog && game.colour === game.round.turn;
}
function maySelect() {
  return canUse() || (!game.ticket && game.state !== 'missing');
}
function canPick(sq) {
  return sq && pieceAt(sq)?.color === game.colour && maySelect();
}
function candidates(sq) { return game.round.legal.filter(m => m.from === selected && m.to === sq); }

// The board texture never moves relative to the squares. Draw it only on load.
// Long fibres, a little grain and mitred corners keep the wood understated.
function surface() {
  let seed = 321477;
  const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const felt = document.createElement('canvas');
  felt.width = felt.height = 170;
  const fc = felt.getContext('2d');
  const noise = fc.createImageData(170,170);
  for (let i=0; i<noise.data.length; i+=4) {
    const n = rand() < .5 ? 0 : 255;
    noise.data[i] = noise.data[i+1] = noise.data[i+2] = n;
    noise.data[i+3] = rand() * (n ? 17 : 51);
  }
  fc.putImageData(noise,0,0);
  document.body.style.setProperty('--felt','url('+felt.toDataURL()+')');
  const wood = el('wood');
  const d = Math.min(1600, Math.max(800, Math.ceil(table.offsetWidth * devicePixelRatio / 200) * 200));
  wood.width = wood.height = d;
  const ctx = wood.getContext('2d',{alpha:false});
  const rim = d * .0325, span = (d - rim*2)/8;
  const pack = ctx.createImageData(d,d);
  const fibres = Float32Array.from({length:4096}, () => rand()-.5);
  const sample = x => {
    const base = Math.floor(x), t = x-base;
    return fibres[base&4095]*(1-t)+fibres[(base+1)&4095]*t;
  };
  const offsets = Array.from({length:64},() => rand()*1270);
  const pale = [244,219,177], dark = [171,112,72], frame = [115,59,32];
  let p = 0;
  for (let y=0; y<d; y++) {
    const v = (y-rim)/span;
    const row = Math.floor(v);
    for (let x=0; x<d; x++) {
      const u = (x-rim)/span;
      const col = Math.floor(u);
      const edge = Math.min(x,y,d-1-x,d-1-y);
      const border = edge < rim;
      const horizontal = border && Math.min(y,d-1-y) < Math.min(x,d-1-x);
      const base = border ? frame : ((row+col)%2 ? dark : pale);
      const offset = border ? 18 : offsets[8*row+col];
      const along = (horizontal ? u : v)*1.6 + offset;
      const across = (horizontal ? v : u)*114 + offset;
      const bend = across + 2.1*sample(along*.68) + 1.6*sample(along*.38 + across*.027) + .22*sample(along*4);
      let grain = 12*sample(bend*.071) + 10*sample(bend*.4) + 10*sample(bend*1.26) + (rand()-.5)*9;
      if (border) grain = grain*1.5 + 12 * sample((across+along*.4)*.6) + (y < rim ? 15 : 1);
      const light = 6 - .15*((u-2)**2 + (v-1)**2);
      const tone = grain * (base === pale ? .73 : 1) + light;
      pack.data[p++] = base[0] + tone;
      pack.data[p++] = base[1] + tone;
      pack.data[p++] = base[2] + tone*.84;
      pack.data[p++] = 255;
    }
  }
  ctx.putImageData(pack,0,0);
  ctx.beginPath();
  for (const x of [0,d]) for (const y of [0,d]) {
    ctx.moveTo(x,y);
    ctx.lineTo(x===0 ? rim : d-rim,y===0 ? rim : d-rim);
  }
  ctx.lineWidth=d*.0014;
  ctx.strokeStyle='rgba(33,10,1,.62)';
  ctx.stroke();
}

function drawArmy(move) {
  const frag = document.createDocumentFragment();
  const animations = [];
  for (const p of game.round.pieces) {
    const node = document.createElement('div');
    node.className = 'man';
    node.dataset.at = p.square;
    const [x,y] = coords(p.square);
    node.style.left = (x*12.5)+'%';
    node.style.top = (y*12.5)+'%';
    node.innerHTML = shape(p.type,p.color);
    frag.append(node);
    if (!move || reduced.matches || p.color !== move.color) continue;
    let from = null;
    if (move.to === p.square && move.lan !== heldDrop) from = move.from;
    if (move.isKingsideCastle() && p.square === 'f'+move.to[1]) from = 'h'+move.to[1];
    if (move.isQueensideCastle() && p.square === 'd'+move.to[1]) from = 'a'+move.to[1];
    if (from) {
      const [fx,fy] = coords(from);
      animations.push(() => {
        node.style.zIndex = '2';
        const anim = node.animate([
          {transform:'translate('+((fx-x)*100)+'%,'+((fy-y)*100)+'%)'},
          {transform:'translate(0,0)'}
        ],{duration:Math.min(290,138+Math.hypot(fx-x,fy-y)*29),easing:'cubic-bezier(.22,.7,.28,1)'});
        anim.onfinish = () => { node.style.zIndex = ''; };
      });
    }
  }
  army.replaceChildren(frag);
  for (const start of animations) start();
}
function figureAt(sq) { return army.querySelector('[data-at="'+sq+'"]'); }

function drawPaths(options) {
  if (!selected || !options.size) { arrows.replaceChildren(); return; }
  const [sx,sy] = coords(selected);
  const x = sx*100+50, y = sy*100+50;
  const rays = new Map();
  // Shared lines for sliding pieces, one arrowhead per legal landing square.
  for (const to of options.keys()) {
    const [tx,ty] = coords(to);
    const dx = tx-sx, dy = ty-sy, angle = Math.atan2(dy,dx)*180/Math.PI;
    const length = Math.hypot(dx,dy)*100;
    if (!rays.has(angle)) rays.set(angle,[]);
    rays.get(angle).push(length-(pieceAt(to) ? 30 : 0));
  }
  let paths = '';
  for (const [angle,points] of rays) {
    const length = Math.max(...points);
    let d = 'M31 0 H'+(length-5);
    for (const end of points) d += ' M'+(end-10)+' -13 l14 13 -14 13';
    paths += '<g transform="translate('+x+' '+y+') rotate('+angle+')" stroke-linecap="round" stroke-linejoin="round" fill="none">'+
      '<path stroke="#ecffdb" stroke-width="14" d="'+d+'"/><path stroke="#00783e" stroke-width="9" d="'+d+'"/></g>';
  }
  arrows.innerHTML = paths;
}

function markBoard() {
  const r = game.round;
  const options = new Map(game.round.legal.filter(m => m.from === selected).map(m => [m.to,m]));
  for (const [i,cell] of cells.entries()) {
    const sq = sideOf(game.colour === 'w' ? i : 63-i);
    cell.dataset.sq = sq;
    const p = pieceAt(sq);
    const m = options.get(sq);
    const states = ['cell'];
    if (p?.color === game.colour && maySelect()) states.push('own');
    if (r.last && (sq === r.last.to || sq === r.last.from)) states.push('last');
    if (sq === r.check) states.push('check');
    if (sq === selected) states.push('selected');
    if (m) states.push(m.captured ? 'legal capture' : 'legal');
    if (p?.type === 'k' && r.outcome?.winner === p.color) states.push('win');
    cell.className = states.join(' ');
    const label = [sq, p && colourName(p.color)+' '+names[p.type], r.check === sq && 'check',
      m && (m.captured ? 'capture' : 'legal move')].filter(Boolean).join(', ');
    cell.setAttribute('aria-label',label);
    cell.setAttribute('aria-pressed',String(sq === selected));
  }
  army.querySelector('.lift')?.classList.remove('lift');
  if (selected) figureAt(selected)?.classList.add('lift');
  drawPaths(options);
  badge.hidden = (!!game.ticket && game.state !== 'link') || !!selected;
}

function pick(sq) {
  selected = sq;
  clearTimeout(preview);
  if (selected && !game.online) preview = setTimeout(() => { if (!game.online && !pointer) pick(null); }, 4200);
  markBoard();
}
function returnDragged() {
  if (pointer?.man) {
    const [x,y] = coords(pointer.from);
    Object.assign(pointer.man.style,{left:x*12.5+'%',top:y*12.5+'%'});
    pointer.man.classList.remove('drag');
  }
  board.classList.remove('dragging');
  board.querySelector('.target')?.classList.remove('target');
  pointer = null;
}
function playMove(move, dropped = false) {
  if (!canUse()) return;
  if (dropped) heldDrop = move.lan;
  pick(null);
  if (!game.submit('move', move.lan)) {
    heldDrop = null;
    markBoard();
  }
}
function land(sq, dropped = false) {
  const legal = candidates(sq);
  if (!canUse() || !legal.length) { pick(null); return; }
  if (legal[0].promotion) {
    openChoice('promotion', ['q','r','b','n'].map(type => ({
      name:'Promote to '+names[type], html:shape(type,game.colour),
      action:() => playMove(legal.find(m => m.promotion === type),dropped)
    })));
  } else playMove(legal[0],dropped);
}
function activate(sq) {
  if (dialog) return;
  if (selected && candidates(sq).length) land(sq);
  else pick(sq !== selected && canPick(sq) ? sq : null);
}

board.addEventListener('pointerdown', e => {
  if (dialog || pointer || !e.isPrimary || e.button !== 0) return;
  const sq = squareAt(e.clientX,e.clientY);
  if (!sq) return;
  e.preventDefault();
  const old = selected;
  const own = canPick(sq);
  if (own) pick(sq);
  else if (!old) return;
  board.setPointerCapture(e.pointerId);
  pointer = {id:e.pointerId, startX:e.clientX,startY:e.clientY, from:sq, old,
    man:own && canUse() ? figureAt(sq) : null, touch:e.pointerType === 'touch', dragging:false};
});
board.addEventListener('pointermove', e => {
  const p = pointer;
  if (!p?.man || p.id !== e.pointerId) return;
  if (!p.dragging && Math.hypot(e.clientX-p.startX,e.clientY-p.startY) < (p.touch ? 10 : 6)) return;
  p.dragging = true;
  p.man.getAnimations().forEach(a => a.cancel());
  p.man.classList.add('drag');
  board.classList.add('dragging');
  const box = board.getBoundingClientRect();
  const offset = p.touch ? Math.min(19,box.width/28) : 0;
  p.man.style.left = (e.clientX-box.left-box.width/16)+'px';
  p.man.style.top = (e.clientY-box.top-box.height/16-offset)+'px';
  const sq = squareAt(e.clientX,e.clientY);
  if (p.over !== sq) {
    if (p.over) cellFor(p.over).classList.remove('target');
    p.over = sq;
    if (sq && candidates(sq).length) cellFor(sq).classList.add('target');
  }
});
board.addEventListener('pointerup', e => {
  const p = pointer;
  if (!p || e.pointerId !== p.id) return;
  e.preventDefault();
  const sq = squareAt(e.clientX,e.clientY);
  returnDragged();
  if (p.dragging || (p.man && sq !== p.from)) {
    if (sq && candidates(sq).length) land(sq,true);
    else pick(p.from);
  } else if (sq === p.from && canPick(p.from)) {
    pick(p.old === sq ? null : sq);
  } else if (sq && sq === p.from) activate(sq);
  else pick(null);
});
for (const type of ['pointercancel','lostpointercapture']) {
  board.addEventListener(type,e => { if (pointer?.id === e.pointerId) returnDragged(); });
}
board.addEventListener('contextmenu', e => e.preventDefault());
board.addEventListener('click', e => {
  // Screen readers and keyboard activation send a click without a pointer.
  if (!e.pointerType && !e.sourceCapabilities?.firesTouchEvents && e.detail === 0 && e.target.dataset.sq) activate(e.target.dataset.sq);
});
board.addEventListener('keydown', e => {
  const i = cells.indexOf(e.target);
  const delta = {ArrowRight:1,ArrowLeft:-1,ArrowDown:8,ArrowUp:-8}[e.key];
  if (!delta || i < 0) return;
  e.preventDefault();
  if ((Math.abs(delta)===1 && Math.floor(i/8)!==Math.floor((i+delta)/8)) || !cells[i+delta]) return;
  cells[i].tabIndex=-1;
  cells[i+delta].tabIndex=0;
  cells[i+delta].focus({preventScroll:true});
});
function closeChoice() {
  if (!dialog) return;
  dialog = null;
  shade.hidden = true;
  board.inert = false;
  if (focusBefore && document.contains(focusBefore) && focusBefore !== document.body) {
    focusBefore.focus({preventScroll:true});
  }
  choice.replaceChildren();
}
function openChoice(kind, options) {
  closeChoice();
  returnDragged();
  focusBefore = document.activeElement;
  dialog = kind;
  board.inert = true;
  choice.setAttribute('aria-label',kind);
  for (const item of options) {
    const node = document.createElement('button');
    node.className = 'option';
    node.setAttribute('aria-label',item.name);
    node.innerHTML = item.html;
    node.addEventListener('click', () => {
      closeChoice();
      item.action();
    });
    choice.append(node);
  }
  shade.hidden = false;
  if (focusBefore?.matches(':focus-visible')) choice.querySelector('button').focus({preventScroll:true});
}
// A tap on the last rank may synthesize a click after the promotion panel opens.
shade.addEventListener('pointerdown', e => {
  if (e.target === shade && e.isPrimary && e.button === 0) {
    e.preventDefault();
    closeChoice();
  }
});
document.addEventListener('keydown',e => {
  if (e.key === 'Escape') {
    if (dialog) closeChoice();
    else { returnDragged(); pick(null); }
  }
  if (e.key === 'Tab' && dialog) {
    const buttons = [...choice.querySelectorAll('button')];
    const i = buttons.indexOf(document.activeElement);
    e.preventDefault();
    buttons[i < 0 ? 0 : (i+buttons.length+(e.shiftKey ? -1 : 1)) % buttons.length].focus();
  }
});
const topbar = el('topbar'), verdict = el('verdict'), confetti = el('confetti');
let burstFrame;
function stopCelebration() {
  if (confetti.hidden) return;
  cancelAnimationFrame(burstFrame);
  confetti.hidden = true;
  confetti.width = confetti.height = 1;
}

// Paper flies behind the board. On phones, launch in the space above it.
function celebrate() {
  if (reduced.matches) return;
  const ctx = confetti.getContext('2d');
  if (!ctx) return;
  confetti.hidden = false;
  const w = confetti.clientWidth, h = confetti.clientHeight;
  const scale = Math.min(devicePixelRatio, 2, 2000/Math.max(w,h));
  confetti.width = Math.ceil(w*scale);
  confetti.height = Math.ceil(h*scale);
  ctx.scale(scale,scale);
  const frame = table.getBoundingClientRect();
  const narrow = frame.left < w*.12;
  const origin = narrow ? frame.top - 3 : h*.74;
  const size = Math.max(6,Math.min(12,Math.min(w,h)/65));
  const colours = ['#ffd366','#fff2bc','#57e5a0','#63d8ff','#ff846f','#e7a1fa'];
  const paper = [];
  for (const side of [-1,1]) {
    const count = Math.min(92,Math.max(32,Math.round(w/13)));
    for (let i=0; i<count; i++) {
      paper.push({
        side, delay:Math.random()*.19, peak:.53+Math.random()*.35,
        rise:origin*(.47+Math.random()*.63), reach:w*(.07+Math.random()*.38),
        spin:5+Math.random()*12, angle:Math.random()*Math.PI,
        length:size*(.7+Math.random()*.75), colour:colours[i%colours.length]
      });
    }
  }
  const start = performance.now();
  function flight(now) {
    const elapsed = (now-start)/1000;
    if (elapsed >= 2.05 || reduced.matches) return stopCelebration();
    ctx.clearRect(0,0,w,h);
    ctx.globalAlpha = Math.min(1,(2.05-elapsed)*2.6);
    for (const p of paper) {
      const time = elapsed-p.delay;
      if (time < 0) continue;
      const phase = time/p.peak;
      const y = origin - p.rise*phase*(2-phase);
      const angle = p.angle+p.spin*time;
      const distance = p.reach*(1-Math.exp(-2.3*time)) + size*Math.sin(angle*.52);
      ctx.save();
      ctx.translate(p.side < 0 ? distance : w-distance,y);
      ctx.rotate(angle);
      ctx.scale(1,.18+.82*Math.abs(Math.cos(angle*.87)));
      ctx.fillStyle = p.colour;
      ctx.fillRect(-p.length/2,-p.length*.27,p.length,p.length*.54);
      ctx.restore();
    }
    // Keep the message and the rematch button clear throughout the burst.
    const box = topbar.getBoundingClientRect();
    ctx.clearRect(box.left-10,0,box.width+20,box.bottom+6);
    burstFrame = requestAnimationFrame(flight);
  }
  burstFrame = requestAnimationFrame(flight);
}

rematch.addEventListener('click',() => game.requestRematch());
function showHeader(t) {
  const over = t.round.outcome;
  const paused = t.ticket && t.state !== 'link' && (!t.online || t.slow);
  const mate = over?.reason === 'mate';
  const won = mate && over.winner === t.colour;
  topbar.hidden = !over && !paused;
  topbar.classList.toggle('mate',mate);
  verdict.hidden = !mate;
  verdict.classList.toggle('won',won);
  verdict.textContent = mate ? (won ? 'You Win!' : colourName(over.winner)+' Wins!') : '';
  if (!won) stopCelebration();
  el('paused').toggleAttribute('hidden',!paused);
  result.hidden = rematch.hidden = !over;
  if (!over) return;
  const colour = over.winner;
  result.innerHTML = colour ?
    '<div class="medal '+(colour === 'w'?'light':'')+'">'+shape('k',colour)+'</div>'+icon('cup') :
    icon('tie');
  rematch.disabled = t.asked;
  rematch.classList.toggle('invited',t.theyAsked);
  rematch.setAttribute('aria-pressed',String(t.asked));
  rematch.setAttribute('aria-label',t.asked ? 'Waiting for the other player' :
    t.theyAsked ? 'Accept rematch' : 'Request a rematch');
  el('refreshMark').setAttribute('href',t.asked ? '#ok' : '#refresh');
}
function render(t,effect) {
  game = t;
  const r = t.round;
  if (effect === 'remote') ding();
  const fresh = r !== lastRound || priorPly !== r.ply || lastFacing !== t.colour;
  if (fresh || r.outcome || t.slow) {
    closeChoice();
    returnDragged();
    selected = null;
    clearTimeout(preview);
  }
  if (fresh || r.outcome) {
    drawArmy(fresh && lastRound === r && (effect === 'move' || effect === 'remote') ? r.last : null);
    heldDrop = null;
  }
  lastRound = r;
  priorPly = r.ply;
  lastFacing = t.colour;
  table.dataset.state = r.outcome ? 'over' : t.slow && t.state !== 'link' ? 'offline' : t.state;
  if (t.online && !t.slow) table.dataset.turn = t.colour === r.turn ? 'me' : 'them';
  else delete table.dataset.turn;
  el('finding').setAttribute('href', t.state === 'missing' ? '#lock' :
    t.state === 'offline' ? '#off' : t.state === 'link' ? '#person' : '#search');
  showHeader(t);
  // Only the live mating move celebrates. Votes and restored games redraw quietly.
  if (fresh && effect === 'move' && r.outcome?.reason === 'mate' && r.outcome.winner === t.colour) celebrate();
  markBoard();
  const status = t.state === 'missing' ? 'Open this match in the original browser.' :
    t.state === 'link' ? 'Connecting to your opponent' :
    r.outcome ? (verdict.textContent || (r.outcome.winner ? colourName(r.outcome.winner)+' wins.' : 'Draw.'))+
      (t.asked ? ' Rematch requested.' : t.theyAsked ? ' Your opponent would like a rematch.' : '') :
    t.slow || t.state === 'offline' ? 'Reconnecting' :
    !t.online ? 'Looking for an opponent' :
    'You play '+colourName(t.colour)+'. '+colourName(r.turn)+' to move.'+(r.check ? ' Check.' : '');
  el('status').setAttribute('aria-label',status);
}

window.addEventListener('blur',returnDragged);
window.addEventListener('resize',returnDragged);
window.addEventListener('resize',stopCelebration);
surface();
new Table(render);
