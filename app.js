import { STRINGS } from './js/i18n.js';
import { sound } from './js/audio.js';
import { ChomalGame, PLAYER_DEFS } from './js/game-logic.js';
import { Scene3D } from './js/scene-3d.js';
import { Intro3D } from './js/intro-3d.js';
import { ChomalMultiplayerClient } from './multiplayer/client.js';
import { saveOnlineRoomSession, loadOnlineRoomSession, clearOnlineRoomSession } from './multiplayer/session-store.js';
import { saveLocalAvatar, getLocalAvatar, deleteLocalAvatar } from './multiplayer/avatar-store.js';

const AG = window.AntiGem;

let lang = (AG && AG.storage) ? AG.storage.get('lang', 'gu') : 'gu';
let config = { mode: 'ai', playerCount: 4, captureGate: true, powerTiles: true };
let game = null;
let toastTimer = null;
let pairMode = false;
let onlineMode = false;
let onlineClient = null;
let onlinePlayerId = null;
let onlineRoomSnapshot = null;
let onlineActionPending = false;
let onlineAutoRollTimer = null;
let onlineSyncGeneration = 0;
let onlineLatestRevision = -1;
let onlineAnimationInFlight = false;
const STAGING_MULTIPLAYER_API = "https://esto-chomal-multiplayer-staging.nb858516.workers.dev";

const el = {
  hudBottom: document.getElementById('hud-bottom'),
  turnDot: document.getElementById('turn-dot'),
  turnPlayer: document.getElementById('turn-player'),
  turnHint: document.getElementById('turn-hint'),
  rollBadge: document.getElementById('roll-badge'),
  rollNum: document.getElementById('roll-num'),
  rollLabel: document.getElementById('roll-label'),
  btnPairMode: document.getElementById('btn-pair-mode'),
  sideThrowBtns: {
    0: document.getElementById('btn-throw-0'),
    1: document.getElementById('btn-throw-1'),
    2: document.getElementById('btn-throw-2'),
    3: document.getElementById('btn-throw-3')
  },
  toast: document.getElementById('toast-banner'),
  setupModal: document.getElementById('setup-modal'),
  rulesModal: document.getElementById('rules-modal'),
  rulesBody: document.getElementById('rules-body'),
  winModal: document.getElementById('win-modal'),
  winTitle: document.getElementById('win-title'),
  winDesc: document.getElementById('win-desc'),
  bombStage: document.getElementById('bomb-stage'),
  podiumStage: document.getElementById('podium-stage'),
  podiumList: document.getElementById('podium-list'),
  blastFlash: document.getElementById('blast-flash'),
  btnLang: document.getElementById('btn-lang'),
  btnLobbyLang: document.getElementById('btn-lobby-lang'),
  btnTestBomb: document.getElementById('btn-test-bomb'),
  btnMusic: document.getElementById('btn-music'),
  btnLobbyMusic: document.getElementById('btn-lobby-music'),
  btnSound: document.getElementById('btn-sound'),
  btnRotLock: document.getElementById('btn-rot-lock'),
  splashScreen: document.getElementById('splash-screen'),
  loadingScreen: document.getElementById('loading-screen'),
  loadingBarFill: document.getElementById('loading-bar-fill'),
  loadingPct: document.getElementById('loading-pct'),
  btnRules: document.getElementById('btn-rules'),
  btnMenu: document.getElementById('btn-menu'),
  btnStart: document.getElementById('btn-start'),
  btnPlayAgain: document.getElementById('btn-play-again'),
  btnCloseRules: document.getElementById('btn-close-rules'),
  optCaptureGate: document.getElementById('opt-capture-gate'),
  optPowerTiles: document.getElementById('opt-power-tiles'),
  onlineToggle: document.getElementById('btn-online-toggle'),
  onlinePanel: document.getElementById('online-panel'),
  onlineApiBase: document.getElementById('online-api-base'),
  onlinePlayerName: document.getElementById('online-player-name'),
  onlineRoomCode: document.getElementById('online-room-code'),
  onlineStatus: document.getElementById('online-room-status'),
  onlineLobby: document.getElementById('online-room-lobby'),
  onlineRoomCodeDisplay: document.getElementById('online-room-code-display'),
  onlinePlayerList: document.getElementById('online-player-list'),
  btnCreateRoom: document.getElementById('btn-create-room'),
  btnJoinRoom: document.getElementById('btn-join-room'),
  btnOnlineReady: document.getElementById('btn-online-ready'),
  btnOnlineStart: document.getElementById('btn-online-start'),
  btnOnlineLeave: document.getElementById('btn-online-leave')
};

const scene3d = new Scene3D(
  document.getElementById('game-canvas'),
  (playerId, tokenId) => {
    if (!game || game.phase !== 'MOVE' || onlineActionPending) return;
    if (game.currentPlayer.isAI || game.currentPlayer.id !== playerId) return;
    if (onlineMode && onlineRoomSnapshot?.state?.playerSeats?.[playerId] !== onlinePlayerId) return;
    const valid = pairMode ? game.getPairTokens() : game.getValidTokens();
    if (!valid.some((t) => t.id === tokenId)) return;
    executeMove(tokenId);
  },
  null,
  (_type, count) => {
    if (AG && AG.haptics) AG.haptics.impact('light');
    if (count % 3 === 0) {
      showToast(t('critterShooBonus').replace('{n}', count), 1800);
    }
  }
);

function t(key) {
  return STRINGS[lang][key] || key;
}

function applyLang() {
  document.querySelectorAll('[data-i18n]').forEach((node) => {
    const k = node.getAttribute('data-i18n');
    if (STRINGS[lang][k]) node.textContent = STRINGS[lang][k];
  });
  el.rulesBody.innerHTML = STRINGS[lang].rulesHtml;
  const langTxt = lang === 'gu' ? 'ગુ / EN' : 'EN / ગુ';
  el.btnLang.textContent = langTxt;
  if (el.btnLobbyLang) el.btnLobbyLang.textContent = langTxt;
  if (game) updateHUD();
}

