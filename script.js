/* =========================================================
   台灣十六張麻將 － 遊戲功能（3D 版，使用 three.js）
   座位：0＝你（下方）、1＝下家（右）、2＝對家（上）、3＝上家（左）
   出牌順序：0 → 1 → 2 → 3 → 0 …
   牌的編號：0~8 萬、9~17 筒、18~26 條、27~30 東南西北、
            31 中、32 發、33 白、34~37 春夏秋冬、38~41 梅蘭竹菊
   ========================================================= */
'use strict';

/* ===== 基本設定：想改金額改這裡 ===== */
const CFG = {
  startMoney: 10000, // 起始籌碼
  base: 100,         // 底
  perTai: 20,        // 每台
  topUp: 10000,      // 每次補錢金額
  deadWall: 16,      // 牌牆剩幾張就流局
  aiDelay: 650,      // 電腦思考時間（毫秒）
  callDelay: 750     // 喊牌停頓時間（毫秒）
};

const STORE_KEY = 'tw-mahjong-16-v1';
const WIND = ['東', '南', '西', '北'];
const NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR = ['東', '南', '西', '北', '中', '發', '白'];
const FLOWER = ['春', '夏', '秋', '冬', '梅', '蘭', '竹', '菊'];
const NAMES = ['你', '阿凱', '美玲', '老王'];
const POS = ['', '下家', '對家', '上家'];
const CANCEL = { cancel: true }; // 用來中斷舊牌局的記號

const $ = id => document.getElementById(id);
const fmt = n => Math.round(n).toLocaleString('zh-TW');

/* ===== 存檔（localStorage） ===== */
function defaultSave() {
  return {
    money: [CFG.startMoney, CFG.startMoney, CFG.startMoney, CFG.startMoney],
    roundWind: 0,                          // 圈風：0 東 1 南 2 西 3 北
    handNo: 0,                             // 這一圈的第幾局（0~3）
    dealer: Math.floor(Math.random() * 4), // 莊家座位
    streak: 0,                             // 連莊次數
    next: null,                            // 下一局要套用的莊家／局數
    muted: false,
    voice: true,                           // 語音播報開關
    stats: { hands: 0, wins: 0, topUps: 0 }
  };
}

function loadSave() {
  const def = defaultSave();
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return def;
    const d = JSON.parse(raw);
    const okInt = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
    if (!Array.isArray(d.money) || d.money.length !== 4 || d.money.some(x => !Number.isFinite(x))) return def;
    if (!okInt(d.roundWind, 3) || !okInt(d.handNo, 3) || !okInt(d.dealer, 3) || !okInt(d.streak, 999)) return def;
    return Object.assign(def, d, { stats: Object.assign(def.stats, d.stats || {}) });
  } catch (e) {
    return def;
  }
}

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* 無法存檔時照常遊戲 */ }
}

let S = loadSave(); // 會存起來的資料
let G = null;       // 目前這一局的狀態
let handId = 0;     // 每開新局就 +1，用來中斷舊局的流程
let pending = null; // 正在等玩家做決定

/* ===== 音效（Web Audio API 合成，不需要音效檔） ===== */
let actx = null;
function beep(freq, dur, type, vol, delay) {
  if (S.muted) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const o = actx.createOscillator();
    const g = actx.createGain();
    const t = actx.currentTime + (delay || 0);
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.07, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(actx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  } catch (e) { /* 瀏覽器不支援音效就略過 */ }
}
const sfx = {
  tick: () => beep(880, 0.04, 'triangle', 0.04),
  discard: () => { beep(300, 0.06, 'square', 0.05); beep(180, 0.08, 'triangle', 0.06, 0.03); },
  call: () => { beep(660, 0.1, 'square', 0.05); beep(880, 0.16, 'square', 0.05, 0.1); },
  win: () => [523, 659, 784, 1047, 1319].forEach((f, i) => beep(f, 0.22, 'triangle', 0.08, i * 0.11)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => beep(f, 0.25, 'sawtooth', 0.04, i * 0.14)),
  draw: () => { beep(330, 0.2, 'sine', 0.06); beep(330, 0.3, 'sine', 0.06, 0.25); },
  coin: () => { beep(988, 0.08, 'square', 0.05); beep(1319, 0.25, 'square', 0.05, 0.08); }
};

/* ===== 語音播報（瀏覽器內建的 Web Speech API，不需要網路或音檔） ===== */
const canSpeak = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
let zhVoice = null;
function pickVoice() {
  if (!canSpeak) return;
  const vs = speechSynthesis.getVoices();
  // 優先找台灣中文的聲音，沒有的話退而求其次用其他中文聲音
  zhVoice = vs.find(v => /zh[-_]TW/i.test(v.lang)) || vs.find(v => /^zh/i.test(v.lang)) || null;
}
if (canSpeak) {
  pickVoice();
  speechSynthesis.addEventListener('voiceschanged', pickVoice);
}

// 唸出一段文字。新的一句會打斷上一句，才不會越積越多、跟不上牌局
function speak(text) {
  if (!canSpeak || !S.voice) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-TW';
    if (zhVoice) u.voice = zhVoice;
    u.rate = 1.25;
    speechSynthesis.speak(u);
  } catch (e) { /* 無法播報就略過，遊戲照常進行 */ }
}

/* =========================================================
   麻將牌的畫法（SVG）
   ========================================================= */
const C_BLUE = '#1c4fa0', C_GREEN = '#12805c', C_RED = '#c8102e', C_INK = '#14213d';

function tileName(t) {
  if (t < 9) return NUM[t] + '萬';
  if (t < 18) return NUM[t - 9] + '筒';
  if (t < 27) return NUM[t - 18] + '條';
  if (t < 34) return HONOR[t - 27];
  return FLOWER[t - 34];
}

// 筒子的一個圓
function svgDot(x, y, r, c) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${c}" stroke-width="${(r * 0.34).toFixed(1)}"/>` +
    `<circle cx="${x}" cy="${y}" r="${(r * 0.36).toFixed(1)}" fill="${c}"/>`;
}

// 條子的一根竹子
function svgStick(x, y, h, c) {
  const w = 7;
  return `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="3" fill="${c}"/>` +
    `<rect x="${x - w / 2 - 1.5}" y="${y - 1.3}" width="${w + 3}" height="2.6" rx="1.3" fill="${c}"/>` +
    `<line x1="${x}" y1="${y - h / 2 + 3}" x2="${x}" y2="${y + h / 2 - 3}" stroke="#fff" stroke-opacity=".6" stroke-width="1.2"/>`;
}

// 各張筒子的圓點位置：[x, y, 半徑, 顏色]
const PIN = [
  [[30, 40, 21, C_RED], [30, 40, 9, C_BLUE]],
  [[30, 22, 13, C_GREEN], [30, 58, 13, C_BLUE]],
  [[15, 17, 9.5, C_BLUE], [30, 40, 9.5, C_RED], [45, 63, 9.5, C_GREEN]],
  [[18, 23, 11, C_BLUE], [42, 23, 11, C_GREEN], [18, 57, 11, C_GREEN], [42, 57, 11, C_BLUE]],
  [[16, 19, 9.5, C_BLUE], [44, 19, 9.5, C_GREEN], [30, 40, 9, C_RED], [16, 61, 9.5, C_GREEN], [44, 61, 9.5, C_BLUE]],
  [[18, 16, 9, C_GREEN], [42, 16, 9, C_GREEN], [18, 40, 9, C_RED], [42, 40, 9, C_RED], [18, 64, 9, C_RED], [42, 64, 9, C_RED]],
  [[14, 11, 6.5, C_GREEN], [30, 18, 6.5, C_GREEN], [46, 25, 6.5, C_GREEN], [19, 46, 8, C_RED], [41, 46, 8, C_RED], [19, 66, 8, C_RED], [41, 66, 8, C_RED]],
  [[19, 11, 7.6, C_BLUE], [41, 11, 7.6, C_BLUE], [19, 30, 7.6, C_BLUE], [41, 30, 7.6, C_BLUE], [19, 50, 7.6, C_BLUE], [41, 50, 7.6, C_BLUE], [19, 69, 7.6, C_BLUE], [41, 69, 7.6, C_BLUE]],
  [[13, 15, 7.8, C_BLUE], [30, 15, 7.8, C_BLUE], [47, 15, 7.8, C_BLUE], [13, 40, 7.8, C_RED], [30, 40, 7.8, C_RED], [47, 40, 7.8, C_RED], [13, 65, 7.8, C_GREEN], [30, 65, 7.8, C_GREEN], [47, 65, 7.8, C_GREEN]]
];

