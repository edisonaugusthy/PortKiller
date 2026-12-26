import { createElement, Settings as Gear, Square, ArrowUpRight, ArrowLeft, ChevronLeft, Pin, Copy, Check } from 'lucide';
import { createBackend } from './backend';
import type { Backend, PortProcess, ProcessDetails, Settings } from './types';
import './style.css';

const icons = { settings: Gear, stop: Square, go: ArrowUpRight, back: ChevronLeft, backWin: ArrowLeft, pin: Pin, copy: Copy, check: Check };
/** The app's own mark, the same socket as the menu bar glyph. */
const SOCKET = '<svg class="socket" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M9.5 9.5v5M14.5 9.5v5"/></svg>';
type IconName = keyof typeof icons;
const icon = (name: IconName, extra = ''): string => createElement(icons[name], { width: 16, height: 16, 'aria-hidden': 'true', class: extra }).outerHTML;
const esc = (value: string | number): string => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
const app = document.querySelector<HTMLElement>('#app')!;

const IDLE_CHOICES = [15, 30, 60, 180, 720];
/** Windows gets its own look, words and shortcuts; it has one End task action and no menu bar count. */
const WINDOWS = navigator.userAgent.includes('Windows') || (import.meta.env.DEV && new URLSearchParams(location.search).has('windows'));
if (WINDOWS) document.documentElement.dataset.platform = 'windows';
const WORDS = WINDOWS
  ? { stop: 'End', stopButton: 'End task', stopAll: 'End all', stopping: 'Ending…', stopped: 'Ended', stopHint: 'End task', login: 'Start with Windows', quit: 'Exit PortKiller' }
  : { stop: 'Stop', stopButton: 'Stop', stopAll: 'Stop all', stopping: 'Stopping…', stopped: 'Stopped', stopHint: 'Stop · Option-click to force quit', login: 'Open at login', quit: 'Quit PortKiller' };
/** Shortcut labels for the right-click menu. The handlers are in the keydown listener below. */
const KEYS = WINDOWS
  ? { open: 'Ctrl+O', copy: 'Ctrl+C', pin: 'Ctrl+P', stop: 'Del', force: '' }
  : { open: '⌘O', copy: '⌘C', pin: '⌘P', stop: '⌘⌫', force: '⌥⌘⌫' };
/** The port of the server this page comes from (the dev server in `tauri dev`). Stopping it closes PortKiller. */
const OWN_PORT = location.protocol.startsWith('http') && location.port ? Number(location.port) : null;
/** Ports that are not web pages, so they get Copy but no Open. */
const NOT_WEB = new Set([5432, 3306, 6379, 27017, 9229, 9222, 11211, 5672]);
/** Glyphs for command-line servers, which have no app icon of their own. */
const GLYPHS: [RegExp, string, string][] = [
  [/^next/, 'N', '#18181b'], [/^vite/, 'V', '#7c5cff'], [/^(node|bun|deno)/, 'JS', '#3c873a'],
  [/^(python|uvicorn|django|gunicorn)/, 'Py', '#3572a5'], [/^(rails|ruby|puma)/, 'Rb', '#b52e31'],
  [/^postgres/, 'Pg', '#336791'], [/^redis/, 'Re', '#c6302b'], [/^mysql/, 'My', '#00758f'], [/^mongo/, 'Mg', '#3f9142'],
  [/^docker/, 'D', '#1d63ed'], [/^webpack/, 'W', '#2b7bd4'], [/^storybook/, 'S', '#e0437a'], [/^(java|gradle)/, 'Jv', '#b07219'],
];

type View = 'list' | 'settings';

let backend: Backend;
let processes: PortProcess[] = [];
let view: View = 'list';
/** The row whose card is open. */
let opened: string | null = null;
/** Set when the card of a search's only match was closed, so it does not open again by itself. */
let collapsed = false;
let pending: { process: PortProcess; force: boolean } | null = null;
let pendingIdle: PortProcess[] | null = null;
/** The row picked with the arrow keys; shortcuts act on it. */
let selected: string | null = null;
/** The open right-click menu: its row and where it was opened, relative to the panel. */
let menu: { identity: string; x: number; y: number } | null = null;
let query = '';
let settings: Settings = { showCount: true, launchAtLogin: false, idleMinutes: 30, pinned: [], appearance: 'auto' };
let error = '';
let scanError = '';
let notice = '';
let copiedPort: number | null = null;
let available: string | null = null;
let updating = false;
/** The update could not be installed in place, so the button offers the installer instead. */
let updateFailed = false;
let loading = true;
let scanning = false;
let stopping = false;
let settingsSaving = false;
let disposed = false;
let scans = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let scheduledRender = false;
let lastHtml = '';
/** Set while a render puts focus back, so that alone never changes the selection. */
let restoringFocus = false;
const details = new Map<string, ProcessDetails | 'loading' | 'error'>();
/** Bundle path → icon data URL, null when it has none, or 'loading'. Lives only while the menu is open. */
const appIcons = new Map<string, string | null | 'loading'>();

// Formatting