function showToast(msg, ms = 2000) {
  clearTimeout(toastTimer);
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), ms);
}

function onlineSeatName(playerIndex) {
  if (!onlineMode || !onlineRoomSnapshot?.state?.playerSeats) return "";
  const seatPlayerId = onlineRoomSnapshot.state.playerSeats[playerIndex];
  const rosterPlayer = (onlineRoomSnapshot.players || []).find((player) => player.player_id === seatPlayerId);
  return String(rosterPlayer?.display_name || "").trim().slice(0, 20);
}

function playerName(p, idx) {
  const colorName = STRINGS[lang].colors[p.id];
  if (onlineMode) return `${onlineSeatName(p.id) || `${t('player')} ${idx + 1}`} (${colorName})`;
  if (config.mode === 'ai') {
    return idx === 0 ? `${t('you')} (${colorName})` : `${t('ai')} ${idx} (${colorName})`;
  }
  return `${t('player')} ${idx + 1} (${colorName})`;
}

function isOnlinePlayersTurn() {
  if (!onlineMode) return true;
  const seatMap = onlineRoomSnapshot?.state?.playerSeats;
  return Boolean(seatMap && seatMap[game?.currentPlayer?.id] === onlinePlayerId);
}

function updateHUD() {
  const cp = game.currentPlayer;
  const cpIdx = game.turnIdx;
  const pDef = PLAYER_DEFS[cp.id];

  el.turnDot.style.background = pDef.hex;
  el.turnPlayer.textContent = playerName(cp, cpIdx);

  const isMyOnlineTurn = isOnlinePlayersTurn();
  const canThrowHuman = game.phase === 'THROW' && !cp.isAI && isMyOnlineTurn;
for (const [pid, btn] of Object.entries(el.sideThrowBtns)) {
    const targetSeat = onlineMode ? 0 : cp.id;
    const isThisTurn = canThrowHuman && Number(pid) === targetSeat;
    btn.classList.toggle('hidden', !isThisTurn);
    btn.disabled = !isThisTurn;
  }

  if (game.phase === 'THROW') {
    el.turnHint.textContent = cp.isAI ? t('aiThinking') : (onlineMode && !isMyOnlineTurn
      ? (lang === 'gu' ? `${playerName(cp, cpIdx)} નો દાવ ચાલી રહ્યો છે...` : `${playerName(cp, cpIdx)} is taking a turn...`)
      : t('yourTurnThrow'));
    el.rollBadge.classList.add('hidden');
  } else if (game.phase === 'MOVE') {
    el.turnHint.textContent = cp.isAI ? t('aiThinking') : (onlineMode && !isMyOnlineTurn
      ? (lang === 'gu' ? `${playerName(cp, cpIdx)} નો દાવ ચાલી રહ્યો છે...` : `${playerName(cp, cpIdx)} is moving...`)
      : t('selectToken'));
    el.rollBadge.classList.remove('hidden');
    el.rollNum.textContent = game.currentRoll;
    el.rollLabel.textContent = game.currentRoll === 8 ? 'ISTO' : game.currentRoll === 4 ? 'CHOKO' : '';
  }

  // Render 3D badges right at each player's Home on the board
  const badgeInfos = game.players.map((p, i) => {
    const def = PLAYER_DEFS[p.id];
    const done = p.tokens.filter((tk) => tk.step === 24).length;
    const rankIdx = game.finishOrder.indexOf(p);
    const medals = ['🥇', '🥈', '🥉', '🐢'];
    const gateLabel = rankIdx >= 0
      ? medals[rankIdx] || `#${rankIdx + 1}`
      : (config.captureGate ? (p.hasCaptured ? '🔓' : '🔒') : '🔓');
    const shortName = onlineMode
      ? (onlineSeatName(p.id) || `P${i + 1}`).slice(0, 10)
      : (config.mode === 'ai' ? (i === 0 ? t('you') : `AI ${i}`) : `P${i + 1}`);
    return {
      id: p.id,
      hex: def.hex,
      shortName,
      done,
      gateLabel,
      active: i === game.turnIdx
    };
  });
  scene3d.setActiveTurnLight(cp.id);
  scene3d.updatePlayerBadges(game, badgeInfos);
}

function startNewGame() {
  if (intro3d) intro3d.dispose();
  config.captureGate = el.optCaptureGate.checked;
  config.powerTiles = el.optPowerTiles.checked;

  game = new ChomalGame(config);
  onlineLatestRevision = -1;
  onlineSyncGeneration += 1;
  scene3d.setViewerSeat(0);
  document.getElementById('app')?.classList.remove('online-viewer');
  scene3d.refreshPowerTiles(config.powerTiles);
  scene3d.syncTokens(game);
  scene3d.setHighlights(-1, []);

  el.setupModal.classList.add('hidden');
  el.winModal.classList.add('hidden');
  el.hudBottom.classList.remove('hidden');
  updateHUD();
  maybeRunAI();
}

