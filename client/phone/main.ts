// Phone controller (DESIGN.md 10.1, 11.4): join a room, then send button states to the TV.

import {
  NAME_MAX,
  SETTING_CHOICES,
  cleanName,
  normalizeCode,
  type BuzzMsg,
  type ErrorMsg,
  type JoinedMsg,
  type Phase,
  type PongMsg,
  type Settings,
  type StateMsg,
} from '../../shared/protocol.js';
import { CHARACTER_NAMES, SLOT_COLORS, characterIdleUrl } from '../common/slots.js';
import { Connection } from '../common/socket.js';
import { playAwakeVideo } from './awake.js';

type ServerMsg = JoinedMsg | ErrorMsg | StateMsg | BuzzMsg | PongMsg;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const joinScreen = $('join');
const joinForm = $<HTMLFormElement>('join-form');
const codeInput = $<HTMLInputElement>('code');
const nameInput = $<HTMLInputElement>('name');
const joinError = $('join-error');
const pad = $('pad');
const messageEl = $('message');
const messageText = $('message-text');
const messageButton = $<HTMLButtonElement>('message-button');

const NAME_KEY = 'bonk-party:name';
const tokenKey = (code: string) => `bonk-party:token:${code}`;

const INPUT_REPEAT_MS = 250; // 12.4: repeat so a lost message can't leave a button stuck
const PING_MS = 2000;

const state = {
  code: normalizeCode(location.pathname.match(/^\/c\/([A-Za-z]{4})/)?.[1]) ?? '',
  /** Level names, from the TV (for the host's settings). */
  levels: [] as string[],
  name: localStorage.getItem(NAME_KEY) ?? '',
  joined: false,
  showingResults: false,
  slot: -1,
  buttons: 0,
  seq: 0,
};

// --- Connection --------------------------------------------------------------------

const conn = new Connection<ServerMsg>({
  onOpen() {
    const token = localStorage.getItem(tokenKey(state.code)) ?? undefined;
    conn.send({ t: 'join', code: state.code, name: state.name, token });
  },
  onMessage: handleMessage,
  onClose() {
    if (state.joined) showMessage('Reconnecting…');
  },
});

function handleMessage(msg: ServerMsg): void {
  switch (msg.t) {
    case 'joined':
      state.joined = true;
      state.slot = msg.slot;
      localStorage.setItem(tokenKey(state.code), msg.token);
      hideMessage();
      showPad(msg);
      sendInput();
      break;
    case 'st':
      onState(msg);
      break;
    case 'buzz':
      navigator.vibrate?.(msg.pattern);
      break;
    case 'pong':
      $('lag').textContent = `${Math.max(0, Math.round((performance.now() - msg.ts) / 2))} ms`;
      break;
    case 'error':
      onError(msg);
      break;
  }
}

const PHASE_TEXT: Partial<Record<Phase, string>> = {
  lobby: 'Waiting for host…',
  countdown: 'Get ready…',
  paused: 'Paused by host',
  out: "You're out — watch the TV",
};