function ports(process: PortProcess): number[] { return [...new Set(process.listeners.map(listener => listener.port))].sort((a, b) => a - b); }
function portList(process: PortProcess): string {
  const list = ports(process).map(String);
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list.join('');
}
/** The port Open goes to: the one the row shows, unless that is not a web server. */
function webPort(process: PortProcess): number | undefined { return [leadPort(process), ...ports(process)].find(port => !NOT_WEB.has(port)); }
function title(process: PortProcess): string { return process.project && process.project !== 'local' ? process.project : process.app; }
function displayName(process: PortProcess): string { return isOwn(process) ? 'PortKiller' : title(process); }
function bytes(value: number | null): string {
  if (value === null) return '–';
  const mb = value / 1048576;
  return mb >= 1000 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}
function shortPath(path: string): string { return path.replace(/^\/Users\/[^/]+/, '~'); }

// Grouping

function pinKey(process: PortProcess): string { return `${process.executable}|${process.project}`; }
function isPinned(process: PortProcess): boolean { return settings.pinned.includes(pinKey(process)); }
function isOwn(process: PortProcess): boolean { return OWN_PORT !== null && ports(process).includes(OWN_PORT); }
/** PortKiller's own server is never idle, so Stop all cannot close the app. */
function isIdle(process: PortProcess): boolean {
  return !isPinned(process) && !isOwn(process) && process.idleSeconds !== null && process.idleSeconds >= settings.idleMinutes * 60;
}
function stopQuestion(process: PortProcess, force: boolean): string {
  return `${force ? 'Force quit' : WORDS.stop} ${isOwn(process) ? 'and close PortKiller' : title(process)}?`;
}
function idleTargets(): PortProcess[] { return processes.filter(process => isIdle(process) && matches(process, needle())); }
function needle(): string { return query.trim().toLowerCase(); }
function matches(process: PortProcess, needle: string): boolean {
  if (!needle) return true;
  return [process.app, process.name, process.project, process.pid, ...ports(process).map(port => `:${port}`)].join(' ').toLowerCase().includes(needle);
}
function find(identity: string): PortProcess | undefined { return processes.find(process => process.identity === identity); }

/** Pinned first, then Running (PortKiller's own server last), then Idle by memory. */
function sections(): { name: string; list: PortProcess[] }[] {
  const visible = processes.filter(process => matches(process, needle()));
  const pinned = visible.filter(process => isPinned(process) && !isOwn(process)).sort((a, b) => ports(a)[0] - ports(b)[0]);
  const running = visible.filter(process => !isIdle(process) && (!isPinned(process) || isOwn(process)))
    .sort((a, b) => Number(isOwn(a)) - Number(isOwn(b)) || ports(a)[0] - ports(b)[0]);
  const idle = visible.filter(isIdle).sort((a, b) => (b.memoryBytes ?? 0) - (a.memoryBytes ?? 0));
  return [{ name: 'Pinned', list: pinned }, { name: 'Running', list: running }, { name: 'Idle', list: idle }].filter(section => section.list.length);
}
function visibleOrder(): PortProcess[] { return sections().flatMap(section => section.list); }
/** The app whose card is open: the one picked, or a search's only match. */
function openedProcess(): PortProcess | undefined {
  if (opened) return find(opened);
  if (!needle() || collapsed) return undefined;
  const order = visibleOrder();
  return order.length === 1 ? order[0] : undefined;
}
/** The port that leads a row: the one the search matches, else the lowest. */
function leadPort(process: PortProcess): number {
  const digits = needle().replace(/^:/, '');
  const list = ports(process);
  return (digits && list.find(port => String(port).includes(digits))) || list[0];
}

// Rendering

function processIcon(process: PortProcess, extra = ''): string {
  return isOwn(process) ? `<span class="icon own ${extra}" aria-hidden="true">${SOCKET}</span>` : appIcon(process.app, process.bundle, extra);
}