// 各張條子的竹子位置：[x, y, 高度, 顏色]（一條另外畫成小鳥）
const SOU = [
  null,
  [[30, 22, 26, C_GREEN], [30, 58, 26, C_BLUE]],
  [[30, 21, 26, C_BLUE], [17, 59, 26, C_GREEN], [43, 59, 26, C_GREEN]],
  [[18, 22, 26, C_GREEN], [42, 22, 26, C_BLUE], [18, 58, 26, C_BLUE], [42, 58, 26, C_GREEN]],
  [[14, 21, 24, C_GREEN], [46, 21, 24, C_BLUE], [30, 40, 24, C_RED], [14, 59, 24, C_BLUE], [46, 59, 24, C_GREEN]],
  [[14, 22, 26, C_GREEN], [30, 22, 26, C_GREEN], [46, 22, 26, C_GREEN], [14, 58, 26, C_BLUE], [30, 58, 26, C_BLUE], [46, 58, 26, C_BLUE]],
  [[30, 14, 19, C_RED], [14, 40, 19, C_GREEN], [30, 40, 19, C_GREEN], [46, 40, 19, C_GREEN], [14, 65, 19, C_BLUE], [30, 65, 19, C_BLUE], [46, 65, 19, C_BLUE]],
  [[11, 22, 26, C_GREEN], [24, 22, 26, C_GREEN], [36, 22, 26, C_GREEN], [49, 22, 26, C_GREEN], [11, 58, 26, C_BLUE], [24, 58, 26, C_BLUE], [36, 58, 26, C_BLUE], [49, 58, 26, C_BLUE]],
  [[14, 14, 19, C_GREEN], [30, 14, 19, C_RED], [46, 14, 19, C_BLUE], [14, 40, 19, C_GREEN], [30, 40, 19, C_RED], [46, 40, 19, C_BLUE], [14, 66, 19, C_GREEN], [30, 66, 19, C_RED], [46, 66, 19, C_BLUE]]
];

// 牌面文字：字型直接寫在 SVG 裡，這樣轉成 3D 貼圖時樣式才不會跑掉
const SVG_FONT = `font-family="'Noto Serif TC','Source Han Serif TC','PMingLiU','DFKai-SB','Microsoft JhengHei',serif" font-weight="900" text-anchor="middle"`;
function svgText(x, y, size, color, str, sans) {
  const font = sans ? 'font-family="Arial,sans-serif" font-weight="900" text-anchor="middle"' : SVG_FONT;
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" ${font}>${str}</text>`;
}

const svgCache = {};
function tileSvg(t) {
  if (svgCache[t]) return svgCache[t];
  let s = '';
  if (t < 9) {
    // 萬子：上面數字、下面紅色「萬」
    s = svgText(30, 35, 30, C_INK, NUM[t]) + svgText(30, 70, 30, C_RED, '萬');
  } else if (t < 18) {
    s = PIN[t - 9].map(d => svgDot(d[0], d[1], d[2], d[3])).join('');
  } else if (t === 18) {
    // 一條：小鳥
    s = `<path d="M22 54 L13 73 L24 66 L30 75 L36 66 L47 73 L38 54 Z" fill="${C_BLUE}"/>` +
      `<ellipse cx="30" cy="44" rx="11" ry="15" fill="${C_GREEN}"/>` +
      `<path d="M23 42 q7 9 14 0" fill="none" stroke="#fff" stroke-width="1.6"/>` +
      `<circle cx="30" cy="23" r="9" fill="${C_RED}"/>` +
      `<path d="M38 21 l9 3.5 l-9 3.5 z" fill="#e6a100"/>` +
      `<circle cx="33" cy="21" r="2" fill="#fff"/>`;
  } else if (t < 27) {
    s = SOU[t - 18].map(d => svgStick(d[0], d[1], d[2], d[3])).join('');
  } else if (t === 33) {
    // 白板：藍色方框
    s = `<rect x="11" y="13" width="38" height="54" rx="4" fill="none" stroke="${C_BLUE}" stroke-width="4"/>` +
      `<rect x="17" y="19" width="26" height="42" rx="2" fill="none" stroke="${C_BLUE}" stroke-width="1.2"/>`;
  } else if (t < 34) {
    const col = t === 31 ? C_RED : t === 32 ? C_GREEN : C_INK;
    s = svgText(30, 57, 46, col, HONOR[t - 27]);
  } else {
    // 花牌：左上角是號碼（1~4）
    const season = t < 38;
    const col = season ? C_RED : C_GREEN;
    const n = (t - 34) % 4 + 1;
    s = `<rect x="4" y="4" width="52" height="72" rx="6" fill="none" stroke="${col}" stroke-opacity=".45" stroke-width="1.5"/>` +
      svgText(13, 20, 15, season ? C_BLUE : C_RED, n, true) +
      `<circle cx="46" cy="15" r="3" fill="${col}"/><circle cx="41" cy="12" r="2.4" fill="${col}" fill-opacity=".6"/>` +
      `<circle cx="50" cy="20" r="2.4" fill="${col}" fill-opacity=".6"/>` +
      svgText(30, 60, 34, col, FLOWER[t - 34]);
  }
  svgCache[t] = `<svg viewBox="0 0 60 80" width="60" height="80" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${s}</svg>`;
  return svgCache[t];
}

function tileHtml(t, cls, attrs) {
  return `<span class="tile ${cls || ''}" ${attrs || ''} title="${tileName(t)}">${tileSvg(t)}</span>`;
}
function backHtml(cls) {
  return `<span class="tile back ${cls || ''}"></span>`;
}

/* =========================================================
   牌的基本工具
   ========================================================= */
function counts(tiles) {
  const c = new Array(34).fill(0);
  for (const t of tiles) c[t]++;
  return c;
}

function removeTiles(hand, t, n) {
  for (let k = 0; k < (n || 1); k++) {
    const i = hand.indexOf(t);
    if (i < 0) throw new Error('手牌裡找不到 ' + tileName(t));
    hand.splice(i, 1);
  }
}

const sortHand = hand => hand.sort((a, b) => a - b);
const windOf = seat => (seat - S.dealer + 4) % 4; // 這個座位的門風

// 一組吃碰槓實際包含哪些牌
function meldTiles(m) {
  if (m.type === 'chi') return m.tiles;
  return new Array(m.type === 'pong' ? 3 : 4).fill(m.tile);
}

/* =========================================================
   胡牌判斷：挑一對當眼睛，剩下的牌三張三張拆成順子或刻子
   ========================================================= */
function canFormSets(c) {
  let i = 0;
  while (i < 34 && c[i] === 0) i++;
  if (i === 34) return true;
  if (c[i] >= 3) {
    c[i] -= 3;
    const ok = canFormSets(c);
    c[i] += 3;
    if (ok) return true;
  }
  if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--;
    const ok = canFormSets(c);
    c[i]++; c[i + 1]++; c[i + 2]++;
    if (ok) return true;
  }
  return false;
}

function isWin(c) {
  for (let i = 0; i < 34; i++) {
    if (c[i] >= 2) {
      c[i] -= 2;
      const ok = canFormSets(c);
      c[i] += 2;
      if (ok) return true;
    }
  }
  return false;
}

function isWinningHand(tiles) {
  return tiles.length % 3 === 2 && isWin(counts(tiles));
}

// 列出所有拆牌方式（算台數時要挑台數最高的那種）
function allDecomps(c) {
  const out = [];
  const collect = sets => {
    let i = 0;
    while (i < 34 && c[i] === 0) i++;
    if (i === 34) { out.push({ pair: pairTile, sets: sets.slice() }); return; }
    if (c[i] >= 3) {
      c[i] -= 3; sets.push({ k: 'p', t: i });
      collect(sets);
      sets.pop(); c[i] += 3;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--; sets.push({ k: 'c', t: i });
      collect(sets);
      sets.pop(); c[i]++; c[i + 1]++; c[i + 2]++;
    }
  };
  let pairTile = 0;
  for (let i = 0; i < 34; i++) {
    if (c[i] >= 2) {
      pairTile = i;
      c[i] -= 2;
      collect([]);
      c[i] += 2;
    }
  }
  return out;
}

/* =========================================================
   向聽數：離聽牌還差幾步（電腦牌友用來決定丟哪張）
   ========================================================= */
const suitMemo = new Map();

function suitDfs(c, i, m, t, res) {
  while (i < 9 && c[i] === 0) i++;
  if (i >= 9) { if (res[m] < t) res[m] = t; return; }
  if (c[i] >= 3) { c[i] -= 3; suitDfs(c, i, m + 1, t, res); c[i] += 3; }
  if (i <= 6 && c[i + 1] && c[i + 2]) {
    c[i]--; c[i + 1]--; c[i + 2]--;
    suitDfs(c, i, m + 1, t, res);
    c[i]++; c[i + 1]++; c[i + 2]++;
  }
  if (c[i] >= 2) { c[i] -= 2; suitDfs(c, i, m, t + 1, res); c[i] += 2; }
  if (i <= 7 && c[i + 1]) { c[i]--; c[i + 1]--; suitDfs(c, i, m, t + 1, res); c[i]++; c[i + 1]++; }
  if (i <= 6 && c[i + 2]) { c[i]--; c[i + 2]--; suitDfs(c, i, m, t + 1, res); c[i]++; c[i + 2]++; }
  const keep = c[i];
  c[i] = 0;
  suitDfs(c, i + 1, m, t, res);
  c[i] = keep;
}