async function handleThrow() {
  if (!game || game.phase !== 'THROW') return;
  if (onlineMode) {
    if (!isOnlinePlayersTurn() || onlineActionPending) return;
    if (!onlineClient) { setOnlineStatus('WEBSOCKET_NOT_CONNECTED'); return; }
    onlineActionPending = true;
    for (const btn of Object.values(el.sideThrowBtns)) btn.disabled = true;
    try {
      onlineClient.roll();
      setOnlineStatus(lang === 'gu' ? 'તમારી કોડીનો દાવ સર્વર પર મોકલાયો છે...' : 'Cowrie throw sent to server...');
    } catch (error) {
      onlineActionPending = false;
      updateHUD();
      setOnlineStatus(error.message || 'ROLL_SEND_FAILED');
    }
    return;
  }
  game.phase = 'ANIMATING';
  for (const btn of Object.values(el.sideThrowBtns)) {
    btn.disabled = true;
    btn.classList.add('hidden');
  }
  sound.playThrowShake();
  if (AG && AG.haptics) AG.haptics.impact('medium');

  const roll = game.rollCowries();
  await scene3d.animateCowrieThrow(roll.faces);

  if (roll.value === 8) {
    sound.playIstoChime(true);
    showToast(t('istoRoll'));
  } else if (roll.value === 4) {
    sound.playIstoChime(false);
    showToast(t('chokoRoll'));
  }
  if (roll.boosted) {
    sound.playPower('boost');
    showToast(`⚡ 2× = ${roll.value}!`);
  }

  const valid = game.getValidTokens();
  const pairValid = game.getPairTokens();
  pairMode = false;

  if (valid.length === 0 && pairValid.length === 0) {
    el.btnPairMode.classList.add('hidden');
    showToast(t('noMoves'), 1600);
    setTimeout(() => {
      scene3d.hideCowries();
      game.nextTurn();
      updateHUD();
      maybeRunAI();
    }, 1100);
    return;
  }

  game.phase = 'MOVE';
  updateHUD();

  if (game.currentPlayer.isAI) {
    el.btnPairMode.classList.add('hidden');
    scene3d.setHighlights(-1, []);
    setTimeout(() => {
      const choice = game.pickAIMove();
      if (choice) executeMove(choice.id);
    }, 550);
  } else {
    if (pairValid.length > 0) {
      const half = game.currentRoll / 2;
      el.btnPairMode.classList.remove('hidden');
      el.btnPairMode.classList.remove('active');
      el.btnPairMode.textContent = t('pairMoveOff').replace('{n}', half);
    } else {
      el.btnPairMode.classList.add('hidden');
    }

    if (valid.length === 1 && pairValid.length === 0) {
      scene3d.setHighlights(game.currentPlayer.id, [valid[0].id]);
      setTimeout(() => executeMove(valid[0].id), 320);
    } else if (valid.length === 0 && pairValid.length > 0) {
      // Only pair move is valid!
      pairMode = true;
      el.btnPairMode.classList.add('active');
      el.btnPairMode.textContent = t('pairMoveOn').replace('{n}', game.currentRoll / 2);
      scene3d.setHighlights(game.currentPlayer.id, pairValid.map((tk) => tk.id));
    } else {
      scene3d.setHighlights(game.currentPlayer.id, valid.map((tk) => tk.id));
    }
  }
}

