// Abre o Snake Live numa janela exclusiva de aplicativo (Edge ou Chrome no
// modo --app): sem abas, sem barra de endereço, sem botões de navegação.
//
//   npm run janela                      → 9:16, a maior altura que cabe na tela
//   npm run janela -- --altura=1000     → altura (pixels lógicos do Windows)
//   npm run janela -- --simulacao       → começa no modo SIMULAÇÃO
//   npm run janela -- --fps             → mostra FPS e resolução real do canvas
//   npm run janela -- --url=http://localhost:5173
//   npm run janela -- --teste          → só mostra o comando (não abre nada)
//
// A janela usa um perfil próprio do navegador (não mexe no seu perfil
// normal) e permite som sem clique (é a janela da transmissão).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const arg = (name) => process.argv.slice(2).find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const val = (name) => arg(name)?.split('=').slice(1).join('=');

const base = (val('url') ?? 'http://localhost:5173').replace(/\/+$/, '');
const query = new URLSearchParams({ live: '1', modo: arg('simulacao') ? 'sim' : 'tiktok' });
if (arg('fps')) query.set('fps', '1');
const url = `${base}/?${query}`;

const CANDIDATES = [
  join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles ?? 'C:/Program Files', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Google/Chrome/Application/chrome.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
];
const browser = CANDIDATES.find((p) => p && existsSync(p));
if (!browser) {
  console.error('Edge ou Chrome não encontrado. Abra manualmente:', url);
  process.exit(1);
}

/** Área útil da tela principal em pixels lógicos (Windows); null se indisponível. */
function workArea() {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $a=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; "$($a.Width)x$($a.Height)"'],
      { encoding: 'utf8', timeout: 8000 },
    ).trim();
    const [w, h] = out.split('x').map(Number);
    return w > 0 && h > 0 ? { w, h } : null;
  } catch {
    return null;
  }
}

/** Barra de título da janela de aplicativo (pixels lógicos). */
const TITLE_BAR = 32;
const area = workArea();
let height = Number(val('altura')) || (area ? area.h - TITLE_BAR : 960);
let width = Math.round((height * 9) / 16);
if (area && width > area.w) {
  width = area.w;
  height = Math.round((width * 16) / 9);
}

const profile = join(process.env.LOCALAPPDATA ?? join(homedir() || tmpdir(), '.cache'), 'SnakeLive', 'janela-transmissao');
mkdirSync(profile, { recursive: true });

const args = [
  `--app=${url}`,
  `--window-size=${width},${height + TITLE_BAR}`,
  '--window-position=0,0',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
];
if (arg('teste')) {
  console.log([browser, ...args].join('\n  '));
  process.exit(0);
}
spawn(browser, args, { detached: true, stdio: 'ignore' }).unref();

console.log(`[snake-live] janela de transmissão: ${width}×${height} (pixels lógicos) — ${url}`);
console.log('[snake-live] No TikTok LIVE Studio: Adicionar fonte → Captura de janela → "Snake Live".');
console.log('[snake-live] Esc na janela mostra os controles; a resolução real depende da altura física da tela.');
