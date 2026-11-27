export const VOICE_PACKS = [
  { key: 'modern arada', label: 'Modern Arada' },
  { key: 'modern formal', label: 'Modern Formal' },
  { key: 'fana', label: 'Fana' },
  { key: 'famharic', label: 'Amharic Female' },
  { key: 'foromifa', label: 'Afaan Oromo Female' },
  { key: 'gual', label: 'Gual' },
  { key: 'wedi', label: 'Wedi' },
  { key: 'nigus', label: 'Nigus' },
  { key: 'africaf', label: 'Africa Female' },
  { key: 'africam', label: 'Africa Male' },
  { key: 'voice', label: 'Classic Voice' },
];

export function roundToFive(value) {
  const mod = value % 5;
  return mod >= 3 ? Math.ceil(value / 5) * 5 : Math.floor(value / 5) * 5;
}

/**
 * Mirrors User\BingoController::getProfit + startGame economics identically.
 */
export function calculateRoundEconomics(playerCount, stake, clientConfig = {}) {
  const count = Number(playerCount) || 0;
  const price = Number(stake) || 0;
  if (count <= 0 || price <= 0) {
    return { reward: 0, profit: 0, winnerPrice: 0, commissionCharge: 0 };
  }

  const reward = count * price;
  let rate = 0.25;
  if (count < 6) rate = 0.05;
  else if (count < 10) rate = 0.10;
  else if (count < 15) rate = 0.15;
  else if (count < 20) rate = 0.20;

  const profit = roundToFive(reward * rate);
  const winnerPrice = roundToFive(reward - profit);

  const commPercent = Number(clientConfig?.commission ?? 20);
  const commRatio = Number.isFinite(commPercent) ? commPercent / 100 : 0.2;
  let commissionCharge = 0;

  if (!clientConfig?.testing && !clientConfig?.giveaway) {
    commissionCharge = Math.round(profit * commRatio * 100) / 100;
  } else if (clientConfig?.testing && count > 5) {
    commissionCharge = Math.round(profit * commRatio * 100) / 100;
  }

  return { reward, profit, winnerPrice, commissionCharge };
}

export function ballLetter(num) {
  const n = Number(num);
  if (n <= 15) return 'B';
  if (n <= 30) return 'I';
  if (n <= 45) return 'N';
  if (n <= 60) return 'G';
  return 'O';
}