function onState(msg: StateMsg): void {
  $('host-badge').hidden = !msg.isHost;
  const hostLobby = msg.isHost && msg.phase === 'lobby' && !msg.waiting;
  const start = $<HTMLButtonElement>('start-button');
  start.hidden = !hostLobby;
  start.disabled = !msg.canStart;
  if (msg.options) {
    state.levels = msg.options.levels;
  }
  const showingSettings = hostLobby && !!msg.settings;
  $('settings').hidden = !showingSettings;
  pad.classList.toggle('host-lobby', showingSettings);
  if (showingSettings) {
    releaseAll();
    showSettings(msg.settings!);
  }
  // The host can pause during a match (10.1, 11.4).
  const inMatch = msg.phase === 'countdown' || msg.phase === 'play' || msg.phase === 'out' || !!msg.waiting;
  $('pause-button').hidden = !(msg.isHost && inMatch && msg.phase !== 'paused');
  const paused = msg.phase === 'paused';
  $('paused').hidden = !paused;
  $('paused-text').textContent = msg.isHost ? 'Paused' : 'Paused by host';
  $('paused-buttons').hidden = !msg.isHost;
  if (paused) releaseAll();
  const lives = $('lives');
  lives.hidden = msg.lives === null;
  lives.textContent = `◆ ${msg.lives ?? ''}`;
  $('item').hidden = !msg.item;
  $('item').textContent = msg.item ?? '';

  pad.classList.toggle('dead', !!msg.dead);
  pad.classList.toggle('out', msg.phase === 'out');

  let text = PHASE_TEXT[msg.phase] ?? '';
  if (hostLobby) text = msg.canStart ? "You're the host" : 'Need a 2nd player';
  if (msg.waiting) text = 'You play from the next round';
  if (msg.dead) text = 'Respawning…';
  $('phase').textContent = text;

  if (msg.phase === 'results' && msg.match) {
    const m = msg.match;
    const title = m.you ? 'You won the match!' : m.winner ? `${m.winner} won the match` : 'Match over';
    showMessage(`${title}\n\nRound wins ${m.wins} · Kills ${m.kills} · Deaths ${m.deaths}`);
    state.showingResults = true;
  } else if (msg.phase === 'results' && msg.stats) {
    const s = msg.stats;
    const title = s.result === 'win' ? 'You won the round!' : s.result === 'draw' ? 'Draw!' : 'Round over';
    showMessage(`${title}\n\nKills ${s.kills} · Deaths ${s.deaths} · Best streak ${s.bestStreak}`);
    state.showingResults = true;
  } else if (state.joined && state.showingResults) {
    state.showingResults = false;
    hideMessage();
  }
}

/** The settings and their choices (3.7). Labels for values that aren't shown as they are. */
const SETTINGS: { key: keyof Settings; name: string }[] = [
  { key: 'level', name: 'Level' },
  { key: 'powerUps', name: 'Power-ups' },
  { key: 'lives', name: 'Lives' },
  { key: 'difficulty', name: 'CPU difficulty' },
  { key: 'roundsToWin', name: 'Rounds to win' },
  { key: 'cpuPlayers', name: 'CPU players' },
  { key: 'announcer', name: 'Announcer' },
  { key: 'crunch', name: 'Screen crunch' },
  { key: 'music', name: 'Music' },
];
const LABELS: Record<string, string> = { random: 'Random', fill: 'Fill', off: 'Off', on: 'On', few: 'Few', normal: 'Normal', many: 'Many', easy: 'Easy', hard: 'Hard' };

function choicesOf(key: keyof Settings): { value: string; label: string }[] {
  return (SETTING_CHOICES[key] as readonly (string | number)[]).map((c) => ({ value: String(c), label: LABELS[String(c)] ?? String(c) }));
}

/** Builds the settings the first time, then marks the current choice of each. */
function showSettings(settings: Settings): void {
  const panel = $('settings');
  if (!panel.firstChild) {
    panel.replaceChildren(
      ...SETTINGS.map(({ key, name }) => {
        const box = document.createElement('div');
        box.className = 'setting';
        const label = document.createElement('span');
        label.className = 'setting-name';
        label.textContent = name;
        const choice = document.createElement('span');
        choice.className = 'choice';
        choice.dataset.setting = key;
        for (const c of choicesOf(key)) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.value = c.value;
          button.textContent = c.label;
          choice.append(button);
        }
        box.append(label, choice);
        return box;
      }),
    );
  }
  for (const choice of panel.querySelectorAll<HTMLElement>('.choice')) {
    const value = String(settings[choice.dataset.setting as keyof Settings]);
    for (const button of choice.querySelectorAll<HTMLButtonElement>('button')) button.classList.toggle('on', button.dataset.value === value);
  }
  // The chosen level by name.
  const levelName = panel.querySelector<HTMLElement>('.choice[data-setting="level"]')?.previousElementSibling as HTMLElement | null;
  if (levelName) {
    const name = settings.level === 'random' ? '' : (state.levels[Number(settings.level) - 1] ?? '');
    levelName.textContent = name ? `Level · ${name}` : 'Level';
  }
}