// 一種花色：湊出 m 組完整的牌時，最多還能有幾組「搭子」
function suitBest(c, off) {
  let key = 0;
  for (let i = 0; i < 9; i++) key = key * 5 + c[off + i];
  let r = suitMemo.get(key);
  if (r) return r;
  r = [-1, -1, -1, -1, -1, -1];
  suitDfs(c.slice(off, off + 9), 0, 0, 0, r);
  suitMemo.set(key, r);
  return r;
}

// need＝還需要幾組牌（5 減掉已經吃碰槓的組數）；回傳 -1 代表已胡、0 代表聽牌
function shanten(c, need) {
  let best = 2 * need;
  const run = pairFlag => {
    let tot = [0, -1, -1, -1, -1, -1];
    for (let off = 0; off < 27; off += 9) {
      const r = suitBest(c, off);
      const nt = [-1, -1, -1, -1, -1, -1];
      for (let a = 0; a < 6; a++) {
        if (tot[a] < 0) continue;
        for (let b = 0; a + b < 6; b++) {
          if (r[b] < 0) continue;
          const v = tot[a] + r[b];
          if (v > nt[a + b]) nt[a + b] = v;
        }
      }
      tot = nt;
    }
    let hm = 0, ht = 0;
    for (let i = 27; i < 34; i++) {
      if (c[i] >= 3) hm++;
      else if (c[i] === 2) ht++;
    }
    for (let m = 0; m < 6; m++) {
      if (tot[m] < 0) continue;
      const mm = Math.min(m + hm, need);
      const tt = Math.min(tot[m] + ht, need - mm);
      const s = 2 * need - 2 * mm - tt - pairFlag;
      if (s < best) best = s;
    }
  };
  run(0);
  for (let i = 0; i < 34; i++) {
    if (c[i] >= 2) { c[i] -= 2; run(1); c[i] += 2; }
  }
  return best;
}

/* =========================================================
   電腦牌友的判斷
   ========================================================= */
// 這位玩家看得到的牌各有幾張（自己的手牌＋檯面上的牌）
function visibleCounts(seat) {
  const c = counts(G.players[seat].hand);
  G.players.forEach((p, i) => {
    p.discards.forEach(t => c[t]++);
    p.melds.forEach(m => {
      if (m.type === 'ankan' && i !== seat) return; // 別人的暗槓看不到
      meldTiles(m).forEach(t => c[t]++);
    });
  });
  return c;
}

function isValueHonor(seat, t) {
  return t >= 31 || t === 27 + windOf(seat) || t === 27 + S.roundWind;
}

// 這張牌值不值得留（數字越小越先丟）
function keepValue(seat, t) {
  if (t >= 27) return isValueHonor(seat, t) ? 2 : 1;
  const n = t % 9;
  return 3 + Math.min(n, 8 - n);
}

function aiDiscard(seat) {
  const p = G.players[seat];
  const need = 5 - p.melds.length;
  const c = counts(p.hand);
  let cands = [];
  for (let t = 0; t < 34; t++) {
    if (!c[t]) continue;
    c[t]--;
    cands.push({ t, s: shanten(c, need) });
    c[t]++;
  }
  const min = Math.min(...cands.map(x => x.s));
  cands = cands.filter(x => x.s === min);
  if (cands.length > 1) {
    // 平手時，挑「丟掉之後能進的牌最多」的那張
    const seen = visibleCounts(seat);
    for (const x of cands) {
      c[x.t]--;
      let u = 0;
      for (let k = 0; k < 34; k++) {
        const left = 4 - seen[k];
        if (left <= 0) continue;
        c[k]++;
        if (shanten(c, need) < x.s) u += left;
        c[k]--;
      }
      c[x.t]++;
      x.u = u;
      x.v = keepValue(seat, x.t);
    }
    cands.sort((a, b) => b.u - a.u || a.v - b.v);
  }
  return cands[0].t;
}

// 電腦自己的回合：胡、槓，或丟一張牌
function aiTurn(seat, o) {
  if (o.canHu) return { type: 'hu' };
  const p = G.players[seat];
  const need = 5 - p.melds.length;
  const c = counts(p.hand);
  const cur = shanten(c, need);
  for (const k of o.kongs) {
    let s;
    if (k.type === 'ankan') { c[k.tile] -= 4; s = shanten(c, need - 1); c[k.tile] += 4; }
    else { c[k.tile]--; s = shanten(c, need); c[k.tile]++; }
    if (s <= cur) return k;
  }
  return { type: 'discard', tile: aiDiscard(seat) };
}

// 別人打牌時，電腦要不要碰／槓
function aiClaimPong(seat, tile, wallOk) {
  const p = G.players[seat];
  const c = counts(p.hand);
  if (c[tile] < 2) return null;
  const need = 5 - p.melds.length;
  const cur = shanten(c, need);
  if (c[tile] >= 3 && wallOk) {
    c[tile] -= 3;
    const sk = shanten(c, need - 1);
    c[tile] += 3;
    if (sk <= cur) return 'kong';
  }
  c[tile] -= 2;
  const s = shanten(c, need - 1);
  c[tile] += 2;
  if (s < cur || (isValueHonor(seat, tile) && s <= cur)) return 'pong';
  return null;
}

// 可以怎麼吃：回傳要從手牌拿出來的兩張牌
function chiOptions(hand, tile) {
  if (tile >= 27) return [];
  const n = tile % 9;
  const has = t => hand.includes(t);
  const out = [];
  if (n >= 2 && has(tile - 2) && has(tile - 1)) out.push([tile - 2, tile - 1]);
  if (n >= 1 && n <= 7 && has(tile - 1) && has(tile + 1)) out.push([tile - 1, tile + 1]);
  if (n <= 6 && has(tile + 1) && has(tile + 2)) out.push([tile + 1, tile + 2]);
  return out;
}

function aiClaimChi(seat, tile) {
  const p = G.players[seat];
  const need = 5 - p.melds.length;
  const c = counts(p.hand);
  const cur = shanten(c, need);
  let best = null;
  for (const use of chiOptions(p.hand, tile)) {
    c[use[0]]--; c[use[1]]--;
    const s = shanten(c, need - 1);
    c[use[0]]++; c[use[1]]++;
    if (s < cur && (!best || s < best.s)) best = { s, use };
  }
  return best ? best.use : null;
}

/* =========================================================
   流程控制小工具
   ========================================================= */
function sleep(ms) {
  const my = handId;
  return new Promise((resolve, reject) => {
    setTimeout(() => (my === handId ? resolve() : reject(CANCEL)), ms);
  });
}

function waitHuman() {
  return new Promise((resolve, reject) => { pending = { resolve, reject }; });
}

// 玩家做了決定
function answer(value) {
  if (!pending) return;
  const p = pending;
  pending = null;
  G.humanOpts = null;
  G.selected = null;
  p.resolve(value);
}

function cancelPending() {
  if (pending) { const p = pending; pending = null; p.reject(CANCEL); }
}

function setMsg(text) { G.msg = text; }

// 喊牌：在那位玩家的面板上跳出「碰！」之類的字
async function announce(seat, text) {
  const el = $('call' + seat);
  el.textContent = text;
  el.classList.remove('show');
  void el.offsetWidth; // 讓動畫可以重新播放
  el.classList.add('show');
  sfx.call();
  speak(text);
  render();
  await sleep(CFG.callDelay);
}

/* =========================================================
   開局與發牌
   ========================================================= */
