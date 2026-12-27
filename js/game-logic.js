export const OUTER_RING = [
  [4, 2], [4, 3], [4, 4], [3, 4],
  [2, 4], [1, 4], [0, 4], [0, 3],
  [0, 2], [0, 1], [0, 0], [1, 0],
  [2, 0], [3, 0], [4, 0], [4, 1]
];

export const INNER_RING = [
  [3, 1], [2, 1], [1, 1], [1, 2],
  [1, 3], [2, 3], [3, 3], [3, 2]
];

export const CENTER_CELL = [2, 2];

export const SAFE_KEYS = new Set(['4,2', '2,4', '0,2', '2,0', '2,2']);

export const POWER_TILES = {
  '4,4': 'shield',
  '0,0': 'shield',
  '0,4': 'boost',
  '4,0': 'boost'
};

export const PLAYER_DEFS = [
  { id: 0, hex: '#d92b2b', threeColor: 0xd92b2b, outerStart: 0, innerStart: 0 },
  { id: 1, hex: '#1ea34e', threeColor: 0x1ea34e, outerStart: 4, innerStart: 6 },
  { id: 2, hex: '#eab308', threeColor: 0xeab308, outerStart: 8, innerStart: 4 },
  { id: 3, hex: '#2563eb', threeColor: 0x2563eb, outerStart: 12, innerStart: 2 }
];

export function cellKey(r, c) {
  return `${r},${c}`;
}

export function getPlayerCoord(playerId, step) {
  if (step === 24) return CENTER_CELL;
  const def = PLAYER_DEFS[playerId];
  if (step < 16) {
    return OUTER_RING[(def.outerStart + step) % 16];
  }
  const innerIdx = step - 16;
  return INNER_RING[(def.innerStart + innerIdx) % 8];
}

export class ChomalGame {
  constructor({ mode = 'ai', playerCount = 4, captureGate = true, powerTiles = true, random = Math.random }) {
    this.mode = mode;
    this.playerCount = playerCount;
    this.captureGate = captureGate;
    this.powerTiles = powerTiles;
    this.random = random;

    // For 2 players, place them opposite (0 and 2)
    const activeIds = playerCount === 2 ? [0, 2] : playerCount === 3 ? [0, 1, 2] : [0, 1, 2, 3];

    this.players = activeIds.map((id, idx) => ({
      id,
      isAI: mode === 'ai' && idx > 0,
      hasCaptured: false,
      boostNext: false,
      tokens: [0, 1, 2, 3].map((tIdx) => ({
        id: tIdx,
        playerId: id,
        step: 0,
        shield: false
      }))
    }));

    this.turnIdx = Math.floor(this.random() * this.players.length);
    this.phase = 'THROW'; // THROW | MOVE | ANIMATING | WON
    this.currentRoll = 0;
    this.cowrieFaces = [true, false, true, false];
    this.finishOrder = []; // [1st, 2nd, 3rd, ...loser]
    this.winner = null;
  }

  toJSON() {
    return {
      mode: this.mode,
      playerCount: this.playerCount,
      captureGate: this.captureGate,
      powerTiles: this.powerTiles,
      players: this.players.map((p) => ({
        id: p.id,
        isAI: p.isAI,
        hasCaptured: p.hasCaptured,
        boostNext: p.boostNext,
        tokens: p.tokens.map((t) => ({ id: t.id, playerId: t.playerId, step: t.step, shield: t.shield }))
      })),
      turnIdx: this.turnIdx,
      phase: this.phase,
      currentRoll: this.currentRoll,
      cowrieFaces: [...this.cowrieFaces],
      finishOrder: this.finishOrder.map((p) => p.id),
      winner: this.winner ? this.winner.id : null
    };
  }

  static fromJSON(data, { random = Math.random } = {}) {
    if (!data || !Array.isArray(data.players) || !Number.isInteger(data.turnIdx)) {
      throw new TypeError('Invalid ChomalGame snapshot');
    }
    const game = Object.create(ChomalGame.prototype);
    game.mode = data.mode;
    game.playerCount = data.playerCount;
    game.captureGate = Boolean(data.captureGate);
    game.powerTiles = Boolean(data.powerTiles);
    game.random = random;
    game.players = data.players.map((p) => ({
      id: p.id,
      isAI: Boolean(p.isAI),
      hasCaptured: Boolean(p.hasCaptured),
      boostNext: Boolean(p.boostNext),
      tokens: p.tokens.map((t) => ({ ...t }))
    }));
    game.turnIdx = data.turnIdx;
    game.phase = data.phase;
    game.currentRoll = data.currentRoll;
    game.cowrieFaces = [...data.cowrieFaces];
    const byId = new Map(game.players.map((p) => [p.id, p]));
    game.finishOrder = data.finishOrder.map((id) => byId.get(id)).filter(Boolean);
    game.winner = data.winner === null ? null : (byId.get(data.winner) || null);
    if (game.turnIdx < 0 || game.turnIdx >= game.players.length) {
      throw new TypeError('Invalid ChomalGame turn index');
    }
    return game;
  }

