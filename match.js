'use strict';

// The URL sets the public waiting area. A fork of the site has a separate pool.
function poolName() {
  const url = location.host.toLowerCase() + location.pathname.replace(/\/?(index\.html)?$/i, '/');
  let id = 2166136261;
  for (const ch of url) id = Math.imul(id ^ ch.charCodeAt(0), 16777619);
  return 'chess-timber-v2-' + (id >>> 0).toString(36);
}
function token() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
}
const pause = (base, spread) => base + Math.floor(Math.random() * spread);

class Pairing {
  constructor(events) {
    this.events = events;
    this.pool = poolName();
    this.binding = null;
    this.failures = 0;
    this.held = false;
    this.active = false;
    this.sleeping = false;
    this.channel = null;
    this.watch = setInterval(() => this.heartbeat(), 2300);
    window.addEventListener('pagehide', () => {
      this.sleeping = true;
      if (this.active) this.send({type:'pause'});
      this.reset();
    });
    window.addEventListener('pageshow', e => {
      if (e.persisted) {
        this.sleeping = false;
        this.search();
      }
    });
    window.addEventListener('offline', () => {
      if (!this.sleeping && this.conn) this.search(250);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || this.sleeping) return;
      if (this.active) this.heartbeat();
      else if (!this.held && !this.peer?.open) this.search();
    });
    window.addEventListener('online', () => {
      if (!this.active && !this.held && !this.sleeping) this.search();
    });
  }

  reset() {
    clearTimeout(this.timer);
    clearTimeout(this.expiry);
    this.active = false;
    this.held = false;
    this.closePeer();
    this.stopLocal();
  }

  closePeer() {
    const old = this.peer;
    this.peer = null;
    this.conn = null;
    if (old && !old.destroyed) old.destroy();
  }

  search(ms = 0) {
    if (this.blocked || this.sleeping) return;
    this.reset();
    this.failures = 0;
    this.events.wait(this.binding ? 'paused' : 'search');
    this.timer = setTimeout(() => this.attempt(), ms);
  }

  retry(offline = false) {
    if (this.active || this.sleeping) return;
    clearTimeout(this.expiry);
    clearTimeout(this.timer);
    this.closePeer();
    this.held = false;
    this.failures++;
    if (offline) this.localFallback();
    this.events.wait(offline ? 'offline' : 'search');
    const delay = offline ? pause(Math.min(12000, 900 * 2 ** Math.min(4, this.failures)), 700) : pause(350,850);
    this.timer = setTimeout(() => this.attempt(), delay);
  }

  // The first browser takes a known ID. A visitor who finds it occupied
  // registers a fresh ID and calls the waiting browser. No listing of users.
  attempt(guest = false) {
    if (this.sleeping || this.held || this.active) return;
    this.closePeer();
    clearTimeout(this.expiry);
    if (!window.Peer || !navigator.onLine) return this.retry(true);
    const room = this.binding ? this.privateRoom() : this.pool + (this.failures > 1 && this.failures % 3 === 2 ? '-overflow' : '');
    const name = guest ? this.prefix(true) + token() : room;
    let p;
    try { p = new Peer(name, {secure:true, debug:0}); }
    catch { return this.retry(true); }
    this.peer = p;
    const current = () => this.peer === p && !this.sleeping && !this.active;
    this.expiry = setTimeout(() => { if (current()) this.retry(true); }, 12000);
    p.on('open', () => {
      if (!current()) return;
      clearTimeout(this.expiry);
      this.stopLocal();
      this.events.wait('search');
      if (guest) {
        try {
          const c = p.connect(room, {serialization:'json', reliable:true, label:'chess-v2'});
          this.invite(c, false);
        } catch { this.retry(); }
      } else if (!this.binding && room !== this.pool) {
        // An unreachable waiter must not strand a third player in a separate pool.
        this.expiry = setTimeout(() => {
          if (current() && !this.held) this.retry();
        }, pause(6500,2000));
      }
    });
    p.on('call', call => call.close());
    p.on('connection', c => {
      if (!current() || guest || this.held || c.label !== 'chess-v2' ||
          c.serialization !== 'json' || !c.peer.startsWith(this.prefix(false))) {
        c.close();
        return;
      }
      this.invite(c, true);
    });
    p.on('error', e => {
      if (!current()) return;
      if (!guest && e.type === 'unavailable-id') {
        this.attempt(true);
      } else if (e.type !== 'peer-unavailable' || guest) {
        this.retry(['network','socket-error','socket-closed','server-error','browser-incompatible'].includes(e.type));
      }
    });
    p.on('disconnected', () => {
      // PeerJS can emit disconnected just before its more specific error.
      setTimeout(() => { if (current()) this.retry(true); }, 80);
    });
  }

  // The public URL never includes the rendezvous key or the second, independent
  // key used to recognize a returning caller. Neither can be derived from the ID.
  privateRoom() { return this.pool + '-return-' + this.binding.room; }

  prefix(own) {
    const b = this.binding;
    if (!b) return this.pool + '-seat-';
    return this.pool + '-seat-' + b.pass + (b.host === own ? '-a-' : '-b-');
  }

  welcome() {
    if (this.binding) return {type:'begin', back:true, id:this.binding.id};
    return {type:'begin', id:token().slice(0,24), room:token(), pass:token(),
      first:(crypto.getRandomValues(new Uint8Array(1))[0] & 1) ? 'w' : 'b'};
  }

  invite(c, host) {
    clearTimeout(this.expiry);
    if (!c) return this.retry();
    this.held = true;
    this.conn = c;
    this.host = host;
    this.events.wait('link');
    const current = () => c === this.conn;
    this.expiry = setTimeout(() => { if (current() && !this.active) this.retry(); }, 13000);
    c.on('error', () => { if (current()) this.lost(); });
    c.on('close', () => { if (current()) this.lost(); });
    c.on('open', () => {
      if (current() && !host) c.send({type:'ready'});
    });
    c.on('data', msg => {
      if (!current() || !msg || typeof msg !== 'object') return;
      if (this.active) return this.read(msg);
      if (host && msg.type === 'ready') {
        const hello = this.welcome();
        c.send(hello);
        this.join(hello);
      } else if (!host && msg.type === 'begin') this.join(msg);
    });
  }

  join(hello) {
    if (!hello) return this.retry();
    if (this.binding) {
      if (!hello.back || hello.id !== this.binding.id) return this.retry();
    } else {
      if (!validTicket(hello) || hello.back) return this.retry();
      const {id,room,pass,first} = hello;
      this.binding = {id,room,pass,first,host:this.host};
    }
    clearTimeout(this.expiry);
    clearTimeout(this.timer);
    clearInterval(this.beacon);
    this.active = true;
    this.held = false;
    this.lastHeard = Date.now();
    this.slow = false;
    // PeerJS keeps the data connection when we release the waiting ID.
    // Other pairs can now use it, even during our game and rematches.
    if (this.peer && !this.peer.disconnected) this.peer.disconnect();
    this.events.join(this.binding);
  }

  read(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'pause') return this.lost();
    this.lastHeard = Date.now();
    if (this.slow) {
      this.slow = false;
      this.events.slow(false);
    }
    if (msg.type === 'ping') this.send({type:'pong'});
    else if (msg.type !== 'pong') this.events.receive(msg);
  }

  heartbeat() {
    if (!this.active || this.sleeping) return;
    const gap = Date.now() - this.lastHeard;
    if (gap > 20000 && this.slow) return this.lost();
    if (gap > 8500 && !this.slow) {
      this.slow = true;
      this.events.slow(true);
    }
    this.send({type:'ping'});
  }

  send(msg) {
    if (!this.active) return false;
    try {
      if (this.conn?.open) this.conn.send(msg);
      else if (this.channel) this.localPost('play', this.partner, msg);
      else throw Error();
      return true;
    } catch {
      this.lost();
      return false;
    }
  }

  lost() {
    if (this.sleeping) return;
    if (this.active) this.search(pause(250,550));
    else this.retry();
  }

  // When signaling is unavailable, two tabs of this same site can still
  // pair on the same device. A saved match only listens in its own private room.
  stopLocal() {
    clearInterval(this.beacon);
    this.channel?.close();
    this.channel = this.partner = null;
  }
  localPost(kind, to, body) {
    this.channel.postMessage({kind, to, from:this.tab, seat:this.binding?.host, body});
  }
  localFallback() {
    if (this.channel || !window.BroadcastChannel) return;
    try { this.channel = new BroadcastChannel(this.binding ? this.privateRoom() : this.pool); } catch { return; }
    this.tab = token();
    this.channel.onmessage = ({data:m}) => {
      if (!m || !this.channel || (m.to && m.to !== this.tab)) return;
      if (this.active) {
        if (m.from === this.partner && m.kind === 'play') this.read(m.body);
        return;
      }
      if (this.binding && m.seat === this.binding.host) return;
      if (m.kind === 'hello' && !this.partner && m.from < this.tab) {
        this.chooseTab(m.from, true);
        this.localPost('ask', m.from);
      } else if (m.kind === 'ask' && !this.partner) {
        this.chooseTab(m.from, false);
        this.localPost('yes', m.from);
      } else if (m.from === this.partner && m.kind === 'yes' && this.host) {
        const hello = this.welcome();
        this.localPost('start', m.from, hello);
        this.join(hello);
      } else if (m.from === this.partner && m.kind === 'start' && !this.host) {
        this.join(m.body);
      }
    };
    this.beacon = setInterval(() => {
      if (!this.active && !this.partner) this.localPost('hello');
    }, 600);
    this.localPost('hello');
  }
  chooseTab(id, host) {
    this.closePeer();
    clearTimeout(this.timer);
    clearTimeout(this.expiry);
    this.held = true;
    this.partner = id;
    this.host = host;
    this.expiry = setTimeout(() => this.search(), 3000);
  }
}