function onError(msg: ErrorMsg): void {
  conn.stop();
  const wasJoined = state.joined;
  state.joined = false;
  releaseAll();
  switch (msg.code) {
    case 'replaced':
      // The same player opened the controller somewhere else. Don't take the slot back automatically,
      // or the two would keep taking it from each other.
      showMessage('This controller was opened in another tab or on another device.', 'Use this one', () => {
        hideMessage();
        state.joined = wasJoined;
        conn.start();
      });
      return;
    case 'room_closed':
      localStorage.removeItem(tokenKey(state.code));
      showJoin('The game on the TV has ended. Scan the new QR code on the TV.');
      return;
    case 'no_room':
      localStorage.removeItem(tokenKey(state.code));
      showJoin(`There's no game with the code ${state.code}. Check the code on the TV.`);
      return;
    case 'room_full':
      showJoin('This game is full: 4 players have already joined.');
      return;
    case 'busy':
      showJoin('Server busy, try again later.');
      return;
    case 'too_many':
      showJoin('Too many games from your network.');
      return;
    default:
      showJoin('Something went wrong. Please try again.');
  }
}

// --- Screens -----------------------------------------------------------------------

function showJoin(error = ''): void {
  hideMessage();
  document.body.classList.remove('playing');
  pad.hidden = true;
  joinScreen.hidden = false;
  codeInput.value = state.code;
  nameInput.value = state.name;
  joinError.textContent = error;
}

function showPad(msg: JoinedMsg): void {
  document.documentElement.style.setProperty('--slot', SLOT_COLORS[msg.slot] ?? SLOT_COLORS[0]);
  $('avatar').style.backgroundImage = `url("${characterIdleUrl(msg.slot)}")`;
  $('slot-label').textContent = `P${msg.slot + 1}`;
  $('character').textContent = `${msg.name} · ${CHARACTER_NAMES[msg.slot] ?? ''}`;
  $('host-badge').hidden = !msg.isHost;
  joinScreen.hidden = true;
  pad.hidden = false;
  document.body.classList.add('playing');
  void keepAwake();
}

function showMessage(text: string, button?: string, onButton?: () => void): void {
  messageText.textContent = text;
  messageButton.hidden = !button;
  messageButton.textContent = button ?? '';
  messageButton.onclick = onButton ?? null;
  messageEl.hidden = false;
}

function hideMessage(): void {
  messageEl.hidden = true;
}

joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = normalizeCode(codeInput.value);
  if (!code) {
    joinError.textContent = 'The room code is the 4 letters shown on the TV.';
    return;
  }
  if (code !== state.code) history.replaceState(null, '', `/c/${code}`);
  state.code = code;
  state.name = cleanName(nameInput.value);
  localStorage.setItem(NAME_KEY, state.name);
  joinError.textContent = '';
  goFullscreen();
  keepAwakeOnTap();
  conn.start();
});

// Names are what the TV's pixel font can draw: letters and digits only.
nameInput.addEventListener('input', () => {
  const cleaned = cleanName(nameInput.value).slice(0, NAME_MAX);
  if (cleaned !== nameInput.value) nameInput.value = cleaned;
});

function goFullscreen(): void {
  // Android only: iPhones don't allow fullscreen for web pages.
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen) {
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }
}

// --- Keep the screen on (10.1) ----------------------------------------------------------
// Wake Lock where the browser offers it (HTTPS only). Otherwise, or when it is refused, a silent looping
// video does the job; it can only start from a tap, so every tap on the controller makes sure it plays.