  get currentPlayer() {
    return this.players[this.turnIdx];
  }

  facesForValue(val) {
    const openCount = val === 8 ? 0 : val;
    const faces = [false, false, false, false];
    for (let i = 0; i < openCount; i++) faces[i] = true;
    // Shuffle faces so cowrie positions look natural
    for (let i = 3; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [faces[i], faces[j]] = [faces[j], faces[i]];
    }
    return faces;
  }

  evaluateRedRoll(p, baseRoll) {
    const roll = p.boostNext ? baseRoll * 2 : baseRoll;
    const valid = this.getValidTokens(p, roll);
    if (valid.length === 0) return -50;
    let best = 0;
    for (const tok of valid) {
      const target = tok.step + roll;
      const [r, c] = getPlayerCoord(p.id, target);
      const key = cellKey(r, c);
      let s = baseRoll * 3;
      if (target === 24) s += 120;
      if (baseRoll === 4 || baseRoll === 8) s += 35;
      if (SAFE_KEYS.has(key)) s += 18;
      if (this.powerTiles && POWER_TILES[key]) s += 20;
      if (!SAFE_KEYS.has(key)) {
        for (const other of this.players) {
          if (other.id === p.id) continue;
          for (const oTok of other.tokens) {
            if (oTok.step >= 24 || oTok.shield) continue;
            const [or, oc] = getPlayerCoord(other.id, oTok.step);
            if (or === r && oc === c) s += (!p.hasCaptured ? 110 : 75);
          }
        }
      }
      if (s > best) best = s;
    }
    return best;
  }

  wouldCaptureRed(player, baseRoll) {
    const roll = player.boostNext ? baseRoll * 2 : baseRoll;
    const red = this.players.find((pl) => pl.id === 0);
    if (!red) return false;
    for (const tok of this.getValidTokens(player, roll)) {
      const [r, c] = getPlayerCoord(player.id, tok.step + roll);
      const key = cellKey(r, c);
      if (SAFE_KEYS.has(key)) continue;
      for (const rTok of red.tokens) {
        if (rTok.step >= 24 || rTok.shield) continue;
        const [rr, rc] = getPlayerCoord(0, rTok.step);
        if (rr === r && rc === c) return true;
      }
    }
    return false;
  }

  rollCowries() {
    const p = this.currentPlayer;
    const faces = [0, 1, 2, 3].map(() => this.random() < 0.5);
    const openCount = faces.filter(Boolean).length;
    let value = openCount === 0 ? 8 : openCount;

    let boosted = false;
    if (p.boostNext) {
      value *= 2;
      p.boostNext = false;
      boosted = true;
    }
    this.cowrieFaces = faces;
    this.currentRoll = value;
    return { faces, openCount, value, boosted };
  }

  getValidTokens(player = this.currentPlayer, roll = this.currentRoll) {
    return player.tokens.filter((tok) => {
      if (tok.step >= 24) return false;
      const target = tok.step + roll;
      if (target > 24) return false;
      if (this.captureGate && !player.hasCaptured && target > 15) return false;
      return true;
    });
  }

  getPairTokens(player = this.currentPlayer, roll = this.currentRoll) {
    if (roll <= 0 || roll % 2 !== 0) return [];
    const half = roll / 2;
    return player.tokens.filter((tok) => {
      if (tok.step >= 24) return false;
      const target = tok.step + half;
      if (target > 24) return false;
      if (this.captureGate && !player.hasCaptured && target > 15) return false;
      return player.tokens.some((other) => other.id !== tok.id && other.step === tok.step);
    });
  }