async function executeMove(tokenId) {
  if (onlineMode) {
    if (!game || game.phase !== 'MOVE' || !isOnlinePlayersTurn() || onlineActionPending) return;
    if (!onlineClient) { setOnlineStatus('WEBSOCKET_NOT_CONNECTED'); return; }
    const usePair = pairMode;
    onlineActionPending = true;
    pairMode = false;
    el.btnPairMode.classList.add('hidden');
    scene3d.setHighlights(-1, []);
    try {
      onlineClient.move(tokenId, usePair);
      setOnlineStatus(lang === 'gu' ? 'ચાલ સર્વર પર મોકલાઈ રહી છે...' : 'Move sent to server...');
    } catch (error) {
      onlineActionPending = false;
      setOnlineStatus(error.message || 'MOVE_SEND_FAILED');
      const valid = game.getValidTokens();
      const pairs = game.getPairTokens();
      scene3d.setHighlights(game.currentPlayer.id, usePair ? pairs.map((token) => token.id) : valid.map((token) => token.id));
      updateHUD();
    }
    return;
  }
  game.phase = 'ANIMATING';
  el.btnPairMode.classList.add('hidden');
  scene3d.setHighlights(-1, []);
  const cp = game.currentPlayer;
  const cpIdx = game.turnIdx;
  const tok = cp.tokens[tokenId];
  const fromStep = tok.step;
  const usePair = pairMode;
  pairMode = false;
  const res = usePair ? game.movePair(tokenId) : game.moveToken(tokenId);

  sound.playHop();
  await Promise.all(res.movedIds.map((id) => scene3d.animateTokenHop(cp.id, id, fromStep, res.toStep)));
  scene3d.hideCowries();
  scene3d.updateTokenPositions(game);

  if (res.captured.length > 0) {
    sound.playCapture(res.inInnerRing);
    scene3d.triggerShake();
    if (AG && AG.haptics) AG.haptics.impact('heavy');
    scene3d.spawnBurst(res.coord[0], res.coord[1], PLAYER_DEFS[cp.id].threeColor);
    showToast(res.unlockedInner ? t('capturedMsg') : t('bonusTurn'));
  } else if (res.pairProtected) {
    sound.playPower('shield');
    showToast(t('pairProtected'));
  } else if (res.shieldBlocked) {
    sound.playPower('shield');
    showToast(t('shieldBlocked'));
  } else if (res.power === 'shield') {
    sound.playPower('shield');
    showToast(t('shieldGain'));
  } else if (res.power === 'boost') {
    sound.playPower('boost');
    showToast(t('boostGain'));
  } else if (res.reachedHome) {
    sound.playIstoChime(true);
    scene3d.spawnBurst(2, 2, 0xffe082);
    if (res.playerFinished && !res.won) {
      const medals = ['🥇 1st', '🥈 2nd', '🥉 3rd'];
      showToast(`${medals[res.rank - 1] || `#${res.rank}`} ${t('rankFinished')}`, 2200);
    } else {
      showToast(t('homeReached'));
    }
  }

  if (res.won) {
    updateHUD();
    triggerBombCelebration();
    return;
  }

  if (res.bonusTurn) {
    game.phase = 'THROW';
    if (!res.captured.length) showToast(t('bonusTurn'), 1300);
  } else {
    game.nextTurn();
  }
  updateHUD();
  maybeRunAI();
}

async function triggerBombCelebration() {
  el.winModal.classList.add('hidden');
  el.bombStage.classList.add('hidden');
  el.podiumStage.classList.add('hidden');
  el.blastFlash.classList.add('hidden');

  showToast(t('bombLighting'), 2200);
  sound.playFuseHiss(2.2);
  await scene3d.play3DSindariBomb(2200);

  sound.playBombBlast();
  sound.playWin();
  if (AG && AG.haptics) AG.haptics.impact('heavy');

  el.blastFlash.classList.remove('hidden');
  el.winModal.classList.remove('hidden');
  el.podiumStage.classList.remove('hidden');

  el.winTitle.textContent = t('winTitle');
  el.winDesc.textContent = t('winDesc');

  const rankLabels = ['🥇 1st', '🥈 2nd', '🥉 3rd'];
  el.podiumList.innerHTML = game.finishOrder.map((pl, idx) => {
    const pIdx = game.players.indexOf(pl);
    const def = PLAYER_DEFS[pl.id];
    const isLast = idx === game.finishOrder.length - 1;
    const badge = isLast ? t('loserLabel') : (rankLabels[idx] || `#${idx + 1}`);
    return `
      <div class="podium-row ${idx === 0 ? 'rank-1' : ''}">
        <div class="podium-left">
          <span class="podium-dot" style="background:${def.hex}"></span>
          <span>${playerName(pl, pIdx)}</span>
        </div>
        <span>${badge}</span>
      </div>
    `;
  }).join('');
}

function maybeRunAI() {
  if (!game || game.phase !== 'THROW') return;
  if (game.currentPlayer.isAI) {
    setTimeout(() => handleThrow(), 650);
  }
}

function setOnlineStatus(message) {
  if (el.onlineStatus) el.onlineStatus.textContent = message;
}

function renderOnlineLobby(snapshot) {
  if (!snapshot || !el.onlineLobby) return;
  onlineRoomSnapshot = snapshot;
  el.onlineLobby.classList.remove('hidden');
  el.onlineRoomCodeDisplay.textContent = snapshot.roomCode || "------";
  el.onlinePlayerList.replaceChildren();
  const players = snapshot.players || [];
  const hostPlayerId = snapshot.hostPlayerId || players[0]?.player_id || null;
  players.forEach((player) => {
    const row = document.createElement('div');
    row.className = 'online-player-row';
    const identity = document.createElement("div");
    identity.className = "online-player-identity";
    if (player.avatar_key) {
      const avatar = document.createElement("img");
      avatar.className = "online-player-avatar";
      avatar.alt = "";
      avatar.src = accountApiBase() + "/api/profile/avatar/" + encodeURIComponent(player.avatar_key);
      identity.append(avatar);
    } else {
      const preset = ACCOUNT_PRESETS.find(([id]) => id === (player.avatar_preset || "avatar-01")) || ACCOUNT_PRESETS[0];
      const avatar = document.createElement("span");
      avatar.className = "online-player-avatar online-player-avatar-preset";
      avatar.textContent = preset[1];
      identity.append(avatar);
    }
    const name = document.createElement("span");
    name.textContent = `${player.display_name}${player.player_id === hostPlayerId ? " · HOST" : ""}`;
    identity.append(name);
    const state = document.createElement('span');
    state.className = player.ready ? 'ready' : 'waiting';
    state.textContent = player.ready ? 'READY' : 'WAITING';
    row.append(identity, state);
    el.onlinePlayerList.append(row);
  });
  const me = players.find((player) => player.player_id === onlinePlayerId);
  const isHost = hostPlayerId === onlinePlayerId;
  el.btnOnlineReady.textContent = me?.ready ? "Cancel Ready" : "I'm Ready";
  // The Worker requires every occupied seat to be ready before the host can start.
  const allReady = players.length >= 2 && players.every((player) => player.ready);
  el.btnOnlineStart.classList.toggle('hidden', !isHost);
  el.btnOnlineStart.disabled = !allReady || snapshot.status !== 'LOBBY';
  el.btnOnlineStart.textContent = players.length < 2
    ? 'Waiting for player 2…'
    : allReady ? 'Start Game' : 'Waiting for all players to be ready…';
  if (snapshot.status !== 'LOBBY' && snapshot.state?.game) {
    setOnlineStatus(`Game status: ${snapshot.status}`);
  } else {
    setOnlineStatus(`${players.length}/${snapshot.playerLimit} players connected. All players must be ready before the host starts.`);
  }
}

async function syncOnlineGame(packet) {
  const snapshot = packet.snapshot;
  if (!snapshot?.state?.game) return;
  const incomingRevision = Number(snapshot.state.revision ?? 0);
  if (incomingRevision <= onlineLatestRevision) return;
  const generation = ++onlineSyncGeneration;
  const previousRevision = onlineLatestRevision;
  const skipAnimation = document.hidden || onlineAnimationInFlight || (previousRevision >= 0 && incomingRevision > previousRevision + 1);
  onlineLatestRevision = incomingRevision;
  const event = packet.event;
  if (skipAnimation) scene3d.hideCowries();
  if (!skipAnimation && (event?.type === 'rolled' && event.roll?.faces || event?.type === 'moved' && event.result)) onlineAnimationInFlight = true;
  if (!skipAnimation && event?.type === 'rolled' && event.roll?.faces) {
    try { await scene3d.animateCowrieThrow(event.roll.faces); } finally { onlineAnimationInFlight = false; }
  }
  if (!skipAnimation && event?.type === 'moved' && event.result) {
    const move = event.result;
    const movingPlayer = game?.players.find((p) => p.id === game.currentPlayer.id);
    if (movingPlayer && Array.isArray(move.movedIds)) {
      try { await Promise.all(move.movedIds.map((id) => scene3d.animateTokenHop(movingPlayer.id, id, move.fromStep, move.toStep))); } finally { onlineAnimationInFlight = false; }
    }
    scene3d.hideCowries();
  }
  if (generation !== onlineSyncGeneration) return;
  onlineActionPending = false;
  onlineRoomSnapshot = snapshot;
  if (onlineMode) {
    const seat = Object.entries(snapshot.state.playerSeats || {}).find(([, pid]) => pid === onlinePlayerId)?.[0];
    scene3d.setViewerSeat(seat !== undefined ? Number(seat) : 0);
    document.getElementById('app')?.classList.add('online-viewer');
  }
  game = ChomalGame.fromJSON(snapshot.state.game);
  config.mode = 'online';
  scene3d.refreshPowerTiles(game.powerTiles);
  scene3d.syncTokens(game);
  scene3d.updateTokenPositions(game);
  scene3d.setHighlights(-1, []);
  el.setupModal.classList.add('hidden');
  el.hudBottom.classList.remove('hidden');
  updateHUD();
  if (game.phase === 'MOVE' && onlineRoomSnapshot.state.playerSeats?.[game.currentPlayer.id] === onlinePlayerId) {
    const valid = game.getValidTokens();
    const pairs = game.getPairTokens();
    scene3d.setHighlights(game.currentPlayer.id, valid.length ? valid.map((token) => token.id) : pairs.map((token) => token.id));
    if (valid.length === 1 && pairs.length === 0) {
      setTimeout(() => executeMove(valid[0].id), 320);
    } else if (!valid.length && pairs.length) {
      pairMode = true;
      el.btnPairMode.classList.remove('hidden');
      el.btnPairMode.classList.add('active');
      el.btnPairMode.textContent = t('pairMoveOn').replace('{n}', game.currentRoll / 2);
    } else if (pairs.length) {
      el.btnPairMode.classList.remove('hidden');
      el.btnPairMode.classList.remove('active');
      el.btnPairMode.textContent = t('pairMoveOff').replace('{n}', game.currentRoll / 2);
    } else {
      el.btnPairMode.classList.add('hidden');
    }
  } else {
    el.btnPairMode.classList.add('hidden');
  }
  if (game.phase === 'WON') triggerBombCelebration();
  scheduleOnlineAutoRoll();
}

function scheduleOnlineAutoRoll() {
  // Online cowrie throws are always initiated by the active player.
}

function attachOnlineClient(client) {
  onlineClient = client;
  client.addEventListener('connected', () => setOnlineStatus('Connected. Authenticating player...'));
  client.addEventListener('authenticated', (event) => {
    const packet = event.detail;
    onlinePlayerId = packet.playerId;
    onlineLatestRevision = -1;
    if (packet.snapshot?.state?.game) syncOnlineGame({ snapshot: packet.snapshot });
    else renderOnlineLobby(packet.snapshot);
    setOnlineStatus(packet.snapshot?.state?.game ? 'Reconnected. Restored the authoritative match state.' : 'Connected to room. Mark yourself ready when everyone has joined.');
  });
  client.addEventListener('lobby_update', (event) => renderOnlineLobby(event.detail.snapshot));
  client.addEventListener('presence_update', (event) => renderOnlineLobby(event.detail.snapshot));
  client.addEventListener('host_changed', (event) => {
    renderOnlineLobby(event.detail.snapshot);
    setOnlineStatus(event.detail.hostPlayerId === onlinePlayerId ? 'You are now the room host.' : 'Room host changed.');
  });
  client.addEventListener('snapshot', (event) => syncOnlineGame({ snapshot: event.detail }));
  client.addEventListener('game_started', (event) => syncOnlineGame(event.detail));
  client.addEventListener('game_state', (event) => syncOnlineGame(event.detail));
  client.addEventListener('error', (event) => {
    onlineActionPending = false;
    if (game) updateHUD();
    if (event.detail.code === 'RECONNECT_EXPIRED') { clearOnlineRoomSession(); setOnlineStatus('Reconnect window expired. This seat can no longer reconnect.'); }
    else setOnlineStatus(event.detail.message || event.detail.code || 'Server error');
  });
  client.addEventListener('connectionerror', () => setOnlineStatus('Connection interrupted. Reconnecting...'));
  client.addEventListener('reconnecting', (event) => setOnlineStatus('Connection lost. Reconnecting (attempt ' + event.detail.attempt + ')...'));
  client.addEventListener('reconnectexpired', () => setOnlineStatus('Reconnect window expired. Your seat remains reserved in this match; contact the host.'));
  client.addEventListener('disconnected', (event) => {
    if (!event.detail.intentional) setOnlineStatus('Disconnected. Automatic reconnect is being attempted...');
  });
  client.connect();
}

async function enterOnlineRoom(roomCode, create = false) {
  const apiBase = el.onlineApiBase.value.trim().replace(/\/$/, '');
  if (apiBase !== STAGING_MULTIPLAYER_API) throw new Error('This multiplayer-dev build is isolated to the Staging Worker. Set the Worker URL to ' + STAGING_MULTIPLAYER_API);
  const displayName = el.onlinePlayerName.value.trim().slice(0, 20) || 'Guest';
  if (!apiBase) throw new Error('Enter the deployed Multiplayer Worker URL first.');
  if (!/^https:\/\//i.test(apiBase)) throw new Error('Worker URL must start with https://');
  setOnlineStatus(create ? 'Creating room...' : 'Joining room...');
  let code = roomCode;
  if (create) {
    const room = await ChomalMultiplayerClient.createRoom(apiBase, { playerCount: config.playerCount });
    code = room.roomCode;
  }
  const joined = await ChomalMultiplayerClient.joinRoom(apiBase, code.toUpperCase(), accountProfile?.displayName || displayName, accountSessionToken);
  if (onlineClient) onlineClient.disconnect();
  onlineMode = true;
  onlinePlayerId = joined.playerId;
  onlineRoomSnapshot = null;
  saveOnlineRoomSession({ apiBase, roomCode: joined.roomCode, playerId: joined.playerId, token: joined.token });
  el.onlineRoomCode.value = joined.roomCode;
  el.onlineRoomCodeDisplay.textContent = joined.roomCode;
  const client = new ChomalMultiplayerClient({ apiBase, roomCode: joined.roomCode, playerId: joined.playerId, token: joined.token });
  attachOnlineClient(client);
  setOnlineStatus('Joining room and connecting WebSocket...');
}


async function restoreOnlineRoomSession() {
  const saved = loadOnlineRoomSession();
  if (!saved) return;
  if (String(saved.apiBase || '').replace(/\/$/, '') !== STAGING_MULTIPLAYER_API) {
    el.onlineApiBase.value = STAGING_MULTIPLAYER_API;
    setOnlineStatus('A saved room belongs to a different Worker. It was not restored; join or create a room on the isolated Staging Worker.');
    return;
  }
  let invalidSession = false;
  try {
    const snapshotResponse = await fetch(`${saved.apiBase}/api/rooms/${encodeURIComponent(saved.roomCode)}`);
    if (!snapshotResponse.ok) {
      invalidSession = snapshotResponse.status === 404;
      throw new Error("ROOM_NOT_AVAILABLE");
    }
    const snapshot = await snapshotResponse.json();
    const playerExists = snapshot.players?.some((player) => player.player_id === saved.playerId);
    if (!playerExists) {
      invalidSession = true;
      throw new Error("ROOM_SEAT_NOT_FOUND");
    }
    el.onlineApiBase.value = saved.apiBase;
    el.onlineRoomCode.value = saved.roomCode;
    el.onlineRoomCodeDisplay.textContent = saved.roomCode;
    el.onlinePanel.classList.remove("hidden");
    el.onlineLobby.classList.remove("hidden");
    onlineMode = true;
    onlinePlayerId = saved.playerId;
    onlineRoomSnapshot = snapshot;
    const client = new ChomalMultiplayerClient(saved);
    attachOnlineClient(client);
    setOnlineStatus("Restoring your room session and reconnecting...");
  } catch {
    if (invalidSession) clearOnlineRoomSession();
    setOnlineStatus(invalidSession
      ? "Previous room session is no longer available. Join again with a room code."
      : "Could not reach the multiplayer server. Your saved room session is retained; retry after reconnecting.");
  }
}

el.onlineToggle?.addEventListener('click', () => {
  const opening = el.onlinePanel.classList.contains('hidden');
  el.onlinePanel.classList.toggle('hidden');
  el.btnStart?.classList.toggle('hidden', opening);
  document.getElementById('account-panel')?.classList.add('hidden');
});

function leaveOnlineRoom() {
  clearOnlineRoomSession();
  clearTimeout(onlineAutoRollTimer);
  onlineAutoRollKey = null;
  if (onlineClient) onlineClient.disconnect();
  onlineClient = null;
  onlinePlayerId = null;
  onlineRoomSnapshot = null;
  onlineMode = false;
  config.mode = 'ai';
  document.querySelectorAll('#mode-group .arcade-btn').forEach((button) => button.classList.toggle('active', button.dataset.mode === 'ai'));
  game = null;
  pairMode = false;
  el.onlineLobby.classList.add('hidden');
  el.hudBottom.classList.add('hidden');
  el.setupModal.classList.remove('hidden');
  setOnlineStatus('Left room. Local AI and Pass-and-Play remain available.');
  scene3d.setHighlights(-1, []);
}


const ACCOUNT_PRESETS = [
  ["avatar-01","🦁"],["avatar-02","🐯"],["avatar-03","🐺"],["avatar-04","🦊"],
  ["avatar-05","🐼"],["avatar-06","🐉"],["avatar-07","🦅"],["avatar-08","👑"],
  ["avatar-09","⚔️"],["avatar-10","🎮"],["avatar-11","🔥"],["avatar-12","🌟"]
];
let accountProfile = null;
let accountSessionToken = sessionStorage.getItem("esto_account_token") || "";
let selectedAvatarPreset = "avatar-01";
let uploadedAvatarKey = null;

const accountEl = {
  toggle: document.getElementById("btn-account-toggle"),
  panel: document.getElementById("account-panel"),
  authView: document.getElementById("account-auth-view"),
  profileView: document.getElementById("account-profile-view"),
  googleClientId: document.getElementById("account-google-client-id"),
  google: document.getElementById("btn-google-login"),
  email: document.getElementById("account-email"),
  password: document.getElementById("account-password"),
  displayName: document.getElementById("account-display-name"),
  login: document.getElementById("btn-email-login"),
  register: document.getElementById("btn-email-register"),
  status: document.getElementById("account-status"),
  avatarPreview: document.getElementById("account-avatar-preview"),
  profileName: document.getElementById("account-profile-name"),
  profileEmail: document.getElementById("account-profile-email"),
  profileId: document.getElementById("account-profile-id"),
  profileNameInput: document.getElementById("account-profile-name-input"),
  presets: document.getElementById("account-avatar-presets"),
  upload: document.getElementById("account-avatar-upload"),
  save: document.getElementById("btn-profile-save"),
  logout: document.getElementById("btn-account-logout")
};

function accountApiBase() {
  const base = el.onlineApiBase?.value.trim();
  if (!base || !/^https:\/\//i.test(base)) throw new Error("Enter the Multiplayer Worker HTTPS URL in the Online Multiplayer panel first.");
  return base.replace(/\/$/, "");
}
function accountStatus(message) { if (accountEl.status) accountEl.status.textContent = message; }
async function accountRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (accountSessionToken) headers.set("Authorization", "Bearer " + accountSessionToken);
  const response = await fetch(accountApiBase() + path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "ACCOUNT_REQUEST_FAILED");
  return data;
}
function avatarDataUri(emoji) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#04b5d8"/><stop offset="1" stop-color="#7037d5"/></linearGradient></defs><rect width="160" height="160" rx="42" fill="url(#g)"/><text x="80" y="105" font-size="76" text-anchor="middle">' + emoji + '</text></svg>';
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
function renderAvatarPresets() {
  accountEl.presets.replaceChildren();
  ACCOUNT_PRESETS.forEach(([id, emoji]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "avatar-preset" + (selectedAvatarPreset === id ? " active" : "");
    button.setAttribute("aria-label", id);
    button.textContent = emoji;
    button.addEventListener("click", () => {
      selectedAvatarPreset = id;
      uploadedAvatarKey = null;
      accountEl.upload.value = "";
      if (accountProfile?.id) deleteLocalAvatar(accountProfile.id).catch(() => {});
      accountEl.avatarPreview.src = avatarDataUri(emoji);
      renderAvatarPresets();
    });
    accountEl.presets.append(button);
  });
}
async function renderAccountProfile(profile) {
  accountProfile = profile;
  selectedAvatarPreset = profile.avatarPreset || "avatar-01";
  uploadedAvatarKey = null;
  accountEl.authView.classList.add("hidden");
  accountEl.profileView.classList.remove("hidden");
  accountEl.profileName.textContent = profile.displayName;
  accountEl.profileEmail.textContent = profile.email;
  accountEl.profileId.textContent = "PLAYER ID · " + profile.id;
  accountEl.profileNameInput.value = profile.displayName;
  const preset = ACCOUNT_PRESETS.find(([id]) => id === selectedAvatarPreset) || ACCOUNT_PRESETS[0];
  const localBlob = await getLocalAvatar(profile.id).catch(() => null);
  uploadedAvatarKey = localBlob ? "local-avatar" : null;
  accountEl.avatarPreview.src = localBlob ? URL.createObjectURL(localBlob) : avatarDataUri(preset[1]);
  renderAvatarPresets();
  accountEl.toggle.textContent = "👤 " + profile.displayName;
}
async function restoreAccountSession() {
  if (!accountSessionToken || !el.onlineApiBase?.value.trim()) return;
  try {
    const data = await accountRequest("/api/profile/me");
    renderAccountProfile(data.profile);
    accountStatus("Signed in. Account data is stored in D1; uploaded avatar photos stay on this device.");
  } catch {
    accountSessionToken = "";
    sessionStorage.removeItem("esto_account_token");
    accountStatus("Your previous session expired. Please sign in again.");
  }
}
async function acceptAccountSession(data) {
  accountSessionToken = data.token;
  sessionStorage.setItem("esto_account_token", data.token);
  renderAccountProfile(data.profile);
  accountStatus("Login successful. Account data is saved; uploaded avatar photos stay on this device.");
}
async function emailAccountAction(register) {
  try {
    const email = accountEl.email.value.trim();
    const password = accountEl.password.value;
    const body = { email, password };
    if (register) body.displayName = accountEl.displayName.value.trim();
    if (!email || password.length < 10) throw new Error("Enter a valid email and password with at least 10 characters.");
    accountStatus(register ? "Creating account..." : "Signing in...");
    const data = await accountRequest(register ? "/api/auth/register" : "/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    });
    await acceptAccountSession(data);
  } catch (error) { accountStatus(error.message); }
}
async function googleAccountLogin() {
  try {
    const clientId = accountEl.googleClientId.value.trim();
    if (!clientId) throw new Error("Enter your Google Web Client ID first.");
    if (!window.google?.accounts?.id) throw new Error("Google Sign-In library is still loading. Try again in a moment.");
    accountStatus("Opening Google sign-in...");
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: async (response) => {
        try {
          accountStatus("Verifying Google account...");
          const data = await accountRequest("/api/auth/google", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ credential: response.credential })
          });
          await acceptAccountSession(data);
        } catch (error) { accountStatus(error.message); }
      }
    });
    window.google.accounts.id.prompt();
  } catch (error) { accountStatus(error.message); }
}
async function saveAccountProfile() {
  try {
    const data = await accountRequest("/api/profile/me", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: accountEl.profileNameInput.value.trim(), avatarPreset: selectedAvatarPreset, clearAvatar: true })
    });
    renderAccountProfile({ ...data.profile, avatarKey: uploadedAvatarKey });
    accountStatus("Profile updated.");
  } catch (error) { accountStatus(error.message); }
}
async function uploadAccountAvatar() {
  const file = accountEl.upload.files?.[0];
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) { accountStatus("Image must be 3 MB or smaller."); return; }
  try {
    accountStatus("Uploading profile picture...");
    if (!accountProfile?.id) throw new Error("Sign in before saving a profile photo.");
    await saveLocalAvatar(accountProfile.id, file);
    uploadedAvatarKey = "local-avatar";
    accountEl.avatarPreview.src = URL.createObjectURL(file);
    accountStatus("Profile picture saved on this device. Press Save Profile to finish. It will not sync to other devices.");
  } catch (error) { accountStatus(error.message); }
}
async function logoutAccount() {
  try { await accountRequest("/api/auth/logout", { method: "POST" }); } catch {}
  accountSessionToken = "";
  sessionStorage.removeItem("esto_account_token");
  accountProfile = null;
  accountEl.profileView.classList.add("hidden");
  accountEl.authView.classList.remove("hidden");
  accountEl.toggle.textContent = "👤 Player Login / Profile";
  accountStatus("Logged out. Guest play remains available.");
}
accountEl.toggle?.addEventListener("click", () => accountEl.panel.classList.toggle("hidden"));
accountEl.login?.addEventListener("click", () => emailAccountAction(false));
accountEl.register?.addEventListener("click", () => emailAccountAction(true));
accountEl.google?.addEventListener("click", googleAccountLogin);
accountEl.save?.addEventListener("click", saveAccountProfile);
accountEl.upload?.addEventListener("change", uploadAccountAvatar);
accountEl.logout?.addEventListener("click", logoutAccount);
if (accountEl.presets) renderAvatarPresets();
el.onlineApiBase?.addEventListener("change", restoreAccountSession);
restoreAccountSession();