// Each browser keeps its seat, the move list and its own rematch decision.
// A separate per-tab record keeps two tabs on the same device distinguishable.
function validTicket(data) {
  const hex = x => typeof x === 'string' && /^[a-f0-9]{32}$/.test(x);
  return data && typeof data.id === 'string' && /^[a-f0-9]{24}$/.test(data.id) &&
    hex(data.room) && hex(data.pass) && ['w','b'].includes(data.first);
}

function saveSeat(pool, record) {
  const key = pool + ':' + record.ticket.id;
  const json = JSON.stringify(record);
  try { sessionStorage.setItem(key,json); } catch {}
  try { localStorage.setItem(key + (record.ticket.host ? ':a' : ':b'),json); } catch {}
}

const legalCode = s => typeof s === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(s);
function loadSeats(pool, id) {
  const key = pool + ':' + id;
  const records = [];
  for (const suffix of ['', ':a', ':b']) {
    try {
      const saved = JSON.parse((suffix ? localStorage : sessionStorage).getItem(key+suffix));
      if (!validTicket(saved?.ticket) || saved.ticket.id !== id ||
          typeof saved.ticket.host !== 'boolean' || !Number.isSafeInteger(saved.number) ||
          saved.number < 1 || !Array.isArray(saved.moves) || saved.moves.length > 20000 ||
          !saved.moves.every(legalCode)) continue;
      records.push(saved);
    } catch {}
  }
  // Prefer this tab's colour. If a tab was restored from an older session,
  // prefer the more recent local checkpoint belonging to that same seat.
  const preferred = records[0]?.ticket.host;
  return records.sort((a,b) => Number(b.ticket.host===preferred)-Number(a.ticket.host===preferred) ||
    b.number-a.number || b.moves.length-a.moves.length || Number(b.asked)-Number(a.asked));
}