export function shuffleBalls() {
  const pool = Array.from({ length: 75 }, (_, i) => i + 1);
  const cryptoObj = globalThis.crypto;
  for (let i = pool.length - 1; i > 0; i--) {
    let j;
    if (cryptoObj && cryptoObj.getRandomValues) {
      const arr = new Uint32Array(1);
      cryptoObj.getRandomValues(arr);
      j = arr[0] % (i + 1);
    } else {
      j = Math.floor(Math.random() * (i + 1));
    }
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

export function transposeGrid(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0 || !Array.isArray(matrix[0])) return [];
  return matrix[0].map((_, colIdx) => matrix.map((row) => row[colIdx]));
}

/**
 * Evaluates a 5x5 card grid against called numbers according to selected pattern.
 */
export function evaluateCardResult(rawGrid, calledNumbers, pattern = '1line') {
  const grid = transposeGrid(rawGrid);
  if (grid.length !== 5) {
    return { valid: false, won: false, reasons: [], grid: [], cellStates: [] };
  }

  const calledSet = new Set(calledNumbers.map((n) => String(n)));
  const isMatched = (val) => String(val) === '0' || calledSet.has(String(val));

  const matchedRows = new Set();
  const matchedCols = new Set();

  for (let r = 0; r < 5; r++) {
    if (grid[r].every((cell) => isMatched(cell))) matchedRows.add(r);
  }
  for (let c = 0; c < 5; c++) {
    if (grid.every((row) => isMatched(row[c]))) matchedCols.add(c);
  }

  const diagMain = [0, 1, 2, 3, 4].every((i) => isMatched(grid[i][i]));
  const diagAnti = [0, 1, 2, 3, 4].every((i) => isMatched(grid[4 - i][i]));
  const corners =
    isMatched(grid[0][0]) &&
    isMatched(grid[0][4]) &&
    isMatched(grid[4][0]) &&
    isMatched(grid[4][4]);
  const fullHouse = grid.every((row) => row.every((cell) => isMatched(cell)));

  const lineCount = matchedRows.size + matchedCols.size + (diagMain ? 1 : 0) + (diagAnti ? 1 : 0);
  const reasons = [];

  if (pattern === 'fullhouse') {
    if (fullHouse) reasons.push('Full House');
  } else if (pattern === '2lines') {
    if (lineCount >= 2) {
      if (matchedRows.size > 0) reasons.push(`${matchedRows.size} Row(s)`);
      if (matchedCols.size > 0) reasons.push(`${matchedCols.size} Column(s)`);
      if (diagMain || diagAnti) reasons.push('Diagonal');
    }
  } else {
    if (matchedRows.size > 0) reasons.push(`${matchedRows.size} Row(s)`);
    if (matchedCols.size > 0) reasons.push(`${matchedCols.size} Column(s)`);
    if (diagMain || diagAnti) reasons.push('Diagonal');
    if (corners) reasons.push('4 Corners');
  }

  const won = reasons.length > 0;
  const cellStates = grid.map((row, r) =>
    row.map((val, c) => {
      const hit = isMatched(val);
      const inWinLine =
        won &&
        (pattern === 'fullhouse' ||
          matchedRows.has(r) ||
          matchedCols.has(c) ||
          (diagMain && r === c) ||
          (diagAnti && r + c === 4) ||
          (pattern !== '2lines' && corners && (r === 0 || r === 4) && (c === 0 || c === 4)));
      return {
        label: String(val) === '0' ? 'FREE' : String(val),
        matched: hit,
        winning: inWinLine,
      };
    })
  );

  return {
    valid: true,
    won,
    reasons,
    grid,
    cellStates,
  };
}

/**
 * Checks card strictly against the active round's registered cards before evaluating grid.
 */
export function checkRegisteredCard({ cardNumber, roundActive, selectedCards, allCards, calledNumbers, pattern = '1line' }) {
  const num = Number(cardNumber);
  if (!roundActive) {
    return {
      status: 'unregistered',
      registered: false,
      valid: false,
      won: false,
      cardNumber: num,
      message: `No active round running. Card #${num} is not registered.`,
    };
  }

  const isRegistered = selectedCards instanceof Set ? selectedCards.has(num) : Array.isArray(selectedCards) && selectedCards.includes(num);
  if (!isRegistered) {
    return {
      status: 'unregistered',
      registered: false,
      valid: false,
      won: false,
      cardNumber: num,
      message: `Card #${num} is NOT registered in this round!`,
    };
  }

  const card = (allCards || []).find((c) => Number(c.card_number) === num);
  if (!card || !Array.isArray(card.numbers) || card.numbers.length === 0) {
    return {
      status: 'missing',
      registered: true,
      valid: false,
      won: false,
      cardNumber: num,
      message: `Card #${num} grid is missing from local SQLite cache. Refresh cards while online.`,
    };
  }

  const evalRes = evaluateCardResult(card.numbers, calledNumbers, pattern);
  return {
    ...evalRes,
    status: evalRes.won ? 'win' : 'not_win',
    registered: true,
    cardNumber: num,
    message: evalRes.won
      ? `BINGO WINNER! Card #${num} (${evalRes.reasons.join(', ')})`
      : `Card #${num} is registered, NOT a winner yet.`,
  };
}

let activeBallAudio = null;
let activeEffectAudios = [];

function playAudioFile(url, { stopExisting = false, fallbackTone = null } = {}) {
  try {
    if (stopExisting) {
      stopEffectAudios();
    }
    const audio = new Audio(url);
    audio.preload = 'auto';
    if (!stopExisting) {
      activeEffectAudios.push(audio);
    } else {
      activeBallAudio = audio;
    }
    audio.play().catch(() => {
      if (fallbackTone) playSoftBeep(fallbackTone);
    });
    return audio;
  } catch {
    if (fallbackTone) playSoftBeep(fallbackTone);
    return null;
  }
}

export function stopEffectAudios() {
  if (activeBallAudio) {
    activeBallAudio.pause();
    activeBallAudio = null;
  }
  activeEffectAudios.forEach((a) => {
    try { a.pause(); } catch {}
  });
  activeEffectAudios = [];
}

export function playBallAudio(voicePack, ballNumber) {
  const safePack = encodeURIComponent(voicePack || 'modern arada');
  playAudioFile(`/sounds/${safePack}/${ballNumber}.wav`, { stopExisting: true, fallbackTone: 660 });
}

export function playStartGameAudio() {
  playAudioFile('/sounds/nigus/start.wav', { stopExisting: false, fallbackTone: 520 });
}

export function playShuffleAudio() {
  playAudioFile('/sounds/StartupSound.opus', { stopExisting: false });
  playAudioFile('/sounds/shuffle.wav', { stopExisting: false });
}

export function playNotRegisteredAudio() {
  playAudioFile('/sounds/fana%20wend/notreg.wav', { stopExisting: true, fallbackTone: 260 });
}

export function playWinCardAudio() {
  stopEffectAudios();
  playAudioFile('/sounds/africam/fireworks.wav', { stopExisting: false });
  playAudioFile('/sounds/fana%20wend/good.wav', { stopExisting: false, fallbackTone: 880 });
}

export function playNotWinCardAudio() {
  playAudioFile('/sounds/fana%20wend/notgood.wav', { stopExisting: true, fallbackTone: 330 });
}

export function playCardCheckAudio(status) {
  if (status === 'win') {
    playWinCardAudio();
  } else if (status === 'not_win') {
    playNotWinCardAudio();
  } else if (status === 'unregistered') {
    playNotRegisteredAudio();
  }
}

function playSoftBeep(freq = 660) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.14);
  } catch {}
}