// Setup UI Listeners
document.querySelectorAll('#mode-group .arcade-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sound.playClick();
    document.querySelectorAll('#mode-group .arcade-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    config.mode = btn.dataset.mode;
  });
});

document.querySelectorAll('#count-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#count-group .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    config.playerCount = Number(btn.dataset.count);
  });
});

el.btnCreateRoom?.addEventListener('click', async () => {
  try { await enterOnlineRoom('', true); }
  catch (error) { setOnlineStatus(error.message); }
});
el.btnJoinRoom?.addEventListener('click', async () => {
  try {
    const code = el.onlineRoomCode.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Enter a valid 6-character room code.');
    await enterOnlineRoom(code, false);
  } catch (error) { setOnlineStatus(error.message); }
});
el.btnOnlineReady?.addEventListener('click', () => {
  try {
    const me = onlineRoomSnapshot?.players?.find((player) => player.player_id === onlinePlayerId);
    onlineClient.setReady(!me?.ready);
  } catch (error) { setOnlineStatus(error.message); }
});
el.btnOnlineStart?.addEventListener('click', () => {
  try { onlineClient.startGame(); }
  catch (error) { setOnlineStatus(error.message); }
});
el.btnOnlineLeave?.addEventListener('click', leaveOnlineRoom);
el.onlineRoomCode?.addEventListener('input', () => {
  el.onlineRoomCode.value = el.onlineRoomCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
});