  resolveLanding(p, movingTokens, toStep, isPairMove) {
    const [r, c] = getPlayerCoord(p.id, toStep);
    const key = cellKey(r, c);
    const isSafe = SAFE_KEYS.has(key);

    let captured = [];
    let shieldBlocked = false;
    let pairProtected = false;

    if (!isSafe) {
      for (const other of this.players) {
        if (other.id === p.id) continue;
        const enemiesAtCell = other.tokens.filter((oTok) => {
          if (oTok.step >= 24) return false;
          const [or, oc] = getPlayerCoord(other.id, oTok.step);
          return or === r && oc === c;
        });
        if (enemiesAtCell.length === 0) continue;

        // A pair (2+ tokens together) cannot be captured by a single token!
        if (!isPairMove && enemiesAtCell.length >= 2) {
          pairProtected = true;
          continue;
        }

        for (const oTok of enemiesAtCell) {
          if (oTok.shield) {
            shieldBlocked = true;
          } else {
            oTok.step = 0;
            captured.push(oTok);
          }
        }
      }
    }

    let unlockedInner = false;
    if (captured.length > 0) {
      if (!p.hasCaptured) unlockedInner = true;
      p.hasCaptured = true;
    }

    let power = null;
    if (this.powerTiles && POWER_TILES[key] && toStep < 24) {
      power = POWER_TILES[key];
      if (power === 'shield') movingTokens.forEach((t) => { t.shield = true; });
      if (power === 'boost') p.boostNext = true;
    }

    const reachedHome = toStep === 24;
    const playerFinished = p.tokens.every((t) => t.step === 24);
    let rank = 0;
    if (playerFinished && !this.finishOrder.includes(p)) {
      this.finishOrder.push(p);
      rank = this.finishOrder.length;
    }

    const remaining = this.players.filter((pl) => !this.finishOrder.includes(pl));
    const won = remaining.length <= 1;
    if (won) {
      if (remaining.length === 1) this.finishOrder.push(remaining[0]);
      this.winner = this.finishOrder[0];
      this.phase = 'WON';
    }

    const bonusTurn = !won && !playerFinished && (
      this.currentRoll === 4 ||
      this.currentRoll === 8 ||
      captured.length > 0 ||
      reachedHome
    );

    return {
      coord: [r, c],
      captured,
      shieldBlocked,
      pairProtected,
      unlockedInner,
      power,
      reachedHome,
      inInnerRing: toStep >= 16 && toStep < 24,
      playerFinished,
      rank,
      bonusTurn,
      won
    };
  }

  moveToken(tokenId) {
    const p = this.currentPlayer;
    const tok = p.tokens[tokenId];
    const fromStep = tok.step;
    const toStep = fromStep + this.currentRoll;
    tok.step = toStep;
    tok.shield = false;

    const res = this.resolveLanding(p, [tok], toStep, false);
    return { fromStep, toStep, movedIds: [tokenId], ...res };
  }

  movePair(tokenId) {
    const p = this.currentPlayer;
    const tok = p.tokens[tokenId];
    const partner = p.tokens.find((t) => t.id !== tokenId && t.step === tok.step);
    if (!partner) return this.moveToken(tokenId);

    const fromStep = tok.step;
    const toStep = fromStep + this.currentRoll / 2;
    tok.step = toStep;
    tok.shield = false;
    partner.step = toStep;
    partner.shield = false;

    const res = this.resolveLanding(p, [tok, partner], toStep, true);
    return { fromStep, toStep, movedIds: [tok.id, partner.id], isPair: true, ...res };
  }

  nextTurn() {
    for (let i = 0; i < this.players.length; i++) {
      this.turnIdx = (this.turnIdx + 1) % this.players.length;
      if (!this.finishOrder.includes(this.players[this.turnIdx])) break;
    }
    this.phase = 'THROW';
    this.currentRoll = 0;
  }

  pickAIMove() {
    const p = this.currentPlayer;
    const valid = this.getValidTokens(p, this.currentRoll);
    if (valid.length === 0) return null;

    let best = valid[0];
    let bestScore = -999;

    for (const tok of valid) {
      let score = tok.step * 0.4;
      const target = tok.step + this.currentRoll;
      const [r, c] = getPlayerCoord(p.id, target);
      const key = cellKey(r, c);

      if (target === 24) score += 120;
      if (SAFE_KEYS.has(key)) score += 28;
      if (this.powerTiles && POWER_TILES[key]) score += 22;

      // Check capture opportunity
      if (!SAFE_KEYS.has(key)) {
        for (const other of this.players) {
          if (other.id === p.id) continue;
          for (const oTok of other.tokens) {
            if (oTok.step >= 24) continue;
            const [or, oc] = getPlayerCoord(other.id, oTok.step);
            if (or === r && oc === c && !oTok.shield) {
              score += 85 + oTok.step * 1.5;
            }
          }
        }
      }

      // Prefer leaving unsafe square if currently exposed
      const [cr, cc] = getPlayerCoord(p.id, tok.step);
      if (!SAFE_KEYS.has(cellKey(cr, cc)) && tok.step > 0) score += 12;

      score += this.random() * 4;
      if (score > bestScore) {
        bestScore = score;
        best = tok;
      }
    }
    return best;
  }
}
