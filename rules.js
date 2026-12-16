'use strict';

// chess.js supplies legal moves. The round tracks claims, offers and automatic endings separately.
const other = side => side === 'w' ? 'b' : 'w';
const keyOf = fen => fen.split(' ', 4).join(' ');
const clockOf = fen => Number(fen.split(' ')[4]);
const mateExists = (fen, side) => typeof matePotential === 'function' ? matePotential(fen,side) : null;

class Round {
  constructor(fen) {
    this.chess = new Chess(fen);
    this.counts = new Map();
    this.ply = 0;
    this.last = null;
    this.offer = null;
    this.outcome = null;
    this.refresh();
  }

  refresh() {
    const c = this.chess;
    this.fen = c.fen(); // Includes an en passant square only if a legal capture exists.
    const key = keyOf(this.fen);
    const times = (this.counts.get(key) || 0) + 1;
    this.counts.set(key, times);
    this.turn = c.turn();
    this.pieces = c.board().flat().filter(Boolean);
    this.check = c.isCheck() ? this.pieces.find(p => p.type === 'k' && p.color === this.turn).square : null;
    this.legal = c.moves({verbose:true});
    this.claimNow = times >= 3 || clockOf(this.fen) >= 100;
    this.claimMoves = this.legal.filter(m => clockOf(m.after) >= 100 || (this.counts.get(keyOf(m.after)) || 0) >= 2);
    if (!this.legal.length) {
      this.finish(this.check ? 'mate' : 'stalemate', this.check ? other(this.turn) : null);
    } else if (c.isInsufficientMaterial() || this.dead()) {
      this.finish('dead');
    } else if (times >= 5) {
      this.finish('fivefold');
    } else if (clockOf(this.fen) >= 150) {
      this.finish('seventy-five');
    }
  }

  dead() {
    // Use full helpmate analysis, including locked positions with major pieces.
    // Some older browsers block WebAssembly, so keep the elementary proofs too.
    const possible = mateExists(this.fen);
    if (possible !== null) return !possible;
    return lockedPawns(this.pieces, this.legal) || forcedDead(this.legal);
  }

  finish(reason, winner = null) {
    this.offer = null;
    this.outcome = { reason, winner };
    return true;
  }

  // Both boards validate the same action independently. Never accept a remote FEN.
  apply(side, action) {
    if (this.outcome || !['w','b'].includes(side) || !action || action.ply !== this.ply) return false;
    switch (action.kind) {
      case 'move': {
        if (side !== this.turn) return false;
        const move = this.legal.find(m => m.lan === action.move);
        if (!move) return false;
        this.last = this.chess.move(move);
        this.ply++;
        if (this.offer !== side) this.offer = null;
        this.refresh();
        return true;
      }
      case 'claim':
        if (this.turn !== side) return false;
        if (action.move ? !this.claimMoves.some(m => m.lan === action.move) : !this.claimNow) return false;
        return this.finish('claim');
      case 'offer':
        if (this.ply < 2 || this.offer || this.lastOffer === this.ply) return false;
        this.offer = side;
        this.lastOffer = this.ply;
        return true;
      case 'accept':
        return this.offer === other(side) && this.finish('agreed');
      case 'decline':
        if (this.offer !== other(side)) return false;
        this.offer = null;
        return true;
      case 'resign': {
        const opponent = other(side);
        const canWin = mateExists(this.fen, opponent) ?? possibleMaterial(this.pieces, opponent);
        return this.finish('resigned', canWin ? opponent : null);
      }
      default: return false;
    }
  }
}

function possibleMaterial(pieces, side) {
  const own = pieces.filter(p => p.color === side && p.type !== 'k');
  if (!own.length) return false;
  if (own.some(p => 'prq'.includes(p.type))) return true;
  if (own.some(p => p.type === 'n')) {
    return own.length > 1 || pieces.some(p => p.color !== side && !'kq'.includes(p.type));
  }
  const colours = new Set(pieces.filter(p => p.type === 'b').map(p =>
    (p.square.charCodeAt(0) + Number(p.square[1])) % 2));
  return colours.size > 1 || pieces.some(p => p.type === 'p' || p.type === 'n');
}

// Prove a sealed pawn ending dead. Test both kings with the other king removed,
// so we overestimate where they can go. If even then no pawn can be taken,
// and no pawn can move or capture, there is no way to give a future check.
function lockedPawns(pieces, moves) {
  if (pieces.some(p => !'kp'.includes(p.type)) || moves.some(m => m.piece !== 'k' || m.captured)) return false;
  const xy = p => (Number(p.square[1]) - 1) * 8 + p.square.charCodeAt(0) - 97;
  const pawns = new Map(pieces.filter(p => p.type === 'p').map(p => [xy(p), p.color]));
  if (!pawns.size) return true;
  const attacked = {w:new Set(), b:new Set()};
  for (const [i, side] of pawns) {
    const forward = i + (side === 'w' ? 8 : -8);
    if (!pawns.has(forward)) return false;
    for (const dx of [-1,1]) {
      if ((i % 8) + dx < 0 || (i % 8) + dx > 7) continue;
      const to = forward + dx;
      if (pawns.get(to) === other(side)) return false;
      attacked[side].add(to);
    }
  }
  for (const king of pieces.filter(p => p.type === 'k')) {
    const enemy = other(king.color);
    const reach = new Set([xy(king)]);
    for (const from of reach) {
      for (const dx of [-1,0,1]) for (const dy of [-8,0,8]) {
        const to = from + dx + dy;
        if (to < 0 || to > 63 || from % 8 + dx < 0 || from % 8 + dx > 7 || attacked[enemy].has(to)) continue;
        if (pawns.get(to) === enemy) return false;
        if (!pawns.has(to)) reach.add(to);
      }
    }
  }
  return true;
}

// Also catch positions where every legal sequence is forced into a dead ending.
// A branch outside this small proof budget leaves play running, never a guessed draw.
function forcedDead(moves, depth = 0, budget = {left:16}) {
  if (moves.length > 3 || depth >= 6) return false;
  for (const m of moves) {
    if (--budget.left < 0 || m.san.endsWith('#')) return false;
    const next = new Chess(m.after);
    if (next.isInsufficientMaterial()) continue;
    const replies = next.moves({verbose:true});
    if (!replies.length) {
      if (next.isCheck()) return false;
    } else if (!lockedPawns(next.board().flat().filter(Boolean), replies) && !forcedDead(replies, depth + 1, budget)) {
      return false;
    }
  }
  return true;
}
