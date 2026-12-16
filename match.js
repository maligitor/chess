'use strict';

// The URL sets the public waiting area. A fork of the site has a separate pool.
function poolName() {
  const url = location.host.toLowerCase() + location.pathname.replace(/\/?(index\.html)?$/i, '/');
  let id = 2166136261;
  for (const ch of url) id = Math.imul(id ^ ch.charCodeAt(0), 16777619);
  return 'chess-timber-v1-' + (id >>> 0).toString(36);
}
function token() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
}
const pause = (base, spread) => base + Math.floor(Math.random() * spread);

class Pairing {
  constructor(events) {
    this.events = events;
    this.pool = poolName();
    this.failures = 0;
    this.held = false;
    this.active = false;
    this.sleeping = false;
    this.channel = null;
    this.watch = setInterval(() => this.heartbeat(), 2300);
    window.addEventListener('pagehide', () => {
      this.sleeping = true;
      if (this.active) this.send({type:'bye'});
      this.reset();
    });
    window.addEventListener('pageshow', e => {
      if (e.persisted) {
        this.sleeping = false;
        this.search();
      }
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
    this.reset();
    this.failures = 0;
    this.events.wait('search');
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
    const room = this.pool + (this.failures > 1 && this.failures % 3 === 2 ? '-overflow' : '');
    const name = guest ? this.pool + '-seat-' + token() : room;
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
          const c = p.connect(room, {serialization:'json', reliable:true, label:'chess-v1'});
          this.invite(c, false);
        } catch { this.retry(); }
      } else if (room !== this.pool) {
        // An unreachable waiter must not strand a third player in a separate pool.
        this.expiry = setTimeout(() => {
          if (current() && !this.held) this.retry();
        }, pause(6500,2000));
      }
    });
    p.on('call', call => call.close());
    p.on('connection', c => {
      if (!current() || guest || this.held || c.label !== 'chess-v1' ||
          c.serialization !== 'json' || !c.peer.startsWith(this.pool + '-seat-')) {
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
        const white = (crypto.getRandomValues(new Uint8Array(1))[0] & 1) === 0;
        c.send({type:'begin', white});
        this.join(white);
      } else if (!host && msg.type === 'begin' && typeof msg.white === 'boolean') {
        this.join(!msg.white);
      }
    });
  }

  join(white) {
    clearTimeout(this.expiry);
    clearTimeout(this.timer);
    this.active = true;
    this.held = false;
    this.lastHeard = Date.now();
    this.slow = false;
    // PeerJS keeps the data connection when we release the waiting ID.
    // Other pairs can now use it, even during our game and rematches.
    if (this.peer && !this.peer.disconnected) this.peer.disconnect();
    this.events.join(this.host, white ? 'w' : 'b');
  }

  read(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'bye') return this.lost();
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
    if (gap > 17500 && this.slow) return this.lost();
    if (gap > 7000 && !this.slow) {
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
  // pair on the same device. No cross-site messages or saved game data.
  stopLocal() {
    clearInterval(this.beacon);
    this.channel?.close();
    this.channel = this.partner = null;
  }
  localPost(kind, to, body) {
    this.channel.postMessage({kind, to, from:this.tab, body});
  }
  localFallback() {
    if (this.channel || !window.BroadcastChannel) return;
    try { this.channel = new BroadcastChannel(this.pool); } catch { return; }
    this.tab = token();
    this.channel.onmessage = ({data:m}) => {
      if (!m || !this.channel || (m.to && m.to !== this.tab)) return;
      if (this.active) {
        if (m.from === this.partner && m.kind === 'play') this.read(m.body);
        return;
      }
      if (m.kind === 'hello' && !this.partner && m.from < this.tab) {
        this.chooseTab(m.from, true);
        this.localPost('ask', m.from);
      } else if (m.kind === 'ask' && !this.partner) {
        this.chooseTab(m.from, false);
        this.localPost('yes', m.from);
      } else if (m.from === this.partner && m.kind === 'yes' && this.host) {
        const white = !!(crypto.getRandomValues(new Uint8Array(1))[0] & 1);
        this.localPost('start', m.from, white);
        this.join(white);
      } else if (m.from === this.partner && m.kind === 'start' && !this.host) {
        this.join(!m.body);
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

// One player serializes simultaneous actions (e.g. a move and a draw offer).
// Only the player who submitted a request may have it applied on their behalf.
class Table {
  constructor(view) {
    this.view = view;
    this.net = new Pairing({
      wait: state => this.wait(state),
      join: (host, colour) => {
        this.host = host;
        this.colour = colour;
        this.slow = false;
        this.start(1);
      },
      slow: slow => { this.slow = slow; this.render(); },
      receive: msg => this.receive(msg)
    });
    this.net.search();
  }

  wait(state) {
    clearTimeout(this.rematch);
    if (this.online || !this.round) this.round = new Round();
    this.online = false;
    this.colour = 'w';
    this.pending = null;
    this.slow = false;
    this.state = state;
    this.render();
  }

  start(number) {
    clearTimeout(this.rematch);
    if (number > 1) this.colour = other(this.colour);
    this.online = true;
    this.number = number;
    this.pending = null;
    this.serial = 0;
    this.round = new Round();
    this.state = 'play';
    this.render('start');
  }

  render(effect) { this.view(this, effect); }

  submit(kind, move = '') {
    if (!this.online || this.slow || this.pending || this.round.outcome) return false;
    const action = {kind, move, ply:this.round.ply};
    if (this.host) return this.commit(this.colour, action);
    this.pending = action;
    if (!this.net.send({type:'try', round:this.number, action})) return false;
    this.render('pending');
    return true;
  }

  commit(side, action) {
    if (!this.round.apply(side, action)) return false;
    const packet = {type:'done', round:this.number, serial:++this.serial, side,
      action, fen:this.round.fen};
    if (!this.net.send(packet)) return false;
    this.updated(action.kind);
    return true;
  }

  updated(effect) {
    if (this.round.outcome) {
      this.state = 'over';
      this.deadline = Date.now() + 10000;
      if (this.host) {
        this.rematch = setTimeout(() => {
          if (this.slow) return this.net.lost();
          if (this.online && this.net.send({type:'again', round:this.number})) this.start(this.number+1);
        }, 10000);
      }
    }
    this.render(effect);
  }

  receive(msg) {
    if (!this.online || msg.round !== this.number) return;
    if (this.host) {
      if (msg.type !== 'try') return;
      const a = msg.action;
      const valid = a && typeof a.kind === 'string' && a.kind.length < 10 &&
        typeof a.move === 'string' && a.move.length <= 5 && Number.isInteger(a.ply);
      if (!valid || !this.commit(other(this.colour), {kind:a.kind, move:a.move, ply:a.ply})) {
        this.net.send({type:'no', round:this.number});
      }
      return;
    }
    if (msg.type === 'again' && this.round.outcome) {
      this.start(this.number+1);
    } else if (msg.type === 'no') {
      this.pending = null;
      this.render('reject');
    } else if (msg.type === 'done' && msg.serial === this.serial + 1) {
      const a = msg.action;
      if (msg.side === this.colour) {
        const p = this.pending;
        if (!p || !a || a.kind !== p.kind || a.ply !== p.ply || a.move !== p.move) return this.net.lost();
        this.pending = null;
      }
      if (!this.round.apply(msg.side,a) || msg.fen !== this.round.fen) return this.net.lost();
      this.serial++;
      this.updated(a.kind);
    }
  }
}