function appIcon(app: string, bundle: string | null, extra = ''): string {
  const image = bundle ? appIcons.get(bundle) : undefined;
  if (bundle && image === undefined) void loadIcon(bundle);
  if (typeof image === 'string' && image !== 'loading') return `<img class="icon ${extra}" src="${esc(image)}" alt="">`;
  const name = app.toLowerCase();
  const [, glyph, color] = GLYPHS.find(([pattern]) => pattern.test(name)) ?? [null, (app.match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase(), '#6b7280'];
  return `<span class="icon ${extra}" style="--tile:${color}" aria-hidden="true">${esc(glyph)}</span>`;
}

function round(name: IconName, label: string, attributes = '', extra = ''): string {
  return `<button class="round ${extra}" aria-label="${esc(label)}" title="${esc(label)}" ${attributes}>${icon(name)}</button>`;
}

/** The port number, with the digits that match the search at full strength. */
function portNumber(port: number): string {
  const text = String(port), digits = needle().replace(/^:/, '');
  const at = digits ? text.indexOf(digits) : -1;
  if (at < 0) return `<span class="port">${text}</span>`;
  return `<span class="port"><i>${text.slice(0, at)}</i>${digits}<i>${text.slice(at + digits.length)}</i></span>`;
}

function confirmButtons(force: boolean, action: string, label: string): string {
  const busy = stopping ? 'disabled' : '';
  return `<div class="buttons"><button class="plain" data-action="cancel" ${busy}>Cancel</button><button class="primary" data-action="${action}" ${busy}>${stopping ? WORDS.stopping : force ? 'Force quit' : label}</button></div>`;
}

/** Names every port that will be freed, from the snapshot being confirmed. */
function confirmCard({ process, force }: { process: PortProcess; force: boolean }): string {
  const question = stopQuestion(process, force);
  return `<div class="card stopping" role="alertdialog" aria-label="${esc(`${question} Ports ${portList(process)}`)}">
    <div class="question">${processIcon(process)}<strong>${esc(question)}</strong></div>
    <div class="ports">${ports(process).map(port => `<span>${port}</span>`).join('')}</div>
    ${confirmButtons(force, 'confirm', WORDS.stopButton)}</div>`;
}

function confirmIdleCard(targets: PortProcess[]): string {
  const question = `${WORDS.stop} ${targets.length} idle app${targets.length === 1 ? '' : 's'}?`;
  const rows = targets.map(process => ports(process).map((port, index) =>
    `<div class="line"><span class="port">${port}</span>${index ? '' : `${processIcon(process)}<span class="name">${esc(displayName(process))}</span>`}</div>`).join('')).join('');
  return `<div class="card stopping" role="alertdialog" aria-label="${esc(question)}"><strong>${esc(question)}</strong>${rows}${confirmButtons(false, 'confirm-idle', WORDS.stopAll)}</div>`;
}

function portButtons(port: number): string {
  const web = NOT_WEB.has(port) ? '' : `<button class="act" data-action="open-port" data-port="${port}" aria-label="Open localhost:${port} in browser" title="Open in browser">${icon('go')}</button>`;
  return `${web}<button class="act" data-action="copy" data-port="${port}" aria-label="Copy localhost:${port}" title="Copy address">${icon(copiedPort === port ? 'check' : 'copy')}</button>`;
}

function openCard(process: PortProcess): string {
  const id = esc(process.identity);
  const lead = leadPort(process);
  const info = details.get(process.identity);
  const folder = info === undefined || info === 'loading' ? '…' : info === 'error' || !info.cwd ? '' : shortPath(info.cwd);
  const command = info && typeof info === 'object' ? info.command : '';
  const memory = process.memoryBytes === null ? '' : bytes(process.memoryBytes);
  const pinned = isPinned(process);
  const pin = isOwn(process) ? '' : `<button class="plain pin" data-action="pin" data-id="${id}" aria-pressed="${pinned}" aria-label="${pinned ? 'Unpin' : 'Pin'}" title="${pinned ? 'Unpin' : 'Pin'}" ${settingsSaving ? 'disabled' : ''}>${icon('pin')}</button>`;
  return `<div class="card" data-row="${id}">
    <div class="line"><button class="open" data-action="open" data-id="${id}" aria-expanded="true" aria-label="${esc(`${displayName(process)}, port ${portList(process)}`)}">${portNumber(lead)}${processIcon(process)}<span class="name">${esc(displayName(process))}</span></button>${portButtons(lead)}</div>
    ${ports(process).filter(port => port !== lead).map(port => `<div class="line"><span class="port">${port}</span><span class="name"></span>${portButtons(port)}</div>`).join('')}
    ${folder || memory ? `<div class="facts"><span title="${esc(command || folder)}">${esc(folder)}</span><span>${memory}</span></div>` : ''}
    <div class="buttons"><button class="primary" data-action="stop" data-id="${id}" title="${WORDS.stopHint}" ${stopping ? 'disabled' : ''}>${WORDS.stopButton}</button>${pin}</div>
  </div>`;
}

function row(process: PortProcess): string {
  if (pending?.process.identity === process.identity) return confirmCard(pending);
  if (openedProcess()?.identity === process.identity) return openCard(process);
  const id = esc(process.identity);
  const others = ports(process).filter(port => port !== leadPort(process));
  const more = others.length ? `<span class="more" title="${esc(others.join(', '))}">+${others.length}</span>` : '';
  const web = webPort(process);
  const open = web === undefined ? '' : `<button class="act go" data-action="open-port" data-port="${web}" aria-label="Open localhost:${web} in browser" title="Open in browser">${icon('go')}</button>`;
  const classes = ['row', isIdle(process) && !needle() && 'idle', selected === process.identity && 'selected', menu?.identity === process.identity && 'menu-open'].filter(Boolean).join(' ');
  return `<div class="${classes}" data-row="${id}">
    <button class="open" data-action="open" data-id="${id}" aria-expanded="false" aria-label="${esc(`${displayName(process)}, port ${portList(process)}`)}">
      ${portNumber(leadPort(process))}${processIcon(process)}<span class="name">${esc(displayName(process))}</span>${more}
    </button>
    ${isPinned(process) ? `<span class="pinned" role="img" aria-label="Pinned">${icon('pin')}</span>` : ''}
    <span class="acts">${open}<button class="act stop" data-action="stop" data-id="${id}" aria-label="${esc(`${WORDS.stop} ${portList(process)}`)}" title="${WORDS.stopHint}" ${stopping ? 'disabled' : ''}>${icon('stop')}</button></span>
  </div>`;
}

function contextMenu(): string {
  const process = menu && find(menu.identity);
  if (!menu || !process) return '';
  const id = esc(process.identity);
  const web = webPort(process);
  const item = (label: string, keys: string, attributes: string): string =>
    `<button role="menuitem" ${attributes}><span>${esc(label)}</span>${keys ? `<kbd>${keys}</kbd>` : ''}</button>`;
  return `<div class="menu" role="menu" aria-label="${esc(`Actions for ${displayName(process)}`)}" style="left:${menu.x}px;top:${menu.y}px">
    ${web === undefined ? '' : item('Open in browser', KEYS.open, `data-action="open-port" data-port="${web}"`)}
    ${item('Copy address', KEYS.copy, `data-action="copy" data-port="${leadPort(process)}"`)}
    ${isOwn(process) ? '' : item(isPinned(process) ? 'Unpin' : 'Pin', KEYS.pin, `data-action="pin" data-id="${id}"`)}
    <div class="separator" role="separator"></div>
    ${item(WORDS.stopButton, KEYS.stop, `data-action="stop" data-id="${id}"`)}
    ${WINDOWS ? '' : item('Force quit', KEYS.force, `data-action="force" data-id="${id}"`)}
  </div>`;
}

function message(text: string, button = '', role = 'status'): string {
  return `<div class="message" role="${role}"><strong>${esc(text)}</strong>${button}</div>`;
}

function sectionView(name: string, list: PortProcess[]): string {
  if (name !== 'Idle') return `<section aria-label="${name}">${list.map(row).join('')}</section>`;
  if (pendingIdle) {
    // The snapshot being confirmed, so what is shown is what will be stopped.
    const asked = new Set(pendingIdle.map(process => process.identity));
    return `<section aria-label="Idle">${confirmIdleCard(pendingIdle)}${list.filter(process => !asked.has(process.identity)).map(row).join('')}</section>`;
  }
  const stopAll = list.length > 1 ? `<button data-action="stop-idle" ${stopping ? 'disabled' : ''}>${WORDS.stopAll}</button>` : '';
  return `<section aria-label="Idle"><div class="section-head"><span>Idle</span>${stopAll}</div>${list.map(row).join('')}</section>`;
}

function listView(): string {
  const groups = sections();
  if (pendingIdle && !groups.some(group => group.name === 'Idle')) groups.push({ name: 'Idle', list: [] });
  const body = loading
    ? `<section class="skeletons" aria-busy="true" aria-label="Loading">${['42%', '28%', '36%', '50%'].map(width => `<div class="skeleton" aria-hidden="true"><b></b><span class="icon"></span><i style="width:${width}"></i></div>`).join('')}</section>`
    : groups.length ? groups.map(({ name, list }) => sectionView(name, list)).join('')
    : scanError && !processes.length ? message('Couldn’t read open ports', `<button class="chip" data-action="retry" title="${esc(scanError)}">Try again</button>`, 'alert')
    : needle() ? message(`No match for ${/^:?\d+$/.test(needle()) ? needle().replace(':', '') : `“${query.trim()}”`}`, '<button class="chip" data-action="clear">Clear</button>')
    : error ? '' : message('No open ports');
  const gear = round('settings', available ? 'Settings, update available' : 'Settings', 'data-action="settings"', available ? 'dot' : '');
  return `<div class="top"><input id="search" aria-label="Search" placeholder="Search" value="${esc(query)}" autocomplete="off" spellcheck="false">${gear}</div>
    <div class="list">${body}</div>${bars()}${contextMenu()}`;
}

function bars(): string {
  if (error) return `<div class="bar error" role="alert">${esc(error)}</div>`;
  if (scanError && processes.length) return `<div class="bar error" role="alert"><span title="${esc(scanError)}">Couldn’t read open ports</span><button class="chip" data-action="retry">Try again</button></div>`;
  if (notice) return `<div class="bar notice" role="status">${icon('check')}<span>${esc(notice)}</span></div>`;
  return '';
}

function settingsView(): string {
  const busy = settingsSaving ? 'disabled' : '';
  const options = IDLE_CHOICES.map(minutes => `<option value="${minutes}" ${settings.idleMinutes === minutes ? 'selected' : ''}>${minutes < 60 ? `${minutes} min` : `${minutes / 60} hour${minutes === 60 ? '' : 's'}`}</option>`).join('');
  // A segmented control on macOS; a drop-down, as in Windows Settings, on Windows.
  const appearance = WINDOWS
    ? `<select data-appearance aria-label="Appearance" ${busy}>${(['auto', 'light', 'dark'] as const).map(value => `<option value="${value}" ${settings.appearance === value ? 'selected' : ''}>${value === 'auto' ? 'System' : `${value[0].toUpperCase()}${value.slice(1)}`}</option>`).join('')}</select>`
    : `<div class="segmented" role="group" aria-label="Appearance">${(['auto', 'light', 'dark'] as const).map(value => `<button data-action="appearance" data-value="${value}" aria-pressed="${settings.appearance === value}" ${busy}>${value[0].toUpperCase()}${value.slice(1)}</button>`).join('')}</div>`;
  const update = available
    ? `<div class="update" role="status"><strong aria-label="Version ${esc(available)} is available">${esc(available)}</strong>${updateFailed ? '<button data-action="download">Download</button>' : `<button data-action="update" ${updating ? 'disabled' : ''}>${updating ? 'Updating…' : 'Update'}</button>`}</div>` : '';
  return `<header class="header">${round(WINDOWS ? 'backWin' : 'back', 'Back', 'data-action="back"')}<h1>Settings</h1></header>
    ${update}
    <div class="settings">
      <label class="setting"><span>${WORDS.login}</span><input type="checkbox" role="switch" class="switch" data-login ${settings.launchAtLogin ? 'checked' : ''} ${busy}></label>
      ${WINDOWS ? '' : `<label class="setting"><span>Count in menu bar</span><input type="checkbox" role="switch" class="switch" data-count ${settings.showCount ? 'checked' : ''} ${busy}></label>`}
      <label class="setting"><span>Idle after</span><select data-idle ${busy}>${options}</select></label>
      <div class="setting"><span>Appearance</span>${appearance}</div>
    </div>
    ${error ? bars() : ''}<div class="actions"><button class="chip wide" data-action="quit">${WORDS.quit}</button></div>`;
}

function render(): void {
  if (disposed) return;
  if (opened && !find(opened)) opened = null;
  // An app that has gone needs no confirmation, and must not keep the shortcuts waiting for one.
  if (pending && !stopping && !find(pending.process.identity)) pending = null;
  if (selected && !find(selected)) selected = null;
  if (menu && (!find(menu.identity) || view !== 'list')) menu = null;
  const shown = view === 'list' ? openedProcess() : undefined;
  if (shown && !details.has(shown.identity)) void loadDetails(shown);
  const content = view === 'settings' ? settingsView() : listView();
  const html = `<section class="panel" aria-label="PortKiller">${content}</section>`;
  // Most scans change nothing the list shows, so the DOM is left alone.
  if (html === lastHtml) return;
  lastHtml = html;
  const focused = document.activeElement as HTMLElement | null;
  const editing = focused instanceof HTMLInputElement && focused.id === 'search';
  const caret = editing ? focused.selectionStart : null;
  const inMenu = !!focused?.closest('.menu');
  const focusKey = !editing && !inMenu && focused?.dataset.action ? `[data-action="${focused.dataset.action}"]${focused.dataset.id ? `[data-id="${CSS.escape(focused.dataset.id)}"]` : ''}${focused.dataset.port ? `[data-port="${focused.dataset.port}"]` : ''}` : '';
  const scrollTop = app.querySelector('.list, .settings')?.scrollTop ?? 0;
  app.innerHTML = html;
  bindInputs();
  const scroller = app.querySelector<HTMLElement>('.list, .settings');
  if (scroller) scroller.scrollTop = scrollTop;
  placeMenu();
  if (inMenu && menu) {
    app.querySelector<HTMLElement>('.menu [role="menuitem"]')?.focus();
  } else if (editing) {
    const input = document.querySelector<HTMLInputElement>('#search');
    input?.focus();
    if (caret !== null) input?.setSelectionRange(caret, caret);
  } else if (focusKey) {
    restoringFocus = true;
    app.querySelector<HTMLElement>(focusKey)?.focus();
    restoringFocus = false;
  }
}
function scheduleRender(): void {
  if (scheduledRender || disposed) return;
  scheduledRender = true;
  requestAnimationFrame(() => { scheduledRender = false; render(); });
}
/** Keeps the menu inside the panel: flips it above the pointer or left of it when it would overflow. */
function placeMenu(): void {
  const element = app.querySelector<HTMLElement>('.menu');
  const panel = app.querySelector<HTMLElement>('.panel');
  if (!element || !panel || !menu) return;
  // A short list grows the window so the whole menu shows.
  panel.style.minHeight = `${menu.y + element.offsetHeight + 8}px`;
  const room = panel.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  if (box.bottom > room.bottom - 4) element.style.top = `${Math.max(4, menu.y - box.height)}px`;
  if (box.right > room.right - 4) element.style.left = `${Math.max(4, room.width - box.width - 4)}px`;
}
function focusSearch(): void { document.querySelector<HTMLInputElement>('#search')?.focus(); }
function flash(message: string): void {
  notice = message; clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice = ''; scheduleRender(); }, 4000);
}
function go(next: View): void { view = next; opened = null; pending = null; pendingIdle = null; menu = null; error = ''; render(); }
function applyAppearance(): void {
  if (settings.appearance === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.appearance;
}

// Actions

function bindInputs(): void {
  const search = app.querySelector<HTMLInputElement>('#search');
  if (search) search.oninput = () => { query = search.value; pending = null; pendingIdle = null; opened = null; collapsed = false; selected = null; error = ''; render(); };
  const login = app.querySelector<HTMLInputElement>('[data-login]');
  if (login) login.onchange = () => { void saveSettings({...settings, launchAtLogin: login.checked}); };
  const count = app.querySelector<HTMLInputElement>('[data-count]');
  if (count) count.onchange = () => { void saveSettings({...settings, showCount: count.checked}); };
  const appearance = app.querySelector<HTMLSelectElement>('[data-appearance]');
  if (appearance) appearance.onchange = () => { void saveSettings({...settings, appearance: appearance.value as Settings['appearance']}); };
  const idle = app.querySelector<HTMLSelectElement>('[data-idle]');
  if (idle) idle.onchange = () => { void saveSettings({...settings, idleMinutes: Number(idle.value)}); };
}

/** Scrolls an open card or confirmation fully into view in a long list. */
function revealCard(): void { app.querySelector('.card')?.scrollIntoView({ block: 'nearest' }); }
function toggleCard(process: PortProcess): void {
  const closing = openedProcess()?.identity === process.identity;
  opened = closing ? null : process.identity;
  collapsed = closing;
  selected = process.identity;
  pending = null; pendingIdle = null; menu = null; error = '';
  // A failed lookup is tried again each time the card opens.
  if (!closing && details.get(process.identity) === 'error') details.delete(process.identity);
  render(); revealCard();
}
function cancelStop(): void {
  const identity = pending?.process.identity;
  pending = null; pendingIdle = null; render();
  const back = identity ? `[data-action="open"][data-id="${CSS.escape(identity)}"]` : '[data-action="stop-idle"]';
  app.querySelector<HTMLElement>(back)?.focus();
}
function askStop(process: PortProcess, force: boolean): void {
  pending = { process: structuredClone(process), force: !WINDOWS && force };
  pendingIdle = null; menu = null; error = ''; notice = ''; render();
  revealCard();
  app.querySelector<HTMLButtonElement>('[data-action="confirm"]')?.focus();
}
function openPort(port: number): void { void backend.openPort(port).catch(reason => { error = String(reason); render(); }); }
function openMenu(process: PortProcess, x: number, y: number): void {
  selected = process.identity; pending = null; pendingIdle = null;
  menu = { identity: process.identity, x: Math.round(x), y: Math.round(y) };
  render();
  app.querySelector<HTMLElement>('.menu [role="menuitem"]')?.focus();
}
function closeMenu(): void {
  if (!menu) return;
  const identity = menu.identity;
  menu = null; render();
  app.querySelector<HTMLElement>(`[data-action="open"][data-id="${CSS.escape(identity)}"]`)?.focus();
}

app.addEventListener('click', event => {
  const target = (event.target as Element).closest<HTMLElement>('[data-action]');
  // Like a native menu, a click outside the menu only dismisses it.
  if (menu && !(event.target as Element).closest('.menu')) { closeMenu(); return; }
  if (!target || (target as HTMLButtonElement).disabled) return;
  menu = null;
  const process = target.dataset.id ? find(target.dataset.id) : undefined;
  const port = Number(target.dataset.port);
  switch (target.dataset.action) {
    case 'settings': go('settings'); break;
    case 'back': go('list'); break;
    case 'quit': void backend.quit().catch(reason => { error = String(reason); render(); }); break;
    case 'open': if (process) toggleCard(process); break;
    case 'stop': if (process) askStop(process, (event as MouseEvent).altKey); break;
    case 'force': if (process) askStop(process, true); break;
    case 'stop-idle':
      // Only the idle apps the current search shows.
      pendingIdle = structuredClone(idleTargets());
      pending = null; error = ''; notice = ''; render();
      app.querySelector<HTMLButtonElement>('[data-action="confirm-idle"]')?.focus();
      break;
    case 'cancel': cancelStop(); break;
    case 'confirm': void stopPending(); break;
    case 'confirm-idle': void stopIdle(); break;
    case 'pin': if (process) void togglePin(process); else render(); break;
    case 'appearance': void saveSettings({...settings, appearance: target.dataset.value as Settings['appearance']}); break;
    case 'open-port': openPort(port); render(); break;
    case 'copy': void copy(port, !!target.closest('.card')); break;
    case 'update': void installUpdate(); break;
    case 'download': void backend.openDownload().catch(reason => { error = String(reason); render(); }); break;
    case 'retry': scanError = ''; loading = true; render(); void refresh(); break;
    case 'clear': query = ''; collapsed = false; render(); focusSearch(); break;
  }
});

app.addEventListener('contextmenu', event => {
  const rowElement = (event.target as Element).closest<HTMLElement>('[data-row]');
  const process = rowElement && find(rowElement.dataset.row!);
  const panel = app.querySelector<HTMLElement>('.panel');
  if (!process || !panel || pending || pendingIdle || stopping) return;
  const room = panel.getBoundingClientRect();
  openMenu(process, event.clientX - room.left, event.clientY - room.top);
});
app.addEventListener('focusin', event => {
  if (restoringFocus) return;
  // Tabbing onto a row selects it, so the shortcuts act on what has focus.
  // Keyboard focus only: re-rendering during a click would swallow the click.
  const open = (event.target as Element).closest<HTMLElement>('.open[data-id]');
  if (open && open.matches(':focus-visible') && selected !== open.dataset.id) { selected = open.dataset.id!; render(); }
});

async function copy(port: number, inCard: boolean): Promise<void> {
  const text = `localhost:${port}`;
  try { await navigator.clipboard.writeText(text); }
  catch {
    // WebKit can refuse the async clipboard API outside a secure, focused context.
    const field = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(field); field.select(); document.execCommand('copy'); field.remove();
  }
  if (inCard) {
    copiedPort = port; render();
    setTimeout(() => { if (copiedPort === port) { copiedPort = null; scheduleRender(); } }, 1500);
  } else {
    flash(`Copied ${text}`); render();
  }
}

async function checkUpdate(): Promise<void> {
  try { available = await backend.updateVersion(); scheduleRender(); }
  catch { /* Offline: try again next time the menu opens. */ }
}

/** PortKiller restarts into the new version, so this only returns if something failed. */
async function installUpdate(): Promise<void> {
  if (updating) return;
  updating = true; error = ''; render();
  try { await backend.installUpdate(); }
  catch (reason) { error = String(reason); updateFailed = true; }
  finally { updating = false; render(); }
}

async function loadIcon(bundle: string): Promise<void> {
  appIcons.set(bundle, 'loading');
  try { appIcons.set(bundle, await backend.icon(bundle)); }
  catch { appIcons.set(bundle, null); }
  scheduleRender();
}

async function loadDetails(process: PortProcess): Promise<void> {
  if (details.has(process.identity) && details.get(process.identity) !== 'error') return;
  details.set(process.identity, 'loading');
  try { details.set(process.identity, await backend.details(process)); }
  catch { details.set(process.identity, 'error'); }
  scheduleRender();
}

async function togglePin(process: PortProcess): Promise<void> {
  const key = pinKey(process);
  const pinned = settings.pinned.includes(key) ? settings.pinned.filter(pin => pin !== key) : [...settings.pinned, key];
  await saveSettings({...settings, pinned});
}

async function refresh(): Promise<void> {
  if (scanning || disposed || document.hidden || stopping) return;
  clearTimeout(timer);
  scanning = true;
  try {
    processes = (await backend.scan()).processes;
    scans++;
    const live = new Set(processes.map(process => process.identity));
    for (const id of details.keys()) if (!live.has(id)) details.delete(id);
    scanError = '';
  } catch (reason) { scanError = String(reason); }
  finally {
    loading = false; scanning = false;
    scheduleRender();
    // CPU needs two samples, so the second scan comes sooner.
    if (!disposed && !document.hidden) timer = setTimeout(() => { void refresh(); }, scans < 2 ? 1000 : 3000);
  }
}

async function stopPending(): Promise<void> {
  if (!pending || stopping) return;
  const target = pending;
  stopping = true; clearTimeout(timer); render();
  try {
    const result = await backend.stop(target.process, target.force);
    flash(result.stopped ? `${target.force ? 'Force quit' : WORDS.stopped} ${portList(target.process)}`
      : WINDOWS ? `${title(target.process)} is still ending.` : `${title(target.process)} is still stopping. ⌥-click Stop to force quit.`);
    pending = null;
    if (result.stopped) opened = null;
  } catch (reason) { error = String(reason); pending = null; }
  finally { stopping = false; render(); await refresh(); }
}

async function stopIdle(): Promise<void> {
  if (!pendingIdle || stopping) return;
  const targets = pendingIdle;
  stopping = true; clearTimeout(timer); render();
  let stopped = 0;
  const failures: string[] = [];
  // One at a time: each stop revalidates that process's identity and port set in Rust.
  for (const process of targets) {
    try {
      if ((await backend.stop(process, false)).stopped) stopped++;
      else failures.push(`${title(process)} is still stopping`);
    } catch (reason) { failures.push(`${title(process)}: ${String(reason)}`); }
  }
  pendingIdle = null; stopping = false;
  if (failures.length) error = `${WORDS.stopped} ${stopped} of ${targets.length}. ${failures[0]}${failures.length > 1 ? ` (+${failures.length - 1} more)` : ''}`;
  else flash(`${WORDS.stopped} ${stopped} app${stopped === 1 ? '' : 's'}`);
  render();
  await refresh();
}

async function saveSettings(next: Settings): Promise<void> {
  if (settingsSaving) return;
  settingsSaving = true; error = ''; render();
  try { await backend.updateSettings(next); settings = next; applyAppearance(); }
  catch (reason) { error = String(reason); }
  finally { settingsSaving = false; render(); }
}

// Keyboard: ↑↓ select, ↩ opens its card, and on the selected app (or the open card)
// ⌘O / Ctrl+O open, ⌘C / Ctrl+C copy, ⌘P / Ctrl+P pin, ⌘⌫ / Del stop, ⌥⌘⌫ force quit,
// Shift+F10 or the menu key for the right-click menu.

function moveSelection(step: number): void {
  const order = visibleOrder();
  if (!order.length) return;
  const index = order.findIndex(process => process.identity === selected);
  const next = index < 0 ? (step > 0 ? 0 : order.length - 1) : index + step;
  if (next < 0) { selected = null; render(); focusSearch(); return; }
  selected = order[Math.min(next, order.length - 1)].identity;
  render();
  const button = app.querySelector<HTMLElement>(`[data-action="open"][data-id="${CSS.escape(selected)}"]`);
  button?.focus();
  button?.scrollIntoView({ block: 'nearest' });
}

function menuKeys(event: KeyboardEvent): void {
  const items = [...app.querySelectorAll<HTMLElement>('.menu [role="menuitem"]')];
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); closeMenu(); }
  else if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length]?.focus(); }
  else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length]?.focus(); }
}

