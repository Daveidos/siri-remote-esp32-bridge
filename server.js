import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = path.join(__dirname, 'firmware/siri_bridge/web/index.html');
const LANG_DIR = path.join(__dirname, 'firmware/siri_bridge/web/lang');
const FLASHER_DIR = path.join(__dirname, 'flasher');
const MARK = '/*LANGS*/{}';

const BUTTONS = [
  'Home/TV', 'Vol+', 'Vol-', 'Click', 'Power', 'Siri', 'Back',
  'Mute', 'Play/Pause', 'Up', 'Right', 'Down', 'Left'
];
const ARROWS = [[1, 0x52], [1, 0x4F], [1, 0x51], [1, 0x50]];
const VOL_UP = [2, 0xE9];
const VOL_DOWN = [2, 0xEA];
const MUTE = [2, 0xE2];
const NONE = [0, 0];
const ENTER = [1, 0x28];
const KEY_S = [1, 0x16];
const OK = [2, 0x41];
const SEARCH = [2, 0x221];
const POWER = [2, 0x30];
const VOICE = [2, 0xCF];

const BUILTIN = [
  ['Universal', [[1, 0x65], VOL_UP, VOL_DOWN, OK, KEY_S, SEARCH, [2, 0x224], MUTE, [2, 0xCD], ...ARROWS]],
  ['Kodi (CoreELEC)', [[1, 0x06], VOL_UP, VOL_DOWN, ENTER, KEY_S, NONE, [1, 0x2A], MUTE, [1, 0x2C], ...ARROWS]],
  ['Android / Fire TV', [[2, 0x223], VOL_UP, VOL_DOWN, OK, POWER, VOICE, [2, 0x224], MUTE, [2, 0xCD], ...ARROWS]],
  ['Custom', [[2, 0x223], VOL_UP, VOL_DOWN, OK, POWER, VOICE, [2, 0x224], MUTE, [2, 0xCD], ...ARROWS]]
];

const SCENARIOS = {
  connected: 'verbunden',
  searching: 'wartet auf Tastendruck',
  pairing: 'nicht gekoppelt',
  ap: 'Hotspot'
};

const NETWORKS = [
  ['Heimnetz-IoT', -48, false],
  ['Heimnetz', -52, false],
  ['FRITZ!Box 7590 KL', -63, false],
  ['Vodafone-A1B2', -71, false],
  ['Gastzugang', -74, true],
  ['WLAN-482913', -80, false],
  ['o2-WLAN67', -86, false]
];

function builtinProfiles() {
  return BUILTIN.map(([name, actions]) => ({
    name,
    map: BUTTONS.map((n, idx) => {
      const [t, c] = actions[idx];
      return { n, t, m: 0, c };
    })
  }));
}

function defaultConfig() {
  return {
    active: 2,
    profiles: builtinProfiles(),
    ledType: 0,
    ledPin: 48,
    ledInv: 0,
    ledBri: 24,
    ledDark: 0,
    itv: 12,
    stale: 300,
    wifiBoot: 0,
    mins: 5,
    siri: 1,
    touchSwipe: 1,
    swipeSens: 3,
    touchRing: 1,
    ringSens: 3
  };
}

function loadLangs(langDir = LANG_DIR) {
  const langs = {};
  const files = fs.readdirSync(langDir).filter((f) => f.endsWith('.json')).sort();
  for (const file of files) {
    const code = path.basename(file, '.json');
    langs[code] = JSON.parse(fs.readFileSync(path.join(langDir, file), 'utf8'));
  }
  return langs;
}

