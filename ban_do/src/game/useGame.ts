import { useEffect, useState } from 'react';
import { useLiveEvents } from '../live/useLiveEvents';
import type { LiveStatus } from '../live/types';
import { voice, speakableName } from '../live/voice';
import { containsBanned, isRudeName, maskBanned } from '../live/bannedWords';
import { NameBatcher } from '../live/scoreboard';
import { detectWish, GiftThanker, makePicker, OncePerPerson, RecentPeople, WishLimiter } from '../live/chatter';
import { IS_STAGE } from '../live/page';
import { GAME } from './config';
import { findProvince, findSpot, PROVINCE_BY_ID, norm, type Spot } from './provinces';
import { talkAbout } from './provinceTalk';
import { playAlarm, playChestOpen, playCorrect } from './sfx';
import { getQuestionsForProvince, type TriviaQuestion } from './triviaBank';

const pick = makePicker();

voice.defaultWho = GAME.voice; // server gửi lại giọng đã chọn (setVoice) ngay khi trang nối vào
voice.rate = GAME.voiceRate;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Person {
  username: string;
  name: string;
  avatar: string;
}

export interface Ruler {
  username: string;
  name: string;
  avatar: string;
  xu: number;
  title: string;
}

export interface TriviaWinner {
  username: string;
  name: string;
  avatar: string;
  pick: 'A' | 'B' | 'C' | 'D';
  timeSec: number;
  rank: number;
}

export interface TriviaResult {
  provName: string;
  correct: 'A' | 'B' | 'C' | 'D';
  correctText: string;
  options: [string, string, string, string];
  winners: TriviaWinner[];
  totalCorrectCount: number;
}

export interface TriviaState {
  active: boolean;
  phase: 'reading' | 'asking' | 'result';
  provId: string;
  provName: string;
  question: string;
  options: [string, string, string, string]; // [A, B, C, D]
  correct: 'A' | 'B' | 'C' | 'D';
  caller: Person;
  startTime: number;
  secondsLeft: number;
  winners: TriviaWinner[];
  totalCorrectCount: number;
  answeredUsers: Set<string>;
  solved: boolean;
  solverName?: string;
  userPick?: string;
}

export interface ChestState {
  active: boolean;
  provName: string;
  targetHearts: number;
  currentHearts: number;
  targetComments: number;
  currentComments: number;
  x2Until: number;
}

/** 1 lượt bản đồ ghé thăm: camera bay tới tỉnh, thắp sáng, MC đọc tên */
export interface Visit {
  pid: string | null; // null = tặng quà mà chưa chọn quê
  user: Person;
  kind: 'comment' | 'gift';
  xu: number;
  pts: number;
  gift: string;
  others: number; // số người khác cùng gọi tỉnh này lúc đang chờ
  pri: boolean; // quà lớn: chen lên đầu hàng
  id: number;
  spot?: Spot | null; // gõ tên đảo (Phú Quốc, Côn Đảo...): camera bay thẳng tới đảo
}

export interface FeedItem {
  id: number;
  name: string;
  avatar: string;
  text: string;
  gift: boolean;
}

export type Phase = 'open' | 'play' | 'summary';

export interface RankRow {
  id: string;
  name: string;
  pts: number;
  at: number;
}

export interface Summary {
  no: number;
  top: RankRow[];
  champion: Champion | null;
}

export interface Champion extends Person {
  pts: number;
  home: string | null;
}

interface PlayerState extends Person {
  home: string | null;
  pts: number; // điểm góp cho quê trong vòng này
  likes: number;
  pendingXu: number; // quà tặng trước khi chọn quê, gõ tên quê thì cộng bù
  last: Record<string, number>;
}

// ---------- Đồng hồ vòng ----------
// Tính theo giờ máy nên trang điều khiển và trang stage luôn cùng giai đoạn.
// Thời gian 1 vòng chủ kênh chọn (prefs.roundSec, tính cả 15 giây mở màn); mọi trang nhận cùng lệnh nên vẫn cùng nhịp
let roundMs = GAME.roundMs;
let CYCLE = roundMs + GAME.summaryMs;
let clockOffset = 0;
export function roundClock(now = Date.now()) {
  const t = (((now + clockOffset) % CYCLE) + CYCLE) % CYCLE;
  const phase: Phase = t < GAME.openMs ? 'open' : t < roundMs ? 'play' : 'summary';
  return { phase, remainMs: phase === 'summary' ? 0 : roundMs - t };
}
/** Đổi thời gian 1 vòng. restart: đang chơi mà đổi thì bắt đầu vòng mới cho khỏi nhảy giờ giữa chừng */
function setRoundMs(ms: number, restart: boolean) {
  if (ms === roundMs) return;
  roundMs = ms;
  CYCLE = roundMs + GAME.summaryMs;
  if (restart) newRound();
}
export const roundSecOf = (prefs: Record<string, string>) => Math.min(1200, Math.max(60, Number(prefs.roundSec) || GAME.roundMs / 1000));
/** Trọn 1 vòng (mở màn + gặp gỡ + tổng kết), cho live tự động */
export const roundCycleMs = () => CYCLE;
/** Nhảy về đầu 1 vòng mới (live tự động dùng để chạy trọn 1 vòng) */
function newRound() {
  const t = (((Date.now() + clockOffset) % CYCLE) + CYCLE) % CYCLE;
  clockOffset += CYCLE - t;
}
function skipPhase() {
  const t = (((Date.now() + clockOffset) % CYCLE) + CYCLE) % CYCLE;
  const next = t < GAME.openMs ? GAME.openMs : t < roundMs ? roundMs : CYCLE;
  clockOffset += next - t + 1;
}