el.btnStart.addEventListener('click', () => {
  sound.playClick();
  sound.stopMusic();
  startNewGame();
});
el.btnPlayAgain.addEventListener('click', () => {
  sound.playClick();
  el.winModal.classList.add('hidden');
  el.setupModal.classList.remove('hidden');
  sound.startMusic();
});
el.btnMenu.addEventListener('click', () => {
  sound.playClick();
  el.winModal.classList.add('hidden');
  el.setupModal.classList.remove('hidden');
  sound.startMusic();
});
el.btnPairMode.addEventListener('click', () => {
  if (!game || game.phase !== 'MOVE' || game.currentPlayer.isAI || (onlineMode && (!isOnlinePlayersTurn() || onlineActionPending))) return;
  const pairValid = game.getPairTokens();
  const valid = game.getValidTokens();
  if (pairValid.length === 0) return;
  sound.playClick();
  pairMode = !pairMode;
  const half = game.currentRoll / 2;
  el.btnPairMode.classList.toggle('active', pairMode);
  el.btnPairMode.textContent = (pairMode ? t('pairMoveOn') : t('pairMoveOff')).replace('{n}', half);
  const list = pairMode ? pairValid : valid;
  scene3d.setHighlights(game.currentPlayer.id, list.map((tk) => tk.id));
});

