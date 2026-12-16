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
let game, selected, pointer, dialog, claiming = false;
let lastRound, priorPly, lastFacing, focusBefore;
let priorOffer = false, countFrame, preview, heldDrop;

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
function moves() { return claiming ? game.round.claimMoves : game.round.legal; }
function canUse() {
  return game.online && game.state === 'play' && !game.pending && !game.slow && !dialog && game.colour === game.round.turn;
}
function canPick(sq) {
  return sq && pieceAt(sq)?.color === game.colour && (canUse() || !game.online);
}
function candidates(sq) { return moves().filter(m => m.from === selected && m.to === sq); }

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
  const options = new Map(moves().filter(m => m.from === selected).map(m => [m.to,m]));
  for (const [i,cell] of cells.entries()) {
    const sq = sideOf(game.colour === 'w' ? i : 63-i);
    cell.dataset.sq = sq;
    const p = pieceAt(sq);
    const m = options.get(sq);
    const states = ['cell'];
    if (p?.color === game.colour && (canUse() || !game.online)) states.push('own');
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
  badge.hidden = (game.online && !game.slow) || (!game.online && !!selected);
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
  const kind = claiming ? 'claim' : 'move';
  if (dropped && kind === 'move') heldDrop = move.lan;
  claiming = false;
  pick(null);
  if (!game.submit(kind, move.lan)) {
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
  el('actions').inert = false;
  if (focusBefore && document.contains(focusBefore) && focusBefore !== document.body) {
    focusBefore.focus({preventScroll:true});
  }
  choice.replaceChildren();
}
function openChoice(kind, options, symbol) {
  closeChoice();
  returnDragged();
  focusBefore = document.activeElement;
  dialog = kind;
  board.inert = true;
  el('actions').inert = true;
  choice.setAttribute('aria-label',kind);
  if (symbol) choice.innerHTML = icon(symbol);
  for (const item of options) {
    const node = document.createElement('button');
    node.className = 'option '+(item.cls || '');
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
function confirmChoice(kind, symbol, onYes, onNo = () => {}) {
  openChoice(kind,[
    {name:'Cancel',cls:'cancel',html:icon('cancel'),action:onNo},
    {name:kind,cls:'confirm',html:icon('ok'),action:onYes}
  ],symbol);
}
function cancelChoice() {
  if (dialog === 'Accept draw') choice.querySelector('.cancel').click();
  else closeChoice();
}
shade.addEventListener('click', e => { if (e.target === shade) cancelChoice(); });
document.addEventListener('keydown',e => {
  if (e.key === 'Escape') {
    if (dialog) cancelChoice();
    else { claiming = false; returnDragged(); pick(null); tools(); }
  }
  if (e.key === 'Tab' && dialog) {
    const buttons = [...choice.querySelectorAll('button')];
    const i = buttons.indexOf(document.activeElement);
    e.preventDefault();
    buttons[i < 0 ? 0 : (i+buttons.length+(e.shiftKey ? -1 : 1)) % buttons.length].focus();
  }
});
function mayClaim() {
  return game.round.turn === game.colour && (game.round.claimNow || game.round.claimMoves.length > 0);
}
function tools() {
  const r = game.round;
  el('actions').hidden = !game.online || !!r.outcome || game.slow;
  const draw = el('draw');
  draw.disabled = !!game.pending || (!mayClaim() && (r.ply < 2 || !!r.offer || r.lastOffer === r.ply));
  draw.classList.toggle('can-claim',mayClaim());
  draw.classList.toggle('on',claiming);
  draw.setAttribute('aria-label',claiming ? 'Cancel draw claim' : mayClaim() ? 'Claim draw' : 'Offer a draw');
  el('give').disabled = !!game.pending;
}
el('give').addEventListener('click', () => {
  if (!dialog && game.online) confirmChoice('Resign','flag',()=>game.submit('resign'));
});
el('draw').addEventListener('click', () => {
  if (dialog || !game.online) return;
  if (claiming) {
    claiming = false;
    pick(null);
    tools();
  } else if (mayClaim()) {
    if (game.round.claimNow) confirmChoice('Claim draw','tie',()=>game.submit('claim'));
    else {
      claiming = true;
      const first = game.round.claimMoves[0];
      pick(first.from);
      tools();
    }
  } else confirmChoice('Offer a draw','tie',()=>game.submit('offer'));
});
// Find an empty spot close to centre, giving priority to the kings and last move.
function positionResult() {
  if (result.hidden || !game.round.outcome) return;
  const unit = board.getBoundingClientRect().width / 8;
  const w = result.offsetWidth / (unit*2), h = result.offsetHeight / (unit*2);
  const obstacles = game.round.pieces.map(p => {
    const [x,y] = coords(p.square);
    return {x:x+.5, y:y+.5, cost:p.type==='k' ? 1000 : p.square===game.round.last?.to ? 100 : 10};
  });
  let best = Infinity, bx = 4, by = 4;
  for (let cy=.5;cy<=7.5;cy+=.5) for (let cx=.5;cx<=7.5;cx+=.5) {
    if (Math.min(cx,8-cx) < w+.1 || Math.min(cy,8-cy) < h+.1) continue;
    let cost = (cx-4)**2 + (cy-4)**2;
    for (const p of obstacles) {
      if (Math.abs(cx-p.x) < w+.43 && Math.abs(cy-p.y) < h+.48) cost += p.cost;
    }
    if (cost < best) { best = cost; bx = cx; by = cy; }
  }
  result.style.left = (3.25+bx*93.5/8)+'%';
  result.style.top = (3.25+by*93.5/8)+'%';
}
function outcome() {
  const r = game.round;
  const colour = r.outcome.winner;
  result.innerHTML = (colour ?
    '<div class="medal '+(colour === 'w'?'light':'')+'">'+shape('k',colour)+'</div>'+icon('cup') :
    icon('tie')) +
    '<svg class="ring" viewBox="0 0 48 48" fill="none" stroke-width="5">'+
    '<circle cx="24" cy="24" r="20" stroke="#ffffff35"/>'+
    '<circle id="remaining" cx="24" cy="24" r="20" pathLength="100" stroke="#fff7d8" stroke-linecap="round" stroke-dasharray="100"/></svg>';
  result.hidden = false;
  positionResult();
  const ring = el('remaining');
  const tick = () => {
    const n = Math.min(100,Math.max(0,(game.deadline-Date.now())/100));
    ring.setAttribute('stroke-dashoffset',String(100-n));
    if (n > 0) countFrame = requestAnimationFrame(tick);
  };
  tick();
}
function render(t,effect) {
  game = t;
  const r = t.round;
  const fresh = r !== lastRound || priorPly !== r.ply || lastFacing !== t.colour;
  if (fresh || r.outcome || t.slow || effect === 'reject') {
    closeChoice();
    returnDragged();
    selected = null;
    claiming = false;
    clearTimeout(preview);
  }
  if (fresh || effect === 'reject' || r.outcome) {
    drawArmy(fresh && lastRound === r && effect === 'move' ? r.last : null);
    heldDrop = null;
  }
  // Keep a dropped piece where the player put it while its move is acknowledged.
  if (t.pending?.kind === 'move') {
    const from = t.pending.move.slice(0,2), to = t.pending.move.slice(2,4);
    const node = figureAt(from);
    if (node && heldDrop) {
      const [x,y] = coords(to);
      Object.assign(node.style,{left:x*12.5+'%',top:y*12.5+'%',zIndex:3});
      const taken = figureAt(to);
      if (taken) taken.hidden = true;
    }
  }
  lastRound = r;
  priorPly = r.ply;
  lastFacing = t.colour;
  table.dataset.state = t.slow ? 'offline' : t.state;
  if (t.online) table.dataset.turn = t.colour === r.turn ? 'me' : 'them';
  else delete table.dataset.turn;
  el('finding').setAttribute('href', t.slow || t.state === 'offline' ? '#off' : t.state === 'link' ? '#person' : '#search');
  cancelAnimationFrame(countFrame);
  result.hidden = true;
  if (r.outcome) outcome();
  const offer = r.offer === other(t.colour) && !t.slow;
  if (offer && !priorOffer) {
    confirmChoice('Accept draw','tie',()=>t.submit('accept'),()=>t.submit('decline'));
  }
  priorOffer = offer;
  tools();
  markBoard();
  const status = t.slow || t.state === 'offline' ? 'Reconnecting' :
    !t.online ? 'Looking for an opponent' :
    r.outcome ? (r.outcome.winner ? colourName(r.outcome.winner)+' wins' : 'Draw')+'. Rematch in ten seconds.' :
    'You play '+colourName(t.colour)+'. '+colourName(r.turn)+' to move.'+(r.check ? ' Check.' : '');
  el('status').setAttribute('aria-label',status);
}

window.addEventListener('blur',returnDragged);
window.addEventListener('resize',() => { returnDragged(); positionResult(); });
surface();
new Table(render);