// Replay from the initial board. This restores castling rights, en passant,
// promotion choices, move counters and the history used for repetition draws.
function restoreRound(trail) {
  const r = new Round();
  for (const code of trail) {
    const move = r.chess.move({from:code.slice(0,2),to:code.slice(2,4),promotion:code[4]});
    if (move.lan !== code) throw Error('Invalid saved move');
    r.last = move;
    r.ply++;
    if (r.ply === trail.length) r.refresh();
    else {
      const key = keyOf(move.after);
      r.counts.set(key,(r.counts.get(key)||0)+1);
    }
  }
  return r;
}

// A compact comparison of move order in addition to the exact board position.
function sequence(moves) {
  let n = 2166136261;
  for (const move of moves) {
    for (const c of move) n = Math.imul(n ^ c.charCodeAt(0),16777619);
    n = Math.imul(n ^ 255,16777619);
  }
  return n >>> 0;
}

class Table {
  constructor(view) {
    this.view = view;
    this.online = this.slow = this.asked = this.theyAsked = false;
    this.colour = 'w';
    this.round = new Round();
    this.trail = [];
    this.state = 'search';
    this.number = 0;
    this.ticket = null;
    this.net = new Pairing({
      wait: state => this.wait(state),
      join: ticket => this.link(ticket),
      slow: value => {
        this.slow = value;
        this.render();
        if (!value && this.online && this.asked) {
          this.sync();
          this.tryAgain();
        }
      },
      receive: msg => this.receive(msg)
    });
    window.addEventListener('hashchange', () => location.reload());
    if (!location.hash) return this.net.search();
    const match = /^#([a-f0-9]{24})(?:-[1-9]\d*)?$/.exec(location.hash);
    const records = match ? loadSeats(this.net.pool,match[1]) : [];
    for (const record of records) {
      let round;
      try { round = restoreRound(record.moves); } catch { continue; }
      this.net.binding = this.ticket = record.ticket;
      this.number = record.number;
      this.colour = this.seatColour();
      this.round = round;
      this.trail = record.moves;
      this.asked = !!(round.outcome && record.asked);
      this.state = round.outcome ? 'over' : 'play';
      this.save();
      this.net.search();
      return;
    }
    // Never drop a visitor with an unknown saved URL into a stranger's game.
    this.net.blocked = true;
    this.state = 'missing';
    this.render();
  }