function newHandState() {
  return {
    wall: [],
    players: [0, 1, 2, 3].map(() => ({ hand: [], melds: [], flowers: [], discards: [] })),
    cur: S.dealer,
    phase: 'play',     // play＝進行中、over＝這局結束
    drawn: null,       // 剛摸到的牌
    lastDiscard: null, // 最新打出的牌
    humanOpts: null,   // 目前玩家可以按的按鈕
    selected: null,    // 玩家選取中的手牌位置
    noCalls: true,     // 這局還沒有人吃碰槓
    turns: [0, 0, 0, 0],
    discardCount: 0,
    result: null,
    msg: ''
  };
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function startHand() {
  cancelPending();
  handId++;
  $('resultModal').hidden = true;

  // 套用上一局結算後的莊家與局數
  if (S.next) {
    S.dealer = S.next.dealer;
    S.handNo = S.next.handNo;
    S.roundWind = S.next.roundWind;
    S.streak = S.next.streak;
    S.next = null;
  }
  // 電腦牌友輸光了就自動補滿，才不會散場
  for (let i = 1; i < 4; i++) if (S.money[i] <= 0) S.money[i] = CFG.startMoney;

  G = newHandState();

  if (S.money[0] <= 0) {
    G.phase = 'over';
    setMsg('籌碼用完了！請按上方的「＋」補錢，再按「下一局」。');
    save();
    render();
    return;
  }

  // 洗牌：34 種牌各 4 張，加上 8 張花牌，共 144 張
  const wall = [];
  for (let t = 0; t < 34; t++) for (let k = 0; k < 4; k++) wall.push(t);
  for (let t = 34; t < 42; t++) wall.push(t);
  G.wall = shuffle(wall);

  // 每人發 16 張（從莊家開始）
  for (let r = 0; r < 16; r++) {
    for (let k = 0; k < 4; k++) G.players[(S.dealer + k) % 4].hand.push(G.wall.shift());
  }
  // 開局補花（從莊家開始，補到手上沒有花為止）
  for (let k = 0; k < 4; k++) {
    const p = G.players[(S.dealer + k) % 4];
    for (;;) {
      const fl = p.hand.filter(t => t >= 34);
      if (!fl.length) break;
      p.hand = p.hand.filter(t => t < 34);
      p.flowers.push(...fl);
      for (let n = 0; n < fl.length; n++) p.hand.push(G.wall.pop());
    }
    sortHand(p.hand);
  }

  setMsg(`${WIND[S.roundWind]}風圈 ${WIND[S.handNo]}局開始，莊家是${NAMES[S.dealer]}`);
  save();
  render();

  runHand().catch(e => {
    if (e === CANCEL) return;
    console.error(e);
    G.phase = 'over';
    setMsg('牌局發生錯誤，請按「下一局」重新發牌。');
    render();
  });
}

/* =========================================================
   牌局主流程
   ========================================================= */
// 摸一張牌（摸到花會自動補花）；牌牆摸完回傳 null
async function drawFor(seat, fromTail) {
  const p = G.players[seat];
  for (;;) {
    if (G.wall.length <= CFG.deadWall) return null;
    const t = fromTail ? G.wall.pop() : G.wall.shift();
    if (t < 34) {
      p.hand.push(t);
      sortHand(p.hand);
      return t;
    }
    p.flowers.push(t);
    fromTail = true;
    await announce(seat, '補花');
    if (p.flowers.length === 8) return -1; // 八仙過海
  }
}

// 這位玩家現在可以槓哪些牌
function kongOptions(seat) {
  if (G.wall.length <= CFG.deadWall) return [];
  const p = G.players[seat];
  const c = counts(p.hand);
  const out = [];
  for (let t = 0; t < 34; t++) if (c[t] === 4) out.push({ type: 'ankan', tile: t });
  p.melds.forEach(m => { if (m.type === 'pong' && c[m.tile] > 0) out.push({ type: 'addkong', tile: m.tile }); });
  return out;
}

async function runHand() {
  let cur = S.dealer;
  let needDraw = true;    // 這個回合要不要先摸牌
  let fromTail = false;   // 是否從牌尾補牌（槓之後）
  let afterKong = false;  // 這張牌是不是槓後補來的
  let restricted = false; // 剛吃／碰完，只能打牌

  for (;;) {
    G.cur = cur;
    const p = G.players[cur];
    let drawn = null;

    if (needDraw) {
      drawn = await drawFor(cur, fromTail);
      fromTail = false;
      if (drawn === null) return finishDraw();
      if (drawn === -1) return finishWin({ winner: cur, selfDraw: true, eight: true });
      G.turns[cur]++;
    }
    G.drawn = drawn;

    const canHu = needDraw && isWinningHand(p.hand);
    const kongs = restricted ? [] : kongOptions(cur);

    let act;
    if (cur === 0) {
      act = await humanTurn({ canHu, kongs });
    } else {
      setMsg(`${NAMES[cur]} 思考中…`);
      render();
      await sleep(CFG.aiDelay);
      act = aiTurn(cur, { canHu, kongs });
    }

    // --- 自摸 ---
    if (act.type === 'hu') {
      return finishWin({
        winner: cur, selfDraw: true, winTile: drawn, afterKong,
        lastTile: G.wall.length <= CFG.deadWall,
        heaven: cur === S.dealer && G.discardCount === 0 && G.noCalls,
        earth: cur !== S.dealer && G.turns[cur] === 1 && G.noCalls && p.discards.length === 0
      });
    }

    // --- 暗槓 ---
    if (act.type === 'ankan') {
      removeTiles(p.hand, act.tile, 4);
      p.melds.push({ type: 'ankan', tile: act.tile });
      G.noCalls = false;
      G.drawn = null;
      await announce(cur, '暗槓');
      needDraw = true; fromTail = true; afterKong = true; restricted = false;
      continue;
    }

    // --- 加槓（把碰的牌補成槓），別人可以搶槓 ---
    if (act.type === 'addkong') {
      removeTiles(p.hand, act.tile, 1);
      G.drawn = null;
      await announce(cur, '加槓');
      const robber = await checkRobKong(cur, act.tile);
      if (robber !== null) {
        return finishWin({ winner: robber, selfDraw: false, discarder: cur, winTile: act.tile, robKong: true });
      }
      p.melds.find(m => m.type === 'pong' && m.tile === act.tile).type = 'kong';
      G.noCalls = false;
      needDraw = true; fromTail = true; afterKong = true; restricted = false;
      continue;
    }

    // --- 打出一張牌 ---
    const tile = act.tile;
    removeTiles(p.hand, tile, 1);
    p.discards.push(tile);
    G.discardCount++;
    G.lastDiscard = { seat: cur, tile };
    G.drawn = null;
    afterKong = false;
    sfx.discard();
    speak(tileName(tile)); // 語音播報打出的牌
    setMsg(`${NAMES[cur]} 打出 ${tileName(tile)}`);
    render();

    // 其他人要不要胡、碰、槓、吃
    const claim = await resolveClaims(cur, tile);
    if (claim) {
      if (claim.type === 'hu') {
        return finishWin({
          winner: claim.seat, selfDraw: false, discarder: cur, winTile: tile,
          lastTile: G.wall.length <= CFG.deadWall
        });
      }
      p.discards.pop(); // 這張牌被拿走了
      G.lastDiscard = null;
      G.noCalls = false;
      const q = G.players[claim.seat];
      if (claim.type === 'pong') {
        removeTiles(q.hand, tile, 2);
        q.melds.push({ type: 'pong', tile });
        await announce(claim.seat, '碰');
        needDraw = false; restricted = true;
      } else if (claim.type === 'kong') {
        removeTiles(q.hand, tile, 3);
        q.melds.push({ type: 'kong', tile });
        await announce(claim.seat, '槓');
        needDraw = true; fromTail = true; afterKong = true; restricted = false;
      } else {
        removeTiles(q.hand, claim.use[0], 1);
        removeTiles(q.hand, claim.use[1], 1);
        q.melds.push({ type: 'chi', tiles: [tile, claim.use[0], claim.use[1]].sort((a, b) => a - b) });
        await announce(claim.seat, '吃');
        needDraw = false; restricted = true;
      }
      cur = claim.seat;
      continue;
    }

    // 沒人要，換下一家
    await sleep(120);
    cur = (cur + 1) % 4;
    needDraw = true; fromTail = false; afterKong = false; restricted = false;
  }
}

// 有人打牌後，依「胡 ＞ 碰／槓 ＞ 吃」的順序決定誰拿走
async function resolveClaims(from, tile) {
  const order = [1, 2, 3].map(i => (from + i) % 4);
  const huSeats = order.filter(s => isWinningHand(G.players[s].hand.concat(tile)));
  const wallOk = G.wall.length > CFG.deadWall;

  // 先問玩家（如果有電腦排在玩家前面可以胡，就輪不到玩家）
  let choice = null;
  if (from !== 0) {
    const h = G.players[0];
    const c = counts(h.hand);
    const opts = {
      hu: huSeats.includes(0),
      pong: c[tile] >= 2,
      kong: c[tile] >= 3 && wallOk,
      chis: order[0] === 0 ? chiOptions(h.hand, tile) : []
    };
    const aiHuFirst = huSeats.length > 0 && huSeats[0] !== 0;
    if (!aiHuFirst && (opts.hu || opts.pong || opts.kong || opts.chis.length)) {
      choice = await humanClaim(opts, tile, from);
    }
  }

  for (const s of huSeats) {
    if (s !== 0) return { type: 'hu', seat: s };
    if (choice && choice.type === 'hu') return { type: 'hu', seat: 0 };
  }

  if (choice && (choice.type === 'pong' || choice.type === 'kong')) return { type: choice.type, seat: 0 };
  for (const s of order) {
    if (s === 0) continue;
    const d = aiClaimPong(s, tile, wallOk);
    if (d) return { type: d, seat: s };
  }

  if (choice && choice.type === 'chi') return { type: 'chi', seat: 0, use: choice.use };
  const nx = order[0];
  if (nx !== 0) {
    const use = aiClaimChi(nx, tile);
    if (use) return { type: 'chi', seat: nx, use };
  }
  return null;
}

// 有人加槓時，檢查有沒有人可以搶槓胡
async function checkRobKong(from, tile) {
  for (let i = 1; i <= 3; i++) {
    const s = (from + i) % 4;
    if (!isWinningHand(G.players[s].hand.concat(tile))) continue;
    if (s !== 0) return s;
    const choice = await humanClaim({ hu: true, pong: false, kong: false, chis: [], rob: true }, tile, from);
    if (choice.type === 'hu') return 0;
  }
  return null;
}

/* =========================================================
   玩家操作
   ========================================================= */
// 輪到玩家：可以胡、槓，或點牌打出
function humanTurn(o) {
  const buttons = [];
  if (o.canHu) buttons.push({ label: '胡（自摸）', cls: 'act-hu', value: { type: 'hu' } });
  o.kongs.forEach(k => {
    buttons.push({
      label: (k.type === 'ankan' ? '暗槓 ' : '加槓 ') + tileHtml(k.tile),
      cls: '', value: k
    });
  });
  G.humanOpts = { mode: 'turn', buttons, hint: '👉 輪到你了：<b>點一張牌</b>選取，<b>再點一次</b>打出' };
  G.selected = null;
  setMsg(o.canHu ? '你可以胡牌了！' : '輪到你出牌');
  render();
  if (o.canHu) sfx.coin();
  return waitHuman();
}

// 別人打牌：玩家可以胡、槓、碰、吃，或過
function humanClaim(o, tile, from) {
  const buttons = [];
  const pic = tileHtml(tile); // 對方打出的那張牌（圖）
  if (o.hu) buttons.push({ label: (o.rob ? '胡（搶槓）' : '胡 ') + pic, cls: 'act-hu', value: { type: 'hu' } });
  if (o.kong) buttons.push({ label: '槓 ' + pic.repeat(4), cls: '', value: { type: 'kong' } });
  if (o.pong) buttons.push({ label: '碰 ' + pic.repeat(3), cls: '', value: { type: 'pong' } });
  o.chis.forEach(use => {
    const three = [tile, use[0], use[1]].sort((a, b) => a - b);
    buttons.push({ label: '吃 ' + three.map(t => tileHtml(t)).join(''), cls: '', value: { type: 'chi', use } });
  });
  buttons.push({ label: '過', cls: 'act-pass', value: { type: 'pass' } });
  // 提示放在按鈕前面，並把那張牌用圖顯示出來
  G.humanOpts = {
    mode: 'claim', buttons, hintFirst: true,
    hint: `${NAMES[from]} ${o.rob ? '加槓' : '打出'} ${pic} <b>${tileName(tile)}</b>，要嗎？`
  };
  setMsg(`${NAMES[from]} ${o.rob ? '加槓' : '打出'} ${tileName(tile)}，等你決定`);
  render();
  sfx.tick();
  return waitHuman();
}

/* =========================================================
   算台數
   ========================================================= */
function scoreWin(w) {
  const p = G.players[w.winner];
  const seatW = windOf(w.winner);
  const roundW = S.roundWind;

  if (w.eight) return { items: [{ name: '八仙過海', tai: 8 }], total: 8 };

  // --- 花牌 ---
  const flowerItems = [];
  const hasSeasons = p.flowers.filter(f => f < 38).length === 4;
  const hasPlants = p.flowers.filter(f => f >= 38).length === 4;
  if (hasSeasons) flowerItems.push({ name: '花槓（春夏秋冬）', tai: 2 });
  if (hasPlants) flowerItems.push({ name: '花槓（梅蘭竹菊）', tai: 2 });
  p.flowers.forEach(f => {
    if (f < 38 ? hasSeasons : hasPlants) return;
    if ((f - 34) % 4 === seatW) flowerItems.push({ name: `正花（${FLOWER[f - 34]}）`, tai: 1 });
  });

  // --- 胡牌時的手牌（含胡的那張） ---
  const hand = p.hand.slice();
  if (!w.selfDraw) hand.push(w.winTile);

  // --- 聽幾種牌 ---
  const before = hand.slice();
  removeTiles(before, w.winTile, 1);
  const cb = counts(before);
  let waits = 0;
  for (let t = 0; t < 34; t++) {
    if (cb[t] >= 4) continue;
    cb[t]++;
    if (isWin(cb)) waits++;
    cb[t]--;
  }

  // --- 花色 ---
  const all = hand.concat(...p.melds.map(meldTiles));
  const suits = new Set(all.filter(t => t < 27).map(t => Math.floor(t / 9)));
  const hasHonor = all.some(t => t >= 27);
  const exposed = p.melds.filter(m => m.type !== 'ankan');
  const menqing = exposed.length === 0;
  const allCalled = p.melds.length === 5 && exposed.length === 5 && !w.selfDraw; // 全求人

  // --- 每一種拆牌方式都算一次，取台數最高的 ---
  let best = null;
  for (const d of allDecomps(counts(hand))) {
    const items = [];
    const add = (name, tai) => items.push({ name, tai });

    // 整理成五組牌
    const sets = p.melds.map(m => (m.type === 'chi'
      ? { pung: false, t: m.tiles[0], concealed: false }
      : { pung: true, t: m.tile, concealed: m.type === 'ankan' }));
    const winInChow = d.sets.some(s => s.k === 'c' && w.winTile >= s.t && w.winTile <= s.t + 2);
    d.sets.forEach(s => {
      if (s.k === 'c') sets.push({ pung: false, t: s.t, concealed: true });
      else sets.push({ pung: true, t: s.t, concealed: w.selfDraw || s.t !== w.winTile || winInChow });
    });
    const pungs = sets.filter(s => s.pung);
    const hasPung = t => pungs.some(s => s.t === t);

    // 天胡／地胡／門清／自摸
    if (w.heaven) add('天胡', 24);
    else if (w.earth) add('地胡', 16);
    else if (menqing && w.selfDraw) add('門清自摸', 3);
    else if (menqing) add('門清', 1);
    else if (w.selfDraw) add('自摸', 1);

    if (w.robKong) add('搶槓', 1);
    if (w.afterKong) add('槓上開花', 1);
    if (w.lastTile && w.selfDraw) add('海底撈月', 1);
    if (w.lastTile && !w.selfDraw && !w.robKong) add('河底撈魚', 1);

    // 風牌
    const nWind = [27, 28, 29, 30].filter(hasPung).length;
    if (nWind === 4) add('大四喜', 16);
    else if (nWind === 3 && d.pair >= 27 && d.pair <= 30) add('小四喜', 8);
    else {
      if (hasPung(27 + roundW)) add(`圈風（${WIND[roundW]}）`, 1);
      if (hasPung(27 + seatW)) add(`門風（${WIND[seatW]}）`, 1);
    }

    // 三元牌
    const nDragon = [31, 32, 33].filter(hasPung).length;
    if (nDragon === 3) add('大三元', 8);
    else if (nDragon === 2 && d.pair >= 31) add('小三元', 4);
    else [31, 32, 33].forEach(t => { if (hasPung(t)) add(`三元牌（${HONOR[t - 27]}）`, 1); });

    // 花色
    const allHonor = suits.size === 0;
    if (allHonor) add('字一色', 16);
    else if (suits.size === 1 && !hasHonor) add('清一色', 8);
    else if (suits.size === 1) add('混一色', 4);

    // 刻子類
    if (pungs.length === 5 && !allHonor) add('碰碰胡', 4);
    const nConcealed = pungs.filter(s => s.concealed).length;
    if (nConcealed === 5) add('五暗刻', 8);
    else if (nConcealed === 4) add('四暗刻', 5);
    else if (nConcealed === 3) add('三暗刻', 2);

    // 平胡、全求人、獨聽
    if (pungs.length === 0 && !hasHonor && p.flowers.length === 0 && !w.selfDraw && waits >= 2) add('平胡', 2);
    if (allCalled) add('全求人', 2);
    else if (waits === 1) add('獨聽', 1);

    items.push(...flowerItems);
    const total = items.reduce((sum, x) => sum + x.tai, 0);
    if (!best || total > best.total) best = { items, total };
  }
  return best || { items: flowerItems, total: flowerItems.reduce((s, x) => s + x.tai, 0) };
}

/* =========================================================
   結算
   ========================================================= */
function nextDealerState() {
  let handNo = S.handNo + 1;
  let roundWind = S.roundWind;
  if (handNo >= 4) { handNo = 0; roundWind = (roundWind + 1) % 4; }
  return { dealer: (S.dealer + 1) % 4, handNo, roundWind, streak: 0 };
}

function finishWin(w) {
  const sc = scoreWin(w);
  const dealer = S.dealer;
  const streak = S.streak;
  const payers = w.selfDraw ? [0, 1, 2, 3].filter(i => i !== w.winner) : [w.discarder];

  // 每位付錢的人：底 ＋（台數 ＋ 莊家相關台數）× 每台
  const pays = payers.map(seat => {
    const extra = (w.winner === dealer || seat === dealer) ? 1 + 2 * streak : 0;
    const tai = sc.total + extra;
    return { seat, extra, tai, amt: CFG.base + tai * CFG.perTai };
  });
  const delta = [0, 0, 0, 0];
  pays.forEach(x => { delta[x.seat] -= x.amt; delta[w.winner] += x.amt; });
  S.money = S.money.map((m, i) => m + delta[i]);

  S.stats.hands++;
  if (w.winner === 0) S.stats.wins++;
  // 莊家胡牌就連莊，否則換下一家當莊
  S.next = w.winner === dealer
    ? { dealer, handNo: S.handNo, roundWind: S.roundWind, streak: streak + 1 }
    : nextDealerState();

  endHand({ type: 'win', w, sc, pays, delta, streak });
  $('call' + w.winner).textContent = w.selfDraw ? '自摸！' : '胡！';
  speak(`${NAMES[w.winner]}${w.selfDraw ? '自摸' : '胡牌'}`);
  $('call' + w.winner).classList.remove('show');
  void $('call' + w.winner).offsetWidth;
  $('call' + w.winner).classList.add('show');
  if (w.winner === 0) sfx.win();
  else if (delta[0] < 0) sfx.lose();
  else sfx.call();
}

function finishDraw() {
  S.stats.hands++;
  S.next = { dealer: S.dealer, handNo: S.handNo, roundWind: S.roundWind, streak: S.streak + 1 };
  endHand({ type: 'draw' });
  speak('流局');
  sfx.draw();
}

function endHand(result) {
  G.phase = 'over';
  G.humanOpts = null;
  G.selected = null;
  G.drawn = null;
  G.result = result;
  setMsg(result.type === 'draw' ? '流局！牌摸完了，沒有人胡牌。' : `${NAMES[result.w.winner]} 胡牌！`);
  save();
  render();
  const my = handId;
  setTimeout(() => { if (my === handId) showResult(); }, 900);
}

function showResult() {
  const r = G.result;
  if (!r) return;
  let html = '';

  if (r.type === 'draw') {
    html = `<h2 class="res-title">流局</h2>
      <p class="rules-p">牌摸完了，沒有人胡牌，這局不算錢。<br>莊家 ${NAMES[S.dealer]} 繼續連莊。</p>`;
  } else {
    const w = r.w;
    const p = G.players[w.winner];
    let title, cls;
    if (w.winner === 0) {
      title = w.selfDraw ? '🎉 你自摸了！' : `🎉 你胡了！（${NAMES[w.discarder]} 放槍）`;
      cls = 'good';
    } else if (w.selfDraw) {
      title = `${NAMES[w.winner]} 自摸`; cls = 'bad';
    } else if (w.discarder === 0) {
      title = `${NAMES[w.winner]} 胡牌，你放槍了…`; cls = 'bad';
    } else {
      title = `${NAMES[w.winner]} 胡牌（${NAMES[w.discarder]} 放槍）`; cls = '';
    }

    // 胡牌者的牌：吃碰槓、手牌、胡的那張、花牌
    const hand = p.hand.slice();
    if (w.selfDraw && !w.eight) removeTiles(hand, w.winTile, 1);
    const groups = p.melds.map(m => `<span class="grp">${meldTiles(m).map(t => tileHtml(t)).join('')}</span>`);
    if (hand.length) groups.push(`<span class="grp">${hand.map(t => tileHtml(t)).join('')}</span>`);
    if (!w.eight) groups.push(`<span class="grp">${tileHtml(w.winTile, 'win')}</span>`);
    if (p.flowers.length) groups.push(`<span class="grp">${p.flowers.map(t => tileHtml(t)).join('')}</span>`);

    // 台數明細
    const lines = r.sc.items.map(x => `<li><span>${x.name}</span><b>${x.tai} 台</b></li>`);
    if (!r.sc.items.length) lines.push('<li class="note"><span>沒有台數（只算底）</span><b>0 台</b></li>');
    lines.push(`<li class="total"><span>牌型合計</span><b>${r.sc.total} 台</b></li>`);
    const dealerExtra = 1 + 2 * r.streak;
    if (r.pays.some(x => x.extra)) {
      const who = w.winner === S.dealer ? '胡牌者是莊家，每位付錢的人' : `莊家 ${NAMES[S.dealer]}`;
      const detail = r.streak ? `莊家 1 台＋連${r.streak}拉${r.streak} ${2 * r.streak} 台` : '莊家 1 台';
      lines.push(`<li class="note"><span>${who}另加：${detail}</span><b>+${dealerExtra} 台</b></li>`);
    }

    // 輸贏金額
    const rows = [0, 1, 2, 3].map(i => {
      const d = r.delta[i];
      const pay = r.pays.find(x => x.seat === i);
      const note = i === w.winner ? '胡牌' : pay ? `${CFG.base} + ${pay.tai} 台 × ${CFG.perTai}` : '—';
      const dTxt = d > 0 ? `<span class="plus">+${fmt(d)}</span>` : d < 0 ? `<span class="minus">−${fmt(-d)}</span>` : '0';
      return `<tr><td>${NAMES[i]}${i === S.dealer ? '（莊）' : ''}</td><td>${note}</td><td>${dTxt}</td><td>$${fmt(S.money[i])}</td></tr>`;
    });

    html = `<h2 class="res-title ${cls}">${title}</h2>
      <div class="res-tiles">${groups.join('')}</div>
      <ul class="tai-list">${lines.join('')}</ul>
      <table class="pay-table">
        <tr><th>玩家</th><th>計算</th><th>輸贏</th><th>目前籌碼</th></tr>
        ${rows.join('')}
      </table>
      <p class="res-note">算法：每位付錢的人付「底 ${CFG.base} ＋ 台數 × ${CFG.perTai}」。</p>`;
  }

  if (S.money[0] <= 0) html += '<p class="res-note minus">你的籌碼用完了！關閉後請按上方的「＋」補錢。</p>';
  $('resultContent').innerHTML = html;
  $('resultModal').hidden = false;
}

/* =========================================================
   3D 牌桌（three.js）
   three.js 是用 npm 安裝，再打包成 vendor/three.global.js，
   所以這裡可以直接使用全域的 THREE，不需要 import。
   - 主場景：牌桌、三位電腦的手牌、四家的吃碰槓／花牌／牌河
   - 手牌場景：我的手牌（固定貼在畫面最下方，方便點選）
   ========================================================= */
const TILE_W = 1, TILE_H = 1.34, TILE_D = 0.62; // 一張牌的寬、高、厚
const TABLE_HALF = 12.2;  // 牌桌半邊長
const HAND_Z = 11.3;      // 手牌離桌心的距離
const MELD_Z = 9.7;       // 吃碰槓與花牌那一排
const MELD_SCALE = 0.78;
const DISCARD_Z = 3.9;    // 牌河第一排
const BAR_H = 58;         // 手牌上方按鈕列的高度（像素）

const stage = $('stage');
const canvas = $('gl');

// 找不到 three.js 檔案時，顯示看得懂的提示，不要整頁空白
if (typeof THREE === 'undefined') {
  $('nogl').textContent = '找不到 3D 函式庫（vendor/three.global.js）。請確認 vendor 資料夾有和 index.html 放在一起。';
  $('nogl').hidden = false;
  throw new Error('找不到 vendor/three.global.js');
}

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.autoClear = false;
} catch (e) {
  $('nogl').hidden = false;
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 300);
const hudScene = new THREE.Scene();
const hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 2000);
hudCam.position.z = 1000;

