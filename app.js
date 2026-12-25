import { STRINGS } from './js/i18n.js';
import { sound } from './js/audio.js';
import { ChomalGame, PLAYER_DEFS } from './js/game-logic.js';
import { Scene3D } from './js/scene-3d.js';
import { Intro3D } from './js/intro-3d.js';

const AG = window.AntiGem;

let lang = (AG && AG.storage) ? AG.storage.get('lang', 'gu') : 'gu';
let config = { mode: 'ai', playerCount: 4, captureGate: true, powerTiles: true };
let game = null;
let toastTimer = null;
let pairMode = false;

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
  optPowerTiles: document.getElementById('opt-power-tiles')
};

const scene3d = new Scene3D(
  document.getElementById('game-canvas'),
  (playerId, tokenId) => {
    if (!game || game.phase !== 'MOVE') return;
    if (game.currentPlayer.isAI || game.currentPlayer.id !== playerId) return;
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

function playerName(p, idx) {
  const colorName = STRINGS[lang].colors[p.id];
  if (config.mode === 'ai') {
    return idx === 0 ? `${t('you')} (${colorName})` : `${t('ai')} ${idx} (${colorName})`;
  }
  return `${t('player')} ${idx + 1} (${colorName})`;
}

function updateHUD() {
  const cp = game.currentPlayer;
  const cpIdx = game.turnIdx;
  const pDef = PLAYER_DEFS[cp.id];

  el.turnDot.style.background = pDef.hex;
  el.turnPlayer.textContent = playerName(cp, cpIdx);

  const canThrowHuman = game.phase === 'THROW' && !cp.isAI;
  el.btnPairMode.addEventListener('click', () => {
  if (!game || game.phase !== 'MOVE' || game.currentPlayer.isAI) return;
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
    const isThisTurn = canThrowHuman && Number(pid) === cp.id;
    btn.classList.toggle('hidden', !isThisTurn);
    btn.disabled = !isThisTurn;
  }

  if (game.phase === 'THROW') {
    el.turnHint.textContent = cp.isAI ? t('aiThinking') : t('yourTurnThrow');
    el.rollBadge.classList.add('hidden');
  } else if (game.phase === 'MOVE') {
    el.turnHint.textContent = cp.isAI ? t('aiThinking') : t('selectToken');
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
    const shortName = config.mode === 'ai' ? (i === 0 ? t('you') : `AI ${i}`) : `P${i + 1}`;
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
  if (!game || game.phase !== 'MOVE' || game.currentPlayer.isAI) return;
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
    if (!game || game.phase !== 'THROW') return;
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
        el.setupModal.classList.remove('hidden');
        sound.startMusic();
      }, 220);
    }
  }, 85);
}

applyLang();
runOpeningSequence();
window.__testBomb = triggerBombCelebration;