  seatColour() {
    return this.ticket.host === (this.number % 2 === 1) ? this.ticket.first : other(this.ticket.first);
  }

  render(effect) { this.view(this,effect); }

  save() {
    const hash = '#' + this.ticket.id + (this.number === 1 ? '' : '-' + this.number);
    saveSeat(this.net.pool,{ticket:this.ticket,number:this.number,moves:this.trail,asked:this.asked});
    if (location.hash !== hash) {
      try { history.replaceState(null,'',hash); } catch {}
    }
  }

  wait(state) {
    clearTimeout(this.handshake);
    this.online = false;
    this.slow = !!this.ticket;
    this.state = this.ticket ? (this.round.outcome ? 'over' : 'play') : state;
    this.render();
  }

  link(ticket) {
    if (!this.ticket) {
      this.ticket = ticket;
      this.number = 1;
      this.colour = this.seatColour();
      this.state = 'link';
      this.save();
    }
    this.slow = true;
    this.online = false;
    this.render();
    clearTimeout(this.handshake);
    this.handshake = setTimeout(() => { if (!this.online) this.net.lost(); },9000);
    this.sync();
  }

  sync() {
    this.net.send({type:'state',round:this.number,ply:this.round.ply,fen:this.round.fen,
      last:this.round.last?.lan || '',sequence:sequence(this.trail),asked:this.asked});
  }

  // A player writes their legal move before sending it. As turns alternate,
  // two interrupted boards can differ by at most one unreceived move.
  advance(side, code) {
    if (!legalCode(code) || !this.round.apply(side,{kind:'move',move:code,ply:this.round.ply})) return false;
    this.trail.push(code);
    if (this.round.outcome) this.state = 'over';
    this.save();
    return true;
  }

  submit(kind, move) {
    if (kind !== 'move' || !this.online || this.slow || this.state !== 'play') return false;
    const ply = this.round.ply;
    if (!this.advance(this.colour,move)) return false;
    this.render('move');
    this.net.send({type:'move',round:this.number,ply,move,fen:this.round.fen});
    return true;
  }

  requestRematch() {
    if (!this.round.outcome || this.asked) return;
    this.asked = true;
    this.save();
    this.render('vote');
    if (this.online && !this.slow) {
      this.net.send({type:'vote',round:this.number});
      this.tryAgain();
    }
  }

  tryAgain() {
    if (!this.online || this.slow || !this.round.outcome || !this.asked || !this.theyAsked) return;
    this.nextRound();
    this.render('start');
    this.sync();
  }

  nextRound() {
    this.number++;
    this.asked = this.theyAsked = false;
    this.colour = this.seatColour();
    this.state = 'play';
    this.round = new Round();
    this.trail = [];
    this.save();
  }

  reconcile(msg) {
    const r = this.round;
    if (!Number.isInteger(msg.ply) || msg.ply < 0 || typeof msg.asked !== 'boolean') return this.net.lost();
    // If delivery of the second vote was interrupted, the other device may
    // already be on the next board. Require our own stored vote to follow it.
    if (msg.round === this.number+1 && r.outcome && this.asked && msg.ply <= 1) {
      this.nextRound();
    }
    if (msg.round !== this.number) return;
    if (msg.ply < this.round.ply) return;
    let added = false;
    if (msg.ply === this.round.ply+1) {
      const legal = this.round.legal.find(m=>m.lan===msg.last);
      if (!legal || legal.after !== msg.fen || sequence([...this.trail,msg.last]) !== msg.sequence ||
          !this.advance(other(this.colour),msg.last)) return this.net.lost();
      added = true;
    }
    if (msg.ply !== this.round.ply || msg.fen !== this.round.fen ||
        msg.sequence !== sequence(this.trail)) return this.net.lost();
    const respond = !this.online || added;
    clearTimeout(this.handshake);
    this.online = true;
    this.slow = false;
    this.state = this.round.outcome ? 'over' : 'play';
    if (this.round.outcome && msg.asked) this.theyAsked = true;
    this.render('sync');
    if (respond) this.sync();
    this.tryAgain();
  }

  receive(msg) {
    if (!this.ticket || !this.net.active) return;
    if (msg.type === 'state') return this.reconcile(msg);
    if (!this.online || msg.round !== this.number) return;
    if (msg.type === 'vote' && this.round.outcome) {
      this.theyAsked = true;
      this.render('vote');
      this.tryAgain();
    } else if (msg.type === 'move' && msg.ply === this.round.ply) {
      const legal = this.round.legal.find(m => m.lan === msg.move);
      if (!legal || legal.after !== msg.fen || !this.advance(other(this.colour),msg.move)) return;
      this.render('remote');
    }
  }
}