document.addEventListener('keydown', event => {
  if (menu) { menuKeys(event); return; }
  const search = document.activeElement instanceof HTMLInputElement && document.activeElement.id === 'search' ? document.activeElement : null;
  const command = WINDOWS ? event.ctrlKey : event.metaKey;
  const key = event.key.toLowerCase();
  const confirming = !!(pending || pendingIdle);
  if (event.key === 'Escape') {
    event.preventDefault();
    if (confirming) { if (!stopping) cancelStop(); }
    else if (view !== 'list') go('list');
    else if (opened) { const process = find(opened); if (process) toggleCard(process); }
    else if (query) { query = ''; collapsed = false; selected = null; render(); focusSearch(); }
    else if (selected) { selected = null; render(); focusSearch(); }
    else void backend?.close();
    return;
  }
  if (command && key === 'f') {
    event.preventDefault();
    if (view !== 'list') go('list');
    focusSearch();
    return;
  }
  if (confirming) return;
  if (view === 'list' && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && !command && !event.altKey) {
    event.preventDefault();
    moveSelection(event.key === 'ArrowDown' ? 1 : -1);
    return;
  }
  const card = view === 'list' ? openedProcess() : undefined;
  const target = view === 'list' ? (selected ? find(selected) : card) : undefined;
  // In the search field, editing keys keep their usual meaning while it has text.
  const editingText = !!search && (search.value !== '' || (search.selectionStart ?? 0) !== (search.selectionEnd ?? 0));
  if (target) {
    if (search && event.key === 'Enter') {
      event.preventDefault();
      if (card?.identity === target.identity) app.querySelector<HTMLElement>('.card [data-action="stop"]')?.focus();
      else toggleCard(target);
      return;
    }
    if (command && key === 'o') { event.preventDefault(); const port = webPort(target); if (port !== undefined) openPort(port); return; }
    if (command && key === 'c' && !editingText) { event.preventDefault(); void copy(leadPort(target), card?.identity === target.identity); return; }
    if (command && key === 'p') { event.preventDefault(); if (!isOwn(target)) void togglePin(target); return; }
    const stopKey = WINDOWS ? event.key === 'Delete' && !search : command && event.key === 'Backspace' && !editingText;
    if (stopKey) { event.preventDefault(); askStop(target, event.altKey); return; }
    if (view === 'list' && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      const element = app.querySelector<HTMLElement>(`[data-row="${CSS.escape(target.identity)}"]`);
      const panel = app.querySelector<HTMLElement>('.panel');
      if (element && panel) {
        const box = element.getBoundingClientRect(), room = panel.getBoundingClientRect();
        openMenu(target, box.left - room.left + 48, box.bottom - room.top - 4);
      }
      return;
    }
  }
  // WebView2 prints on Ctrl+P and opens files on Ctrl+O; neither belongs in a tray menu.
  if (command && (key === 'p' || key === 'o')) { event.preventDefault(); return; }
  if (view === 'list' && !search && event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    // Typing anywhere in the list starts a search, like a native menu's type-select.
    selected = null;
    focusSearch();
  }
});
document.addEventListener('visibilitychange', () => { clearTimeout(timer); if (!document.hidden && backend) void refresh(); });
window.addEventListener('pagehide', () => { disposed = true; clearTimeout(timer); clearTimeout(noticeTimer); });
// The WebView's own menu (Reload, Inspect) never shows; rows open PortKiller's menu instead.
document.addEventListener('contextmenu', event => event.preventDefault());

let lastHeight = 0;
const observer = new ResizeObserver(() => {
  const panel = app.querySelector<HTMLElement>('.panel');
  if (!panel || !backend) return;
  const height = Math.ceil(panel.getBoundingClientRect().height);
  if (height !== lastHeight) { lastHeight = height; void backend.resize(height).catch(() => {}); }
});
observer.observe(app);
render();
void (async () => {
  try {
    backend = await createBackend();
    await backend.ready();
    settings = await backend.settings();
    applyAppearance();
    void checkUpdate();
    await refresh();
  } catch (reason) { loading = false; error = String(reason); render(); }
})();