function validateLangs(indexPath = INDEX_PATH) {
  const langDir = path.join(path.dirname(indexPath), 'lang');
  const langs = loadLangs(langDir);
  const problems = [];
  if (!langs.en) return ['lang/en.json fehlt'];
  const refKeys = new Set(Object.keys(langs.en));
  const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const [code, texts] of Object.entries(langs)) {
    for (const k of refKeys) {
      if (!(k in texts)) problems.push(`${code}: fehlt ${k}`);
    }
    for (const k of Object.keys(texts)) {
      if (!refKeys.has(k)) problems.push(`${code}: überzählig ${k}`);
      else if (placeholders(texts[k]) !== placeholders(langs.en[k])) {
        problems.push(`${code}: andere Platzhalter in ${k}`);
      }
    }
  }
  const html = fs.readFileSync(indexPath, 'utf8');
  const used = new Set([
    ...[...html.matchAll(/data-i18n(?:-html|-title)?="([^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]),
    ...[...html.matchAll(/'(@[\w.]+)'/g)].map((m) => m[1].slice(1))
  ]);
  for (const k of used) {
    if (!k.endsWith('.') && !refKeys.has(k)) problems.push(`Seite verwendet unbekannten Schlüssel ${k}`);
  }
  return problems;
}

function bundleHtml(indexPath = INDEX_PATH) {
  const html = fs.readFileSync(indexPath, 'utf8');
  if (!html.includes(MARK)) {
    throw new Error(`${indexPath} does not contain ${MARK}`);
  }
  const langDir = path.join(path.dirname(indexPath), 'lang');
  const data = JSON.stringify(loadLangs(langDir)).replace(/<\//g, '<\\/');
  return html.replace(MARK, data);
}

function getLatestMtimeNs() {
  const files = [
    INDEX_PATH,
    ...fs.readdirSync(LANG_DIR).filter((f) => f.endsWith('.json')).map((f) => path.join(LANG_DIR, f))
  ];
  let max = 0;
  for (const file of files) {
    const mtime = Math.floor(fs.statSync(file).mtimeMs * 1e6);
    if (mtime > max) max = mtime;
  }
  return String(max);
}

const bundleIdx = process.argv.indexOf('--bundle');
if (bundleIdx !== -1) {
  const srcHtml = process.argv[bundleIdx + 1] || INDEX_PATH;
  const outHeader = process.argv[bundleIdx + 2];
  const problems = validateLangs(srcHtml);
  if (problems.length) {
    for (const p of problems) console.error('Sprachdateien:', p);
    process.exit(1);
  }
  const bundled = bundleHtml(srcHtml);
  if (bundled.includes(')HTML"')) {
    throw new Error('HTML contains raw string terminator )HTML"');
  }
  if (outHeader) {
    fs.writeFileSync(
      outHeader,
      '// ERZEUGT von firmware/build.sh aus web/index.html und web/lang/*.json – nicht von Hand ändern.\n' +
        '#pragma once\n\n#include <Arduino.h>\n\n' +
        'static const char INDEX_HTML[] PROGMEM = R"HTML(' + bundled + ')HTML";\n',
      'utf8'
    );
  }
  process.exit(0);
}

if (process.argv.includes('--check')) {
  const problems = validateLangs(INDEX_PATH);
  if (problems.length) {
    for (const p of problems) console.error('Sprachdateien:', p);
    process.exit(1);
  }
  const html = bundleHtml(INDEX_PATH);
  if (!html.includes('Siri Bridge')) {
    throw new Error('Bundled HTML verification failed');
  }
  console.log('Bundle and i18n check passed.');
  process.exit(0);
}

class MockDongle {
  constructor() {
    this.started = Date.now() / 1000;
    this.scenario = 'connected';
    this.version = 'v0.3.1-dev';
    this.cfg = defaultConfig();
    this.ssid = 'Heimnetz-IoT';
    this.net = { dhcp: true, ip: '', mask: '', gw: '', dns: '' };
    this.password = '';
  }

  state() {
    const now = Date.now() / 1000;
    const ap = this.scenario === 'ap';
    const ble = ap ? 'connected' : this.scenario;
    const s = {
      version: this.version,
      auth: Boolean(this.password),
      uptime: Math.max(0, Math.floor(now - this.started)),
      heap: 121840,
      ble,
      bond: this.scenario === 'pairing' ? '' : 'f0:0d:ca:fe:12:34',
      wifiMode: ap ? 'ap' : 'sta',
      ssid: ap ? 'siri-bridge-setup' : this.ssid,
      ip: ap ? '192.168.4.1' : '192.168.178.42',
      savedSsid: ap ? '' : this.ssid,
      setupLeft: 598,
      cfg: this.cfg,
      net: this.net
    };
    if (s.ble === 'connected') {
      s.interval = this.cfg.itv * 1.25;
      s.rssi = -47;
      s.lastKey = 'Play/Pause';
      s.lastKeyAge = Math.floor(now) % 90;
      s.batt = 56;
      s.power = 0xAF;
    }
    return s;
  }

  live() {
    if (this.scenario !== 'connected' && this.scenario !== 'ap') {
      return { mask: 0, seq: 0, last: -1 };
    }
    const t = Date.now() / 1000 - this.started;
    if (t < 0) {
      return { mask: 0, seq: 0, last: -1 };
    }
    const seq = Math.floor(t / 2.5);
    const order = [8, 9, 10, 11, 12, 3, 6, 0, 1, 2, 7, 4, 5];
    const key = order[seq % order.length];
    return {
      mask: t % 2.5 < 0.5 ? 1 << key : 0,
      seq: seq + 1,
      last: key
    };
  }

  async post(reqPath, form) {
    if (reqPath === '/api/config') {
      this.cfg.profiles.forEach((profile, i) => {
        if (`n${i}` in form) {
          profile.name = String(form[`n${i}`]).slice(0, 23);
        }
        if (`p${i}` in form) {
          const items = String(form[`p${i}`]).split(';');
          profile.map.forEach((entry, idx) => {
            if (items[idx]) {
              const [t, m, c] = items[idx].split(',').map((x) => parseInt(x, 10) || 0);
              entry.t = t;
              entry.m = m;
              entry.c = c;
            }
          });
        }
      });
      if ('active' in form) {
        this.cfg.active = parseInt(form.active, 10) || 0;
      }
      for (const key of ['ledType', 'ledPin', 'ledBri', 'ledInv', 'ledDark', 'itv', 'stale', 'wifiBoot', 'mins', 'siri', 'touchSwipe', 'swipeSens', 'touchRing', 'ringSens']) {
        if (key in form) {
          this.cfg[key] = parseInt(form[key], 10) || 0;
        }
      }
    } else if (reqPath === '/api/defaults') {
      this.cfg = defaultConfig();
    } else if (reqPath === '/api/wifi') {
      this.ssid = form.ssid ?? '';
      if ('dhcp' in form) {
        const manual = form.dhcp === '0';
        this.net = {
          dhcp: !manual,
          ip: manual ? (form.ip ?? '') : '',
          mask: manual ? (form.mask ?? '') : '',
          gw: manual ? (form.gw ?? '') : '',
          dns: manual ? (form.dns ?? '') : ''
        };
      }
      this.scenario = this.ssid ? 'connected' : 'ap';
    } else if (reqPath === '/api/unpair') {
      this.scenario = 'pairing';
    } else if (reqPath === '/api/ota') {
      await new Promise((r) => setTimeout(r, 3000));
      this.started = Date.now() / 1000 + 5;
      this.version = 'v0.3.2-dev';
    } else if (reqPath === '/api/factory-reset') {
      this.cfg = defaultConfig();
      this.ssid = '';
      this.net = { dhcp: true, ip: '', mask: '', gw: '', dns: '' };
      this.password = '';
      this.scenario = 'pairing';
    } else if (reqPath === '/api/login') {
      if (this.password && (form.pass ?? '') !== this.password) {
        return [403, 'bad-password'];
      }
    } else if (reqPath === '/api/password') {
      this.password = form.pass ?? '';
    } else if (reqPath !== '/api/setup-off' && reqPath !== '/api/reboot') {
      return [404, 'nicht gefunden'];
    }
    return [200, 'ok'];
  }
}

const DEV_BAR_TEMPLATE = `
<div id="devbar" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;
  padding:6px 12px;background:#111;color:#ddd;font:12px system-ui,sans-serif;border-bottom:1px solid #444">
  <b>ui_dev</b><span>__MODE__</span>__BUTTONS__</div>
<script>
(() => {
  let seen = null;
  setInterval(async () => {
    try { const m = await (await fetch('/dev/mtime')).text(); if (seen && m !== seen) location.reload(); seen = m; } catch (e) {}
  }, 2000);
  document.querySelectorAll('#devbar button').forEach(b => b.onclick = async () => { await fetch('/dev/scenario?name=' + b.dataset.s); location.reload(); });
})();
</script>
`;

const { default: express } = await import('express');
const mock = new MockDongle();
const app = express();
app.set('trust proxy', true);
app.use(express.urlencoded({ extended: false }));

function parseCookies(req) {
  const cookies = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isLocked(req) {
  if (!mock.password) return false;
  return parseCookies(req).sb !== mock.password;
}

function sendNoStore(res, code, body, ctype = 'text/plain; charset=utf-8') {
  res.status(code);
  res.setHeader('Content-Type', ctype);
  res.setHeader('Cache-Control', 'no-store');
  res.send(body);
}

app.get('/', (_req, res) => {
  try {
    const html = bundleHtml();
    const buttons = Object.entries(SCENARIOS)
      .map(([key, label]) => (
        `<button data-s="${key}" style="font:inherit;padding:2px 8px;border-radius:4px;border:1px solid #555;cursor:pointer;` +
        `background:${key === mock.scenario ? '#2b5fb3' : '#222'};color:#eee">${label}</button>`
      ))
      .join('');
    const bar = DEV_BAR_TEMPLATE
      .replace('__MODE__', 'Beispieldaten · Zustand:')
      .replace('__BUTTONS__', buttons);
    sendNoStore(res, 200, html.replace('<body>', `<body>${bar}`, 1), 'text/html; charset=utf-8');
  } catch (err) {
    sendNoStore(res, 500, String(err));
  }
});

app.get('/dev/mtime', (_req, res) => {
  sendNoStore(res, 200, getLatestMtimeNs());
});

app.get('/dev/scenario', (req, res) => {
  const name = String(req.query.name || '');
  if (name in SCENARIOS) {
    mock.scenario = name;
  }
  sendNoStore(res, 200, mock.scenario);
});

app.use('/flasher', express.static(FLASHER_DIR));

app.use('/api', (req, res, next) => {
  if (req.method === 'GET' && isLocked(req)) {
    return sendNoStore(res, 401, 'auth');
  }
  if (req.method === 'POST' && req.path !== '/login' && isLocked(req)) {
    return sendNoStore(res, 401, 'auth');
  }
  next();
});

app.get('/api/state', (_req, res) => {
  sendNoStore(res, 200, JSON.stringify(mock.state()), 'application/json; charset=utf-8');
});

app.get('/api/builtin', (_req, res) => {
  sendNoStore(res, 200, JSON.stringify(builtinProfiles()), 'application/json; charset=utf-8');
});

app.get('/api/live', (_req, res) => {
  sendNoStore(res, 200, JSON.stringify(mock.live()), 'application/json; charset=utf-8');
});

app.get('/api/scan', async (_req, res) => {
  await new Promise((r) => setTimeout(r, 1500));
  const nets = NETWORKS.map(([ssid, rssi, open]) => ({ ssid, rssi, open }));
  sendNoStore(res, 200, JSON.stringify(nets), 'application/json; charset=utf-8');
});

app.post('/api/ota', (req, res) => {
  req.on('data', () => {});
  req.on('end', async () => {
    const [code, text] = await mock.post('/api/ota', {});
    sendNoStore(res, code, text);
  });
});

app.post('/api/:action', async (req, res) => {
  const reqPath = `/api/${req.params.action}`;
  const form = req.body && typeof req.body === 'object' ? req.body : {};
  const [code, text] = await mock.post(reqPath, form);
  if (code === 200 && (reqPath === '/api/login' || reqPath === '/api/password' || reqPath === '/api/factory-reset')) {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    const attrs = isHttps ? 'Path=/; SameSite=None; Secure' : 'Path=/';
    if (mock.password) {
      res.setHeader('Set-Cookie', `sb=${encodeURIComponent(mock.password)}; ${attrs}`);
    } else {
      res.setHeader('Set-Cookie', `sb=; ${attrs}; Max-Age=0`);
    }
  }
  sendNoStore(res, code, text);
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Siri Bridge UI server listening on http://0.0.0.0:${PORT}`);
});