for (const [pid, btn] of Object.entries(el.sideThrowBtns)) {
  btn.addEventListener('click', () => {
    if (!game || game.phase !== 'THROW' || (onlineMode && (!isOnlinePlayersTurn() || onlineActionPending))) return;
    if (game.currentPlayer.isAI || game.currentPlayer.id !== Number(pid)) return;
    handleThrow();
  });
}

function toggleLang() {
  lang = lang === 'gu' ? 'en' : 'gu';
  if (AG && AG.storage) AG.storage.set('lang', lang);
  applyLang();
}

el.btnLang.addEventListener('click', toggleLang);
if (el.btnLobbyLang) el.btnLobbyLang.addEventListener('click', toggleLang);

function syncMusicUI(on) {
  el.btnMusic.style.opacity = on ? '1' : '0.45';
  if (el.btnLobbyMusic) el.btnLobbyMusic.style.opacity = on ? '1' : '0.45';
}

el.btnMusic.addEventListener('click', () => {
  syncMusicUI(sound.toggleMusic());
});

if (el.btnLobbyMusic) {
  el.btnLobbyMusic.addEventListener('click', (e) => {
    e.stopPropagation();
    syncMusicUI(sound.toggleMusic());
  });
}

// Start lobby music on landing page (auto or on first touch on landing page)
sound.startMusic();
el.setupModal.addEventListener('pointerdown', () => {
  if (!el.setupModal.classList.contains('hidden')) {
    sound.startMusic();
  }
}, { passive: true });