// ---------- Đồng hương các buổi LIVE (lưu trong trình duyệt của trang) ----------
// shortcut: mỗi trang (stage / điều khiển) lưu riêng trong localStorage; muốn dùng chung thì chuyển lên server.ts
const FANS_KEY = 'vndnto:fans';
function loadFans() {
  const m = new Map<string, Set<string>>();
  try {
    const raw = JSON.parse(localStorage.getItem(FANS_KEY) || '{}') as Record<string, string[]>;
    for (const [k, v] of Object.entries(raw)) if (PROVINCE_BY_ID.has(k) && Array.isArray(v)) m.set(k, new Set(v));
  } catch {
    // trình duyệt chặn lưu: bắt đầu từ 0
  }
  return m;
}

let seq = 0;
const MAX_FEED = 12;

/**
 * Luật chơi. Màn hình (GameStage) chỉ đọc state trả về.
 * State thay đổi nhiều (500 người cùng comment) nên giữ trong 1 object và vẽ lại tối đa ~8 lần/giây.
 */
export function useGame() {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [channelName, setChannelName] = useState(GAME.defaultChannelName);
  const [, setVersion] = useState(0);
  const [voiceWho, setVoiceWho] = useState(voice.defaultWho);
  const [theme, setTheme] = useState<string>(''); // '' = giao diện mặc định; server gửi lại giao diện đã chọn khi nối vào
  // Cài đặt chủ kênh sửa ở trang điều khiển (chữ trên màn hình, nhạc nền). Server nhớ, gửi lại khi trang nối vào.
  const [prefs, setPrefs] = useState<Record<string, string>>({});

  const [g] = useState(() => ({
    kenh: GAME.defaultChannelName,
    round: 1,
    phase: roundClock().phase,
    warned: false,
    scores: new Map<string, { pts: number; at: number }>(),
    next: new Map<string, { pts: number; at: number }>(), // điểm gửi lúc đang tổng kết: tính cho vòng sau
    players: new Map<string, PlayerState>(),
    queue: [] as Visit[],
    lastVisit: new Map<string, number>(),
    visiting: null as Visit | null,
    called: null as Visit | null,
    feed: [] as FeedItem[],
    prefs: {} as Record<string, string>,
    prefsLoaded: false,
    hearts: 0, // tim cả phòng gom cho thanh "thắp sáng cả nước"
    lightUntil: 0, // đang thắp sáng cả bản đồ tới lúc này
    lightId: 0,
    summary: null as Summary | null,
    fans: loadFans(),
    saveTimer: 0,
    drawTimer: 0,
    rulers: new Map<string, Ruler>(),
    trivia: null as TriviaState | null,
    lastTriviaResult: null as TriviaResult | null,
    triviaIndices: new Map<string, number>(),
    chest: {
      active: false,
      provName: 'Đà Nẵng',
      targetHearts: 40,
      currentHearts: 0,
      targetComments: 8,
      currentComments: 0,
      x2Until: 0,
    } as ChestState,
    lastChestSpawn: Date.now(),
    talk: {
      greeter: new NameBatcher(
        GAME.greetEveryMs,
        GAME.namesPerGreeting,
        (names, more) => voice.say(GAME.greeting(joinNames(names, more > 0), g.kenh, more)),
        (): boolean => voice.waiting >= 2 || g.queue.some((q: Visit) => q.pri), // có quà lớn đang chờ thì cảm ơn quà trước
      ),
      gifts: new GiftThanker(30_000, GAME.priorityGiftCoins),
      follows: new OncePerPerson(),
      wishes: new WishLimiter(GAME.wishPerUserMs, GAME.wishGlobalMs),
      recent: new RecentPeople(),
    },
  }));
  g.kenh = channelName;

  const draw = () => {
    if (g.drawTimer) return;
    g.drawTimer = window.setTimeout(() => {
      g.drawTimer = 0;
      setVersion((v) => v + 1);
    }, 120);
  };

  // tên bậy (kể cả viết lách: l0n, đ.ị.t, djt) thì hiện username; username cũng bậy thì hiện "Người xem"
  const safeName = (nickname: string, username: string) => (!isRudeName(nickname) ? nickname : !isRudeName(username) ? username : 'Người xem');

  const player = (e: { username: string; avatar: string }, name: string) => {
    let p = g.players.get(e.username);
    if (!p) g.players.set(e.username, (p = { username: e.username, name, avatar: e.avatar, home: null, pts: 0, likes: 0, pendingXu: 0, last: {} }));
    p.name = name;
    if (e.avatar) p.avatar = e.avatar;
    return p;
  };

  const isX2 = () => Date.now() < g.chest.x2Until;

  const triggerChestOpen = () => {
    if (!g.chest.active) return;
    g.chest.active = false;
    g.chest.x2Until = Date.now() + 60_000;
    playChestOpen();
    voice.say(`Rương kho báu đã mở! Giờ vàng nhân đôi điểm bắt đầu trong 60 giây! Cả nhà cùng tăng tốc nhé!`, true);
    draw();
  };

  const spawnChest = (provName?: string) => {
    const list = [...PROVINCE_BY_ID.values()];
    const p = provName || list[Math.floor(Math.random() * list.length)]?.name || 'Việt Nam';
    g.chest = {
      active: true,
      provName: p,
      targetHearts: 40,
      currentHearts: 0,
      targetComments: 8,
      currentComments: 0,
      x2Until: g.chest.x2Until,
    };
    playAlarm();
    voice.say(`Rương kho báu vừa xuất hiện tại ${p}! Cả nhà cùng thả tim hoặc bình luận để mở rương nhân đôi điểm nhé!`);
    draw();
  };

  const addPoints = (pid: string, rawN: number, pl: PlayerState) => {
    if (!rawN) return;
    const n = isX2() ? rawN * 2 : rawN;
    const map = g.phase === 'summary' ? g.next : g.scores;
    const s = map.get(pid) ?? { pts: 0, at: 0 };
    s.pts += n;
    s.at = Date.now();
    map.set(pid, s);
    if (g.phase !== 'summary') pl.pts += n;
    draw();
  };

  const addFan = (pid: string, username: string) => {
    let set = g.fans.get(pid);
    if (!set) g.fans.set(pid, (set = new Set()));
    if (set.has(username)) return;
    set.add(username);
    clearTimeout(g.saveTimer);
    g.saveTimer = window.setTimeout(() => {
      try {
        localStorage.setItem(FANS_KEY, JSON.stringify(Object.fromEntries([...g.fans].map(([k, v]) => [k, [...v]]))));
      } catch {
        // đầy bộ nhớ / bị chặn: bỏ qua, không làm đứng game
      }
    }, 2000);
  };

  const pushFeed = (item: Omit<FeedItem, 'id'>) => {
    g.feed.push({ ...item, id: ++seq });
    if (g.feed.length > MAX_FEED) g.feed.shift();
    draw();
  };

  // Hàng chờ ghé thăm: quà lớn chen lên đầu; bình luận cùng tỉnh đang chờ thì gộp "A với 14 người nữa"
  const enqueue = (v: Visit) => {
    if (v.pri) {
      const i = g.queue.findIndex((q) => !q.pri);
      g.queue.splice(i < 0 ? g.queue.length : i, 0, v);
      return draw();
    }
    if (v.kind === 'comment') {
      const same = g.queue.find((q) => q.kind === 'comment' && q.pid === v.pid);
      if (same) return void same.others++;
      if (g.visiting?.pid === v.pid) return;
      if (v.pid && Date.now() - (g.lastVisit.get(v.pid) ?? 0) < GAME.revisitMs) return;
    }
    if (g.queue.filter((q) => !q.pri).length >= GAME.maxQueue) return; // đông quá: vẫn có điểm, chỉ không lên hình
    g.queue.push(v);
    draw();
  };

  const champion = (): Champion | null => {
    let best: PlayerState | null = null;
    for (const p of g.players.values()) if (p.pts > 0 && (!best || p.pts > best.pts)) best = p;
    return best && { username: best.username, name: best.name, avatar: best.avatar, pts: best.pts, home: best.home && PROVINCE_BY_ID.get(best.home)!.name };
  };

  const ranking = (): RankRow[] =>
    [...g.scores]
      .map(([id, s]) => ({ id, name: PROVINCE_BY_ID.get(id)!.name, pts: s.pts, at: s.at }))
      .sort((a, b) => b.pts - a.pts || a.at - b.at); // bằng điểm: quê đạt mức điểm đó trước xếp trên

  const resetRound = () => {
    g.queue = g.queue.filter((q) => q.kind === 'gift'); // lượt quà giữ lại sang vòng mới, người tặng không mất khoảnh khắc
    g.visiting = null;
    // pendingXu giữ lại: tặng quà mà chưa gõ quê thì vòng sau gõ vẫn được cộng bù
    for (const p of g.players.values()) Object.assign(p, { home: null, pts: 0, likes: 0 });
    g.lastVisit.clear();
    g.warned = false;
  };

  useLiveEvents({
    onStatus: setStatus,

    onChat: (e) => {
      const name = safeName(e.nickname, e.username);
      const { talk } = g;
      talk.recent.note(e.username, speakableName(name));
      pushFeed({ name, avatar: e.avatar, text: maskBanned(e.comment).slice(0, 60), gift: false });

      const topic = containsBanned(e.comment) || isRudeName(e.comment) ? null : detectWish(e.comment);
      const reply = topic && pick(GAME.wishReplies[topic] ?? []);
      if (reply && talk.wishes.allow(e.username)) voice.say(reply(speakableName(name)));

      // Hỗ trợ mở rương kho báu
      if (g.chest.active) {
        g.chest.currentComments++;
        if (g.chest.currentComments >= g.chest.targetComments) triggerChestOpen();
        else draw();
      }

      // Trả lời câu đố trắc nghiệm A B C D quê hương - lưu Top 5 bạn nhanh nhất & đếm số người đúng
      if (g.trivia && g.trivia.active && (g.trivia.phase === 'asking' || g.trivia.phase === 'reading')) {
        const cleanCmt = e.comment.trim().toUpperCase();
        // Bắt các kiểu gõ: "A", "a", "A.", "Đáp án A", "Chọn A", "Là A", "A nha"
        const m = cleanCmt.match(/^(?:ĐÁP ÁN |CHỌN |LÀ )?([ABCD])(?:\.|\b|\s|$)/i);
        const picked = m ? (m[1].toUpperCase() as 'A' | 'B' | 'C' | 'D') : null;
        if (picked && !g.trivia.answeredUsers.has(e.username)) {
          g.trivia.answeredUsers.add(e.username);
          if (picked === g.trivia.correct) {
            g.trivia.totalCorrectCount++;
            const pl = player(e, name);
            const targetPid = g.trivia.provId || pl.home || 'ha-noi';
            addPoints(targetPid, 50, pl);
            playCorrect();

            if (g.trivia.winners.length < 5) {
              const timeSec = Number(((Date.now() - g.trivia.startTime) / 1000).toFixed(1));
              const newWinner: TriviaWinner = {
                username: e.username,
                name,
                avatar: e.avatar,
                pick: picked,
                timeSec,
                rank: g.trivia.winners.length + 1,
              };
              g.trivia.winners.push(newWinner);
              g.trivia.solverName = g.trivia.winners[0]?.name || name;
              g.trivia.userPick = picked;
            }

            // Đồng bộ bảng kết quả cho khung bên phải
            const optLetters: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'C', 'D'];
            const correctIdx = optLetters.indexOf(g.trivia.correct);
            g.lastTriviaResult = {
              provName: g.trivia.provName,
              correct: g.trivia.correct,
              correctText: g.trivia.options[correctIdx] || '',
              options: g.trivia.options,
              winners: [...g.trivia.winners],
              totalCorrectCount: g.trivia.totalCorrectCount,
            };

            draw();
          }
        }
      }

      // --- Luật chơi: gõ tên tỉnh, thành ---
      const prov = findProvince(e.comment);
      if (!prov) return;
      const pl = player(e, name);
      pl.home = prov.id;
      const now = Date.now();
      if (now - (pl.last[prov.id] ?? 0) >= GAME.commentCooldownMs) {
        pl.last[prov.id] = now;
        addPoints(prov.id, GAME.pointsPerComment, pl);
      }
      if (pl.pendingXu) {
        addPoints(prov.id, GAME.giftPoints(pl.pendingXu), pl);
        pl.pendingXu = 0;
      }
      addFan(prov.id, e.username);
      const spot = findSpot(e.comment);
      enqueue({
        pid: prov.id,
        user: { username: e.username, name, avatar: pl.avatar },
        kind: 'comment',
        xu: 0,
        pts: 0,
        gift: '',
        others: 0,
        pri: false,
        id: ++seq,
        spot: spot?.pid === prov.id ? spot : null,
      });
    },

    onGift: (e) => {
      const name = safeName(e.nickname, e.username);
      const coins = e.diamondCount * e.repeatCount;
      const pl = player(e, name);
      g.talk.recent.note(e.username, speakableName(name));
      pushFeed({ name, avatar: e.avatar, text: `tặng ${e.repeatCount} × ${e.giftName}`, gift: true });

      const pts = pl.home ? GAME.giftPoints(coins) : 0;
      if (pl.home) {
        addPoints(pl.home, pts, pl);
        // Tranh ngôi Chủ Tỉnh (từ 30 xu)
        if (coins >= 30) {
          const current = g.rulers.get(pl.home);
          if (!current || coins >= current.xu) {
            const pName = PROVINCE_BY_ID.get(pl.home)?.name || '';
            g.rulers.set(pl.home, {
              username: e.username,
              name,
              avatar: pl.avatar,
              xu: coins,
              title: `Chủ Tỉnh ${pName}`,
            });
            playCorrect();
            voice.say(`Vinh danh bạn ${speakableName(name)} đã cắm cờ trở thành Tân Chủ Tỉnh ${pName}!`, true);
          }
        }
      } else pl.pendingXu += coins;
      // combo / tặng liên tục: cảm ơn 1 lần mỗi 30 giây; quà từ 30 xu luôn được ghé và cảm ơn
      if (g.talk.gifts.shouldThank(e.username, coins, g.queue.filter((q) => q.pri).length)) {
        enqueue({
          pid: pl.home,
          user: { username: e.username, name, avatar: pl.avatar },
          kind: 'gift',
          xu: coins,
          pts,
          gift: e.repeatCount > 1 ? `${e.repeatCount} ${e.giftName}` : e.giftName,
          others: 0,
          pri: coins >= GAME.priorityGiftCoins,
          id: ++seq,
        });
      }
    },

    onLike: (e) => {
      const pl = player({ username: e.username, avatar: '' }, safeName(e.nickname, e.username));
      if (g.chest.active) {
        g.chest.currentHearts += e.likeCount;
        if (g.chest.currentHearts >= g.chest.targetHearts) triggerChestOpen();
        else draw();
      }
      // thanh tim chung: ai thả tim cũng góp, kể cả người chưa gõ quê
      g.hearts += e.likeCount;
      if (g.hearts >= GAME.heartGoal) {
        g.hearts %= GAME.heartGoal;
        g.lightUntil = Date.now() + GAME.heartLightMs;
        g.lightId++;
        setTimeout(draw, GAME.heartLightMs + 50); // hết 5 giây thì vẽ lại cho bản đồ tắt sáng
      }
      draw();
      pl.likes += e.likeCount;
      const n = Math.floor(pl.likes / GAME.likesPerPoint);
      if (n && pl.home) {
        pl.likes -= n * GAME.likesPerPoint;
        addPoints(pl.home, n, pl);
      }
    },

    onMember: (e) => {
      const spoken = speakableName(safeName(e.nickname, e.username));
      if (spoken !== 'bạn') g.talk.greeter.add(e.username, spoken);
    },

    onFollow: (e) => {
      const name = safeName(e.nickname, e.username);
      if (g.trivia && !g.trivia.solved) {
        g.trivia.solved = true;
        g.trivia.solverName = name;
        playCorrect();
        const pl = player(e, name);
        const targetPid = g.trivia.provId || pl.home || 'ha-noi';
        addPoints(targetPid, 50, pl);
        voice.say(`Cảm ơn bạn ${speakableName(name)} đã bấm Follow kênh! Bạn đã mở khóa câu đố và đem về 50 điểm cho ${g.trivia.provName}!`, true);
        draw();
      } else if (g.talk.follows.first(e.username)) {
        voice.say(GAME.thankFollow(speakableName(name), g.kenh));
      }
    },

    onControl: (c) => {
      if (c.action === 'setName' && c.text) setChannelName(c.text);
      // 2 lệnh này chạy ở mọi trang để trang điều khiển và stage giống nhau
      if (c.action === 'custom' && c.text === 'skip') skipPhase();
      if (c.action === 'custom' && c.text === 'newRound') newRound();
      if (c.action === 'setTheme' && c.text) setTheme(c.text);
      if (c.action === 'setPrefs' && c.text) {
        try {
          const p = JSON.parse(c.text) as Record<string, string>;
          const first = !g.prefsLoaded; // lần đầu nối vào: chỉ nhận cài đặt, không bắt đầu lại vòng
          g.prefsLoaded = true;
          setRoundMs(roundSecOf(p) * 1000, !first);
          if (first) g.phase = roundClock().phase; // đổi lúc đang chơi thì để vòng lặp vòng chơi tự sang vòng mới (cộng số vòng, xoá điểm)
          g.prefs = p;
          setPrefs(p);
          if (IS_STAGE && p.voiceRate) voice.rate = rateOf(p); // tốc độ đã chọn, server nhớ qua lần bật lại
        } catch {
          // bỏ qua bộ cài đặt hỏng
        }
      }
      if (c.action === 'setVoice' && (c.text === 'M' || c.text === 'F')) {
        voice.defaultWho = c.text;
        setVoiceWho(c.text);
      }
      if (c.action === 'custom' && c.text === 'resetFans') {
        g.fans.clear();
        try {
          localStorage.removeItem(FANS_KEY);
        } catch {
          // bỏ qua
        }
        draw();
      }
      if (c.action === 'reset') {
        resetRound();
        g.scores.clear();
        g.next.clear();
        g.feed = [];
        g.called = null;
        draw();
      }
      if (!IS_STAGE) return; // chỉ trang stage làm theo lệnh giọng đọc, tránh 2 giọng
      if (c.action === 'speak' && c.text) voice.say(c.text, true);
      if (c.action === 'setRate' && c.text) voice.rate = Number(c.text) || 1;
      if (c.action === 'reset') {
        voice.stop();
        for (const t of Object.values(g.talk)) t.reset();
      }
    },
  });

  // Vòng chơi: mở màn -> gặp gỡ -> tổng kết -> vòng mới
  useEffect(() => {
    const t = setInterval(() => {
      const c = roundClock();
      if (c.phase === 'play' && c.remainMs <= 10_000 && !g.warned) {
        g.warned = true;
        if (g.scores.size) voice.say(GAME.tenSecondsLeft, true);
      }
      // Tự động xuất hiện Rương Kho Báu mỗi 3 phút
      if (Date.now() - g.lastChestSpawn > 180_000 && !g.chest.active && !isX2() && g.phase === 'play') {
        g.lastChestSpawn = Date.now();
        spawnChest();
      }

      if (c.phase === g.phase) return;
      if (c.phase === 'summary') {
        const top = ranking().slice(0, 3);
        const champ = champion();
        g.summary = { no: g.round, top, champion: champ };
        g.queue = g.queue.filter((q) => q.kind === 'gift'); // bỏ lượt gọi tên, giữ lượt quà cho vòng sau
        g.trivia = null; // Ẩn câu đố ngay khi sang tổng kết để không đè lên bảng tổng kết vòng
        g.visiting = null;
        voice.say(GAME.summary(g.round, top, champ && speakableName(champ.name), labelsOf(g.prefs).champ), true);
      } else if (c.phase === 'open' || g.phase === 'summary') {
        g.round++;
        g.scores = g.next;
        g.next = new Map();
        g.summary = null;
        g.trivia = null;
        resetRound();
        voice.say(GAME.roundStart(g.round), true);
      }
      g.phase = c.phase;
      draw();
    }, 250);
    return () => clearInterval(t);
  }, []);

  // Lần lượt ghé thăm: Camera zoom vào tỉnh -> Hiện câu hỏi căn giữa -> 10s đếm ngược trả lời -> Đọc kết quả & Top 5 -> Ẩn câu hỏi -> Hết zoom
  useEffect(() => {
    let alive = true;
    void (async () => {
      let idleSince = Date.now();
      while (alive) {
        const v = g.phase === 'summary' ? undefined : g.queue.shift();
        if (!v) {
          if (g.visiting && !g.trivia && Date.now() - idleSince > GAME.homeAfterMs) {
            g.visiting = null;
            draw();
          }
          await sleep(150);
          continue;
        }
        g.called = v;
        if (v.pid) {
          // 1. Zoom camera vào tỉnh trước: hiện đốm sáng bay tới, tên tỉnh to và ghim sáng
          g.visiting = v;
          g.lastVisit.set(v.pid, Date.now());
          g.trivia = null; // Đảm bảo chưa hiện câu hỏi ngay
          draw();

          // MC đọc lời gọi tên quê / cảm ơn
          voice.say(lineFor(v, g.queue.length, null), true);

          // Chờ đúng 3 giây cho camera zoom trọn vẹn và người xem thấy rõ tỉnh
          await sleep(3000);
          if (!alive || roundClock().phase === 'summary') {
            g.visiting = null;
            draw();
            continue;
          }

          // 2. Sau 3s zoom rõ tỉnh, bây giờ mới mở câu đố căn giữa màn hình
          const pName = PROVINCE_BY_ID.get(v.pid)?.name || '';
          const bank = getQuestionsForProvince(v.pid, pName);
          const curIdx = g.triviaIndices.get(v.pid) ?? 0;
          const qItem = bank[curIdx % bank.length]!;
          g.triviaIndices.set(v.pid, curIdx + 1);

          g.trivia = {
            active: true,
            phase: 'reading', // Giai đoạn MC đọc câu hỏi và các đáp án
            provId: v.pid,
            provName: pName,
            question: qItem.q,
            options: qItem.options,
            correct: qItem.correct,
            caller: v.user,
            startTime: Date.now(),
            secondsLeft: 15,
            winners: [],
            totalCorrectCount: 0,
            answeredUsers: new Set<string>(),
            solved: false,
          };
          draw();

          // 3. MC đọc câu hỏi và các đáp án A B C D
          const qSpeech = `Câu hỏi cho ${pName}: ${qItem.q} | Đáp án A: ${qItem.options[0]} | B: ${qItem.options[1]} | C: ${qItem.options[2]} | D: ${qItem.options[3]}`;
          voice.say(qSpeech, true);

          // Chờ MC đọc xong hết toàn bộ câu hỏi và 4 đáp án
          const readStart = Date.now();
          await sleep(500);
          while (alive && voice.busy && Date.now() - readStart < 25_000) {
            if (roundClock().phase === 'summary') break;
            await sleep(150);
          }

          if (!alive || roundClock().phase === 'summary') {
            g.trivia = null;
            g.visiting = null;
            draw();
            continue;
          }

          // 4. MC đọc xong -> Bắt đầu đếm ngược 15 giây!
          if (g.trivia) {
            g.trivia.phase = 'asking';
            g.trivia.secondsLeft = 15;
            g.trivia.startTime = Date.now();
            draw();

            voice.say(`15 giây trả lời bắt đầu!`, true);

            // Đếm ngược đúng 15 giây cho người xem bình luận A B C D (camera vẫn zoom vào tỉnh)
            for (let s = 15; s > 0; s--) {
              if (!alive || roundClock().phase === 'summary') break;
              if (g.trivia) g.trivia.secondsLeft = s;
              draw();
              await sleep(1000);
            }
          }

          // 5. Hết 10s: Hiện kết quả, MC xướng tên top 5 & số người trả lời đúng
          if (alive && roundClock().phase !== 'summary' && g.trivia) {
            g.trivia.secondsLeft = 0;
            g.trivia.phase = 'result';
            g.trivia.solved = true;
            draw();

            const optLetters: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'C', 'D'];
            const correctIdx = optLetters.indexOf(g.trivia.correct);
            const correctText = g.trivia.options[correctIdx] || '';
            const totalCorrect = g.trivia.totalCorrectCount;
            const topWinners = [...g.trivia.winners];

            // Cập nhật bảng kết quả góc phải
            g.lastTriviaResult = {
              provName: pName,
              correct: g.trivia.correct,
              correctText,
              options: g.trivia.options,
              winners: topWinners,
              totalCorrectCount: totalCorrect,
            };

            let resultSpeech = `Hết giờ! Đáp án chính xác là ${g.trivia.correct}: ${correctText}!`;
            if (totalCorrect > 0) {
              resultSpeech += ` Chúc mừng ${totalCorrect} bạn đã trả lời chính xác!`;
              if (topWinners.length > 0) {
                const top5Spoken = topWinners.map((w) => `bạn ${speakableName(w.name)}`).join(', ');
                resultSpeech += ` Đặc biệt vinh danh top ${topWinners.length} bạn nhanh nhất: ${top5Spoken}!`;
              }
            } else {
              resultSpeech += ` Chưa có bạn nào kịp trả lời đúng, hẹn cả nhà ở câu hỏi tiếp theo nhé!`;
            }
            voice.say(resultSpeech, true);
            draw();

            // 6. Giữ bảng kết quả 3.5 giây để người xem thấy rõ
            const waitStart = Date.now();
            await sleep(3500);
            while (alive && voice.busy && Date.now() - waitStart < 8000) await sleep(200);

            // 7. Ẩn câu hỏi tỉnh đó đi
            g.trivia = null;
            draw();
            await sleep(400);

            // 8. ĐÃ ẨN CÂU HỎI XONG: BÂY GIỜ MỚI HẾT ZOOM
            g.visiting = null;
            draw();
            await sleep(300);
          } else {
            g.trivia = null;
            g.visiting = null;
            draw();
          }
        } else {
          // Lượt quà không chọn quê
          g.called = v;
          g.visiting = null;
          draw();
          voice.say(lineFor(v, g.queue.length, null), true);
          await sleep(v.kind === 'gift' ? Math.max(GAME.dwellMs, GAME.giftTierDwellMs[GAME.giftTier(v.xu)]) : GAME.dwellMs);
          while (alive && voice.busy) await sleep(200);
        }
        idleSince = Date.now();
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Nhắc chia sẻ + đọc khi live im (chỉ trang stage có tiếng)
  useEffect(() => {
    if (!IS_STAGE) return;
    const timers = [
      setInterval(() => {
        const names = g.talk.recent.latest(3, GAME.shareReminderEveryMs);
        const line = names.length ? GAME.shareWithNames(joinNames(names), g.kenh) : pick(GAME.shareLines);
        if (line) voice.say(line);
      }, GAME.shareReminderEveryMs),
      setInterval(() => {
        if (voice.quietForMs() < GAME.idleAfterMs) return;
        const line = pick(GAME.idleLines);
        if (line) voice.say(line);
      }, 15_000),
    ];
    return () => timers.forEach(clearInterval);
  }, []);

  const rank = ranking();
  const waiting = new Set(g.queue.map((q) => q.pid));

  const regionScores = { bac: 0, trung: 0, nam: 0 };
  for (const [id, s] of g.scores) {
    const p = PROVINCE_BY_ID.get(id);
    if (p?.region) regionScores[p.region] += s.pts;
  }

  return {
    status,
    channelName,
    voiceWho,
    theme,
    prefs,
    labels: labelsOf(prefs),
    voiceRate: rateOf(prefs),
    soundOn: prefs.soundOn !== '0', // công tắc "Âm thanh toàn bộ"
    giftFx: prefs.giftFx !== '0', // công tắc "Hiệu ứng quà"
    giftTable: prefs.giftTable === '1', // công tắc khung "Quà gửi về quê" (bảng điểm quà), mặc định tắt
    roundSec: roundSecOf(prefs),
    hearts: g.hearts,
    allLit: Date.now() < g.lightUntil ? g.lightId : 0, // khác 0: đang thắp sáng cả nước (số lần để phát nhạc đúng 1 lần)
    music: {
      on: prefs.musicOn ? prefs.musicOn === '1' : GAME.musicOn,
      volume: Math.min(100, Math.max(0, Number(prefs.musicVolume ?? GAME.musicVolume) || 0)),
    },
    round: g.round,
    phase: g.phase,
    top: rank.slice(0, 3),
    regionScores,
    rulers: Object.fromEntries(g.rulers),
    trivia: g.trivia,
    lastTriviaResult: g.lastTriviaResult,
    chest: g.chest,
    isX2: isX2(),
    triggerSpawnChest: () => spawnChest(),
    triggerOpenChest: () => triggerChestOpen(),
    // tỉnh đang chờ ghé thì chưa sáng, đợi camera tới mới thắp
    lit: rank.filter((r) => !waiting.has(r.id)).map((r) => r.id),
    litCount: rank.length,
    // độ đậm màu tỉnh theo điểm (căn bậc 2 cho tỉnh ít điểm vẫn thấy rõ)
    heat: Object.fromEntries(rank.map((r) => [r.id, Math.sqrt(r.pts / (rank[0]?.pts || 1))])) as Record<string, number>,
    // tỉnh đang xếp hàng chờ ghé, không trùng, tối đa 4
    upcoming: [...new Set(g.queue.filter((q) => q.pid).map((q) => q.spot?.name ?? PROVINCE_BY_ID.get(q.pid!)!.name))].slice(0, 4),
    visiting: g.visiting,
    called: g.called,
    feed: g.feed,
    champion: champion(),
    summary: g.phase === 'summary' ? g.summary : null,
    fans: Object.fromEntries([...g.fans].map(([k, v]) => [k, v.size])) as Record<string, number>,
  };
}

export type GameState = ReturnType<typeof useGame>;
export type Labels = typeof GAME.labels;

/** Tốc độ giọng đọc chủ kênh chọn (0.7–1.5), chưa chọn thì GAME.voiceRate */
const rateOf = (prefs: Record<string, string>) => Math.min(1.5, Math.max(0.7, Number(prefs.voiceRate) || GAME.voiceRate));

/** Chữ trên màn hình: chữ chủ kênh đặt (prefs.label_xxx), ô để trống thì dùng chữ mặc định */
export function labelsOf(prefs: Record<string, string>): Labels {
  const out = { ...GAME.labels };
  for (const k of Object.keys(out) as (keyof Labels)[]) {
    const v = prefs[`label_${k}`]?.trim();
    if (v) out[k] = v;
  }
  return out;
}

// 6 thành phố trực thuộc trung ương, còn lại là tỉnh
const CITIES = new Set(['ha-noi', 'hai-phong', 'hue', 'da-nang', 'can-tho', 'tp-ho-chi-minh']);
/** Tên để MC đọc: "TP. Hồ Chí Minh" đọc thành "Thành phố Hồ Chí Minh" */
const spokenProv = (pid: string) => PROVINCE_BY_ID.get(pid)!.name.replace(/^TP\.\s*/, 'Thành phố ');
/** "tỉnh Quảng Ninh", "thành phố Đà Nẵng", "Thành phố Hồ Chí Minh" */
const provUnit = (pid: string) => {
  const n = spokenProv(pid);
  return n.startsWith('Thành phố') ? n : `${CITIES.has(pid) ? 'thành phố' : 'tỉnh'} ${n}`;
};

function lineFor(v: Visit, waiting: number, trivia?: TriviaState | null) {
  const name = speakableName(v.user.name);
  const prov = v.pid ? spokenProv(v.pid) : '';
  if (v.kind === 'gift') return v.pid ? GAME.giftLine(name, v.gift, prov, v.pts) : GAME.giftNoHome(name, v.gift);
  const place = v.spot?.name ?? prov; // gõ tên đảo thì gọi tên đảo
  let call = v.others > 0 ? GAME.calledWithOthers(name, place, v.others) : pick(GAME.calledLines)!(name, place);
  if (v.pid && trivia && trivia.options) {
    const qPart = `Câu hỏi cho ${place}: ${trivia.question}`;
    const aPart = `Đáp án A: ${trivia.options[0]}`;
    const bPart = `B: ${trivia.options[1]}`;
    const cPart = `C: ${trivia.options[2]}`;
    const dPart = `D: ${trivia.options[3]}`;
    const endPart = `Cả nhà cùng bình luận A, B, C hoặc D để nhận 50 điểm nhé!`;
    return `${call} | ${qPart} | ${aPart} | ${bPart} | ${cPart} | ${dPart} | ${endPart}`;
  }
  // nhắc 1-2 đặc sản / danh thắng, thỉnh thoảng khen người (src/game/provinceTalk.ts).
  // Phòng đông (còn từ 3 lượt chờ) thì chỉ gọi tên cho kịp.
  const quiet = !v.pid || waiting >= GAME.talkWhenQueueBelow;
  const s = v.spot;
  // đảo xa luôn có lời thăm các anh giữ đảo, kể cả lúc đông; đảo nhỏ thì nửa số lượt
  const talk = s?.far
    ? GAME.farSpotLine(s.name, provUnit(v.pid!))
    : quiet
      ? ''
      : s
        ? GAME.spotLine(s.name, provUnit(v.pid!), !!s.city) + (!s.city && Math.random() < 0.5 ? ` | ${pick(GAME.soldierLines)}` : '')
        : talkAbout(v.pid!, prov);
  return talk ? `${call} | ${talk}` : call;
}

// ['An', 'Bình', 'Chi'] -> 'bạn An, bạn Bình và bạn Chi'; commasOnly: 'bạn An, bạn Bình, bạn Chi' (câu sau còn "và N bạn nữa")
function joinNames(names: string[], commasOnly = false) {
  const spoken = names.map((n) => (n === 'bạn' ? n : `bạn ${n}`));
  if (commasOnly) return spoken.join(', ');
  return spoken.length > 1 ? `${spoken.slice(0, -1).join(', ')} và ${spoken[spoken.length - 1]}` : (spoken[0] ?? '');
}