let wakeLock: WakeLockSentinel | null = null;
let useAwakeVideo = !('wakeLock' in navigator);

async function keepAwake(): Promise<void> {
  if (useAwakeVideo || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => (wakeLock = null));
  } catch {
    useAwakeVideo = true; // refused (low battery, a browser setting): the next tap starts the video
  }
}

/** Called on every tap: starts or resumes the video when it is the way to keep the screen on. */
function keepAwakeOnTap(): void {
  if (useAwakeVideo) playAwakeVideo();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (state.joined) void keepAwake();
  } else {
    releaseAll();
  }
});

// --- Buttons -------------------------------------------------------------------------
// Each touch counts for the nearest button in its half of the screen, so a touch area is
// much larger than the button drawn (10.1), and a thumb can slide from one button to another.

const buttonEls = [...document.querySelectorAll<HTMLElement>('#buttons .btn')];
const pointers = new Map<number, { x: number; y: number }>();

function buttonAt(x: number, y: number): number {
  if (y < $('bar').getBoundingClientRect().bottom) return 0;
  const leftHalf = x < innerWidth / 2;
  let best = 0;
  let bestDist = Infinity;
  for (const el of buttonEls) {
    if (el.classList.contains('dpad') !== leftHalf) continue;
    const r = el.getBoundingClientRect();
    const dist = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
    if (dist < bestDist) {
      bestDist = dist;
      best = Number(el.dataset.button);
    }
  }
  return best;
}

function updateButtons(): void {
  let buttons = 0;
  for (const p of pointers.values()) buttons |= buttonAt(p.x, p.y);
  if (buttons === state.buttons) return;
  state.buttons = buttons;
  for (const el of buttonEls) el.classList.toggle('pressed', (buttons & Number(el.dataset.button)) !== 0);
  sendInput();
}

function releaseAll(): void {
  pointers.clear();
  updateButtons();
}

/** Real buttons (Start, Pause, the settings) work as normal buttons, not as game buttons; the settings scroll. */
const isUiButton = (target: EventTarget | null) => target instanceof Element && target.closest('button, #settings') !== null;

pad.addEventListener('pointerdown', (e) => {
  keepAwakeOnTap();
  if (isUiButton(e.target)) return;
  e.preventDefault();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  updateButtons();
});
pad.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  updateButtons();
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  pad.addEventListener(type, (e) => {
    pointers.delete(e.pointerId);
    updateButtons();
  });
}
// iOS: stop long presses from selecting text or showing the magnifier.
pad.addEventListener(
  'touchstart',
  (e) => {
    if (!isUiButton(e.target)) e.preventDefault();
  },
  { passive: false },
);
$('start-button').addEventListener('click', () => conn.send({ t: 'start' }));
$('pause-button').addEventListener('click', () => conn.send({ t: 'pause' }));
$('resume-button').addEventListener('click', () => conn.send({ t: 'resume' }));
$('end-button').addEventListener('click', () => conn.send({ t: 'end' }));
$('settings').addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLButtonElement>('.choice button');
  const setting = button?.closest<HTMLElement>('.choice')?.dataset.setting;
  if (button && setting) conn.send({ t: 'settings', [setting]: button.dataset.value });
});
pad.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('blur', releaseAll);

function sendInput(): void {
  if (!state.joined) return;
  state.seq = (state.seq + 1) % 1_000_000;
  conn.send({ t: 'in', b: state.buttons, s: state.seq });
}

setInterval(sendInput, INPUT_REPEAT_MS);
setInterval(() => {
  if (state.joined) conn.send({ t: 'ping', ts: performance.now() });
}, PING_MS);

// --- Start -----------------------------------------------------------------------------

if (state.code && localStorage.getItem(tokenKey(state.code))) {
  // Reloaded or came back: take the slot back without asking again.
  showMessage('Connecting…');
  conn.start();
} else {
  showJoin();
}