let rotLocked = false;
if (el.btnRotLock) {
  el.btnRotLock.addEventListener('click', () => {
    rotLocked = !rotLocked;
    scene3d.setRotationLocked(rotLocked);
    el.btnRotLock.textContent = rotLocked ? '🔒' : '🔓';
    showToast(rotLocked ? 'Board Rotation Locked 🔒' : 'Board Rotation Unlocked 🔓', 1400);
  });
}

el.btnSound.addEventListener('click', () => {
  sound.muted = !sound.muted;
  if (sound.muted) sound.stopMusic();
  else if (!el.setupModal.classList.contains('hidden')) sound.startMusic();
  el.btnSound.textContent = sound.muted ? '🔇' : '🔊';
});

el.btnRules.addEventListener('click', () => el.rulesModal.classList.remove('hidden'));
el.btnCloseRules.addEventListener('click', () => el.rulesModal.classList.add('hidden'));
el.btnTestBomb.addEventListener('click', () => {
  if (!game) startNewGame();
  if (game.finishOrder.length === 0) game.finishOrder = [...game.players];
  triggerBombCelebration();
});

const intro3d = new Intro3D(
  document.getElementById('splash-canvas'),
  document.getElementById('loading-3d-canvas')
);

async function runOpeningSequence() {
  await intro3d.runSplashAnimation(sound);
  el.splashScreen.classList.add('hidden');
  el.loadingScreen.classList.remove('hidden');
  let pct = 0;
  const timer = setInterval(() => {
    pct = Math.min(100, pct + 10);
    el.loadingBarFill.style.width = `${pct}%`;
    el.loadingPct.textContent = `Loading ${pct}%`;
    if (pct >= 100) {
      clearInterval(timer);
      setTimeout(() => {
        el.loadingScreen.classList.add('hidden');
        if (!onlineMode || !game) el.setupModal.classList.remove('hidden');
        sound.startMusic();
      }, 220);
    }
  }, 85);
}

applyLang();
restoreOnlineRoomSession();
runOpeningSequence();
const debugMode = new URLSearchParams(location.search).get('debug') === '1';
el.btnTestBomb?.classList.toggle('hidden', !debugMode);
window.__testBomb = debugMode ? triggerBombCelebration : undefined;

document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !onlineMode || !onlineClient) return;
  try {
    const snapshot = await onlineClient.getSnapshot();
    const revision = Number(snapshot?.state?.revision ?? -1);
    if (revision > onlineLatestRevision) {
      onlineClient.snapshot = snapshot;
      syncOnlineGame({ snapshot });
    }
  } catch (error) { setOnlineStatus(error.message || 'Room refresh failed.'); }
});