// --- 燈光 ---
scene.add(new THREE.AmbientLight(0xcfe2ff, 1.25));
const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(8, 26, 14);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 80 });
sun.shadow.bias = -0.0006;
scene.add(sun);
hudScene.add(new THREE.AmbientLight(0xffffff, 1.4));
const hudSun = new THREE.DirectionalLight(0xffffff, 1.6);
hudSun.position.set(0, 500, 800);
hudScene.add(hudSun);

// --- 牌桌：桌面、格線、霓虹邊框 ---
const table = new THREE.Mesh(
  new THREE.PlaneGeometry(TABLE_HALF * 2, TABLE_HALF * 2),
  new THREE.MeshStandardMaterial({ color: 0x0b1c33, roughness: 0.92 })
);
table.rotation.x = -Math.PI / 2;
table.receiveShadow = true;
scene.add(table);

const grid = new THREE.GridHelper(TABLE_HALF * 2, 20, 0x1d5f85, 0x143a57);
grid.position.y = 0.01;
grid.material.transparent = true;
grid.material.opacity = 0.55;
scene.add(grid);

const neonMat = new THREE.MeshBasicMaterial({ color: 0x22e3ff });
[[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(([x, z]) => {
  const len = TABLE_HALF * 2 + 0.5;
  const bar = new THREE.Mesh(new THREE.BoxGeometry(x === 0 ? len : 0.25, 0.3, x === 0 ? 0.25 : len), neonMat);
  bar.position.set(x * (TABLE_HALF + 0.12), 0.15, z * (TABLE_HALF + 0.12));
  scene.add(bar);
});

// --- 桌心的圓牌：顯示圈風、局數、剩餘牌數 ---
const plateCv = document.createElement('canvas');
plateCv.width = plateCv.height = 256;
const plateTex = new THREE.CanvasTexture(plateCv);
plateTex.colorSpace = THREE.SRGBColorSpace;
const plate = new THREE.Mesh(
  new THREE.PlaneGeometry(5.4, 5.4),
  new THREE.MeshBasicMaterial({ map: plateTex, transparent: true })
);
plate.rotation.x = -Math.PI / 2;
plate.position.y = 0.03;
scene.add(plate);

let plateKey = '';
function drawPlate() {
  const left = Math.max(0, G.wall.length - CFG.deadWall);
  const key = `${S.roundWind}-${S.handNo}-${left}`;
  if (key === plateKey) return;
  plateKey = key;
  const g = plateCv.getContext('2d');
  g.clearRect(0, 0, 256, 256);
  g.beginPath();
  g.arc(128, 128, 120, 0, Math.PI * 2);
  g.fillStyle = 'rgba(5, 12, 24, 0.92)';
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#22e3ff';
  g.stroke();
  g.textAlign = 'center';
  g.font = '900 50px "Microsoft JhengHei", sans-serif';
  g.fillStyle = '#22e3ff';
  g.fillText(`${WIND[S.roundWind]}風圈`, 128, 96);
  g.font = '700 38px "Microsoft JhengHei", sans-serif';
  g.fillStyle = '#ffffff';
  g.fillText(`${WIND[S.handNo]}局`, 128, 146);
  g.font = '700 30px "Microsoft JhengHei", sans-serif';
  g.fillStyle = '#ffc53d';
  g.fillText(`剩 ${left} 張`, 128, 196);
  plateTex.needsUpdate = true;
}

// --- 麻將牌的模型與材質 ---
const tileGeo = new THREE.BoxGeometry(TILE_W, TILE_H, TILE_D);
const sideMat = new THREE.MeshStandardMaterial({ color: 0xeef3f8, roughness: 0.35 });
const backMat = new THREE.MeshStandardMaterial({ color: 0x1173b8, roughness: 0.3, emissive: 0x0a4f86, emissiveIntensity: 0.7 });
const blankMats = [sideMat, sideMat, sideMat, sideMat, sideMat, backMat]; // 看不到牌面的牌

// 牌面貼圖：把 SVG 牌面畫到小畫布上，再貼到 3D 方塊正面
const faceTex = {};
function faceTexture(t) {
  if (faceTex[t]) return faceTex[t];
  const cv = document.createElement('canvas');
  cv.width = 150;
  cv.height = 200;
  const g = cv.getContext('2d');
  const paintBg = () => {
    const gr = g.createLinearGradient(0, 0, 150, 200);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(1, '#e6edf4');
    g.fillStyle = gr;
    g.fillRect(0, 0, 150, 200);
  };
  paintBg();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (renderer) tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const img = new Image();
  img.onload = () => { paintBg(); g.drawImage(img, 7, 9, 136, 182); tex.needsUpdate = true; };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(tileSvg(t));
  faceTex[t] = tex;
  return tex;
}

const matCache = {};
function matsFor(t) {
  if (t === null) return blankMats;
  if (!matCache[t]) {
    const face = new THREE.MeshStandardMaterial({ map: faceTexture(t), roughness: 0.35 });
    matCache[t] = [sideMat, sideMat, sideMat, sideMat, face, backMat];
  }
  return matCache[t];
}

// 在牌桌上放一張牌。mode：stand＝立著、up＝正面朝上平放、down＝蓋著平放
function placeTile(group, t, x, z, mode, scale) {
  const m = new THREE.Mesh(tileGeo, matsFor(t));
  m.scale.setScalar(scale);
  if (mode === 'stand') {
    m.position.set(x, TILE_H * scale / 2, z);
  } else {
    m.rotation.x = mode === 'up' ? -Math.PI / 2 : Math.PI / 2;
    m.position.set(x, TILE_D * scale / 2, z);
  }
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

// --- 四個座位（把整組轉向，每位玩家都用同一套擺法） ---
const seatGroups = [0, Math.PI / 2, Math.PI, -Math.PI / 2].map(angle => {
  const g = new THREE.Group();
  g.rotation.y = angle;
  scene.add(g);
  return g;
});

// 最新打出的牌底下的粉紅光墊
const marker = new THREE.Mesh(
  new THREE.PlaneGeometry(1.36, 1.7),
  new THREE.MeshBasicMaterial({ color: 0xff3dce, transparent: true, opacity: 0.8 })
);
marker.rotation.x = -Math.PI / 2;

const drops = [];      // 正在播放「落下」動畫的牌
let lastDropKey = '';

function syncSeat(i) {
  const g = seatGroups[i];
  g.clear();
  const p = G.players[i];
  const over = G.phase === 'over';

  // 電腦的手牌：進行中立著（只看得到牌背），結束後攤開
  if (i !== 0) {
    const sp = 1.03;
    const x0 = -(p.hand.length - 1) * sp / 2;
    p.hand.forEach((t, k) => placeTile(g, over ? t : null, x0 + k * sp, HAND_Z, over ? 'up' : 'stand', 1));
  }

  // 吃碰槓：從右邊往左排
  const w = TILE_W * MELD_SCALE + 0.02;
  let right = 9.1;
  p.melds.forEach(m => {
    const tiles = meldTiles(m);
    const start = right - tiles.length * w;
    const hidden = m.type === 'ankan' && i !== 0 && !over; // 別人的暗槓看不到
    tiles.forEach((t, k) => {
      let mode = 'up';
      if (m.type === 'ankan' && (hidden || k === 0 || k === 3)) mode = 'down'; // 自己的暗槓：頭尾蓋著
      placeTile(g, hidden ? null : t, start + (k + 0.5) * w, MELD_Z, mode, MELD_SCALE);
    });
    right = start - 0.3;
  });

  // 花牌：從左邊往右排
  p.flowers.forEach((t, k) => placeTile(g, t, -9.1 + (k + 0.5) * w, MELD_Z, 'up', MELD_SCALE));

  // 牌河：每排 6 張
  p.discards.forEach((t, k) => {
    const m = placeTile(g, t, (k % 6 - 2.5) * 1.03, DISCARD_Z + Math.floor(k / 6) * 1.4, 'up', 1);
    const isLast = G.lastDiscard && G.lastDiscard.seat === i && k === p.discards.length - 1;
    if (!isLast) return;
    marker.position.set(m.position.x, 0.02, m.position.z);
    g.add(marker);
    const key = `${handId}-${G.discardCount}`;
    if (key !== lastDropKey) {
      lastDropKey = key;
      drops.push({ m, y: m.position.y, t0: performance.now() });
      m.position.y += 3;
    }
  });
}

function syncTable() {
  drops.length = 0;
  for (let i = 0; i < 4; i++) syncSeat(i);
  drawPlate();
}

// --- 我的手牌（貼在畫面下方，單位是像素） ---
const hudGroup = new THREE.Group();
hudScene.add(hudGroup);
let hudTiles = [];
let hoverIdx = -1;
let VW = 800, VH = 600, hudH = 110, hudTw = 50, hudRows = 1;

const canPlay = () => !!G && !!G.humanOpts && G.humanOpts.mode === 'turn';

function syncHud() {
  hudGroup.clear();
  hudTiles = [];
  const me = G.players[0];
  const tiles = me.hand.slice();
  const list = [];
  let drawn = null;
  // 剛摸到的牌放在最右邊並隔開
  if (G.phase !== 'over' && G.cur === 0 && G.drawn !== null) {
    tiles.splice(tiles.lastIndexOf(G.drawn), 1);
    drawn = G.drawn;
  }
  tiles.forEach(t => list.push({ t, gap: false }));
  if (drawn !== null) list.push({ t: drawn, gap: true });

  const perRow = hudRows === 1 ? Math.max(1, list.length) : 9;
  const step = hudTw * 1.05;
  const tileH = hudTw * TILE_H;
  for (let r = 0; r * perRow < list.length; r++) {
    const row = list.slice(r * perRow, (r + 1) * perRow);
    const gap = row.some(x => x.gap) ? hudTw * 0.35 : 0;
    let x = (VW - (row.length * step + gap)) / 2 + step / 2;
    const y = hudH - 20 - tileH / 2 - r * (tileH + 18);
    row.forEach((item, k) => {
      if (item.gap) x += gap;
      const i = r * perRow + k;
      const m = new THREE.Mesh(tileGeo, matsFor(item.t));
      m.scale.setScalar(hudTw);
      m.rotation.x = 0.25; // 稍微往前傾，看得到牌的厚度
      m.position.set(x, y + (G.selected === i ? hudTw * 0.3 : 0), 0);
      m.userData = { i, t: item.t, baseY: y };
      hudGroup.add(m);
      hudTiles.push(m);
      x += step;
    });
  }
}

// --- 依視窗大小調整畫面 ---
const fitTarget = new THREE.Vector3(0, 0, 1.2);
const fitPts = [[-1, 0, -1], [1, 0, -1], [-1, 0, 1], [1, 0, 1], [-1, 1.5, -0.95], [1, 1.5, -0.95], [-1, 1.5, 0.95], [1, 1.5, 0.95]];
const tmpV = new THREE.Vector3();

// 把鏡頭往後拉，直到整張牌桌都看得到
function fitCamera(aspect) {
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  const el = 50 * Math.PI / 180; // 俯視角度
  const R = TABLE_HALF + 0.6;
  for (let d = 20; d < 160; d += 0.5) {
    camera.position.set(0, d * Math.sin(el), fitTarget.z + d * Math.cos(el));
    camera.lookAt(fitTarget);
    camera.updateMatrixWorld();
    const ok = fitPts.every(p => {
      tmpV.set(p[0] * R, p[1], p[2] * R).project(camera);
      return Math.abs(tmpV.x) < 0.98 && Math.abs(tmpV.y) < 0.96;
    });
    if (ok) break;
  }
}

function layout() {
  VW = Math.max(280, stage.clientWidth);
  // 手牌一排放得下就一排，放不下（手機）就分兩排
  const oneRow = (VW - 24) / (17.5 * 1.05);
  if (oneRow >= 36) { hudRows = 1; hudTw = Math.min(56, oneRow); }
  else { hudRows = 2; hudTw = Math.min(56, (VW - 16) / (9.2 * 1.05)); }
  hudH = Math.round(hudRows * (hudTw * TILE_H + 18) + 22);
  const tableH = Math.round(Math.min(Math.max(VW * 0.6, 300), Math.max(430, window.innerHeight - hudH - BAR_H - 190)));
  VH = tableH + BAR_H + hudH;
  stage.style.height = VH + 'px';
  $('mybar').style.bottom = hudH + 'px';
  if (!renderer) return;
  renderer.setSize(VW, VH, false);
  fitCamera(VW / tableH);
  hudCam.right = VW;
  hudCam.top = VH;
  hudCam.updateProjectionMatrix();
}

// --- 每一格畫面：播放小動畫並重畫 ---
function frame(now) {
  requestAnimationFrame(frame);
  if (!renderer || !G) return;
  marker.material.opacity = 0.5 + 0.35 * Math.sin(now / 180);
  for (const d of drops) {
    const k = Math.min(1, (now - d.t0) / 220);
    d.m.position.y = d.y + (1 - k) * (1 - k) * 3;
  }
  const play = canPlay();
  for (const m of hudTiles) {
    const u = m.userData;
    const lift = G.selected === u.i ? hudTw * 0.3 : (play && hoverIdx === u.i ? hudTw * 0.1 : 0);
    m.position.y += (u.baseY + lift - m.position.y) * 0.35;
  }
  renderer.setViewport(0, 0, VW, VH);
  renderer.clear();
  renderer.setViewport(0, hudH + BAR_H, VW, VH - hudH - BAR_H);
  renderer.render(scene, camera);
  renderer.clearDepth();
  renderer.setViewport(0, 0, VW, VH);
  renderer.render(hudScene, hudCam);
}

// --- 點選手牌：算出滑鼠／手指點到哪一張 ---
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
function pickHandTile(e) {
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, hudCam);
  const hit = raycaster.intersectObjects(hudTiles, false)[0];
  return hit ? hit.object.userData : null;
}

canvas.addEventListener('pointermove', e => {
  const u = pickHandTile(e);
  hoverIdx = u ? u.i : -1;
  canvas.style.cursor = u && canPlay() ? 'pointer' : 'default';
});
canvas.addEventListener('pointerleave', () => { hoverIdx = -1; });

// 手牌：點一下選取，再點一下打出
canvas.addEventListener('click', e => {
  if (!canPlay()) return;
  const u = pickHandTile(e);
  if (!u) return;
  if (G.selected === u.i) {
    answer({ type: 'discard', tile: u.t });
  } else {
    G.selected = u.i;
    sfx.tick();
  }
});

/* =========================================================
   畫面更新（文字、按鈕＋3D 牌桌）
   ========================================================= */
function tagHtml(i) {
  const dealerTag = i === S.dealer ? `<span class="dealer">莊${S.streak ? '・連' + S.streak : ''}</span>` : '';
  return `<span class="wind" title="門風">${WIND[windOf(i)]}</span>
    <span class="name">${NAMES[i]}${POS[i] ? `<small>${POS[i]}</small>` : ''}</span>
    ${dealerTag}<span class="cash">$${fmt(S.money[i])}</span>`;
}

function render() {
  const over = G.phase === 'over';
  const winner = G.result && G.result.type === 'win' ? G.result.w.winner : -1;

  // 頂部資訊列
  $('money').textContent = '$' + fmt(S.money[0]);
  $('money').classList.toggle('broke', S.money[0] <= 0);
  $('roundInfo').textContent = `${WIND[S.roundWind]}風圈 ${WIND[S.handNo]}局`;
  $('dealerInfo').textContent = `莊家：${NAMES[S.dealer]}${S.streak ? `（連${S.streak}）` : ''}`;
  $('wallLeft').textContent = Math.max(0, G.wall.length - CFG.deadWall);
  $('btnMute').textContent = S.muted ? '音效：關' : '音效：開';
  $('btnVoice').textContent = !canSpeak ? '語音：不支援' : S.voice ? '語音：開' : '語音：關';
  $('hubMsg').textContent = G.msg;
  $('btnNext').textContent = over ? '下一局' : '重新發牌';
  $('stats').textContent = `已打 ${S.stats.hands} 局｜胡牌 ${S.stats.wins} 次｜補錢 ${S.stats.topUps} 次`;

  // 四位玩家的名牌
  for (let i = 0; i < 4; i++) {
    const tag = $('tag' + i);
    tag.innerHTML = tagHtml(i);
    tag.classList.toggle('active', !over && G.cur === i);
    tag.classList.toggle('winner', winner === i);
  }

  // 動作按鈕
  const o = G.humanOpts;
  if (o) {
    const btns = o.buttons.map((b, k) =>
      `<button type="button" class="act ${b.cls}" data-k="${k}">${b.label}</button>`).join('');
    const hint = `<span class="hint">${o.hint}</span>`;
    $('actions').innerHTML = o.hintFirst ? hint + btns : btns + hint;
  } else {
    $('actions').innerHTML = over ? '<span class="hint">這局結束了，按下方「下一局」繼續。</span>' : '';
  }

  // 3D 牌桌與手牌
  if (renderer) {
    syncTable();
    syncHud();
  }
}

/* =========================================================
   按鈕事件
   ========================================================= */
// 動作按鈕：胡／槓／碰／吃／過
$('actions').addEventListener('click', e => {
  const b = e.target.closest('button[data-k]');
  if (!b || !G.humanOpts) return;
  const btn = G.humanOpts.buttons[+b.dataset.k];
  if (btn) answer(btn.value);
});

// 補錢
$('btnTopUp').addEventListener('click', () => {
  S.money[0] += CFG.topUp;
  S.stats.topUps++;
  save();
  sfx.coin();
  if (G.phase === 'over' && !G.result) setMsg('補好錢了！按「下一局」開始。');
  render();
});

// 音效開關
$('btnMute').addEventListener('click', () => {
  S.muted = !S.muted;
  save();
  render();
  sfx.tick();
});

// 語音播報開關
$('btnVoice').addEventListener('click', () => {
  if (!canSpeak) { alert('這個瀏覽器不支援語音播報，請改用新版 Chrome 或 Edge。'); return; }
  S.voice = !S.voice;
  save();
  render();
  if (S.voice) speak('語音播報已開啟');
  else speechSynthesis.cancel();
});

// 下一局／重新發牌
function nextHand() {
  if (G.phase !== 'over' && !confirm('這一局還沒打完，確定要放棄並重新發牌嗎？')) return;
  startHand();
}
$('btnNext').addEventListener('click', nextHand);
$('btnResultNext').addEventListener('click', nextHand);
$('btnResultClose').addEventListener('click', () => { $('resultModal').hidden = true; });

// 規則說明
$('btnRules').addEventListener('click', () => { $('rulesModal').hidden = false; });
$('btnRulesClose').addEventListener('click', () => { $('rulesModal').hidden = true; });
$('rulesModal').addEventListener('click', e => { if (e.target === $('rulesModal')) $('rulesModal').hidden = true; });

// 重置全部紀錄（會再確認一次）
$('btnReset').addEventListener('click', () => {
  if (!confirm('確定要重置嗎？\n籌碼、局數和所有紀錄都會清空，無法復原。')) return;
  const muted = S.muted;
  S = defaultSave();
  S.muted = muted;
  save();
  startHand();
});

/* ===== 開始遊戲 ===== */
layout();
window.addEventListener('resize', () => { layout(); if (G) render(); });
requestAnimationFrame(frame);
startHand();
