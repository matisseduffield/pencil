// Pictures of the round's notification on an Android emulator, for looking at how the live score is drawn.
// Run by .github/workflows/live-shots.yml once a debug build is installed and the emulator is up:
//   node scripts/live-shots.mjs app-debug.apk
// It opens the app, puts a made-up round into the page through the WebView's debugging door (open in debug
// builds only), and photographs the notification shade at a few points in the round. Each picture is
// printed to the log as "SHOT <name>.png <base64>" and kept in shots/.
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const PKG = 'com.matisseduffield.pencil';
const sh = (c) => execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64e6 }).trim();
const adb = (c) => sh('adb ' + c);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];
const ME = [5, 4, 3, 6, 4, 5, 2, 4, 7, 5, 3, 5, 4, 6, 3, 5, 4, 5];
const JO = [5, 5, 4, 6, 4, 4, 4, 5, 6, 5, 4, 6, 5, 4, 4, 5, 5, 6];
const ALEX = [4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 2, 5, 4, 4, 3, 5, 4, 4];

// A round with the first `thru` holes scored and hole `on` (counted from 1) open on the scoring screen.
function state(thru, on, par = PAR) {
  const cut = (s) => par.map((_, i) => (i < thru ? s[i] : null));
  const today = new Date().toISOString().slice(0, 10);
  return {
    v: 1, me: { name: 'Matisse', hcp: null }, settings: {}, courses: {}, friends: ['Jo', 'Alex'], hcps: {}, current: 'now', seen: '9.9.9',
    rounds: [{
      id: 'now', date: today, courseId: 'demo', play: 'all', hole: on - 1, done: false,
      course: { name: 'Stirling Golf Club', par, si: null, tee: { name: '', dot: '#EAEAEA', m: null, rating: null, slope: null } },
      players: [{ name: 'Matisse', me: true, s: cut(ME) }, { name: 'Jo', s: cut(JO) }, { name: 'Alex', s: cut(ALEX) }],
    }],
  };
}

// name, holes scored, hole on screen. Scores go in on a hole's screen, so after a hole the screen still shows it.
const SHOTS = [
  ['1-start', 0, 1],
  ['2-after-7', 7, 7],
  ['3-after-12', 12, 12],
  ['4-after-17', 17, 17],
  ['5-all-18', 18, 18],
  ['6-nine-after-4', 4, 4, PAR.slice(0, 9)],
];

let ws, seq = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((ok, no) => pending.set(id, { ok, no }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

async function connect() {
  const pid = adb(`shell pidof ${PKG}`).split(/\s+/)[0];
  adb(`forward tcp:9222 localabstract:webview_devtools_remote_${pid}`);
  for (let i = 0; i < 20; i++) {
    try {
      const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
      const page = pages.find((p) => p.type === 'page' && /^https:\/\/appassets\./.test(p.url));
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no debugging socket')); });
        ws.onmessage = (m) => {
          const d = JSON.parse(m.data), p = pending.get(d.id);
          if (!p) return;
          pending.delete(d.id);
          d.error ? p.no(new Error(JSON.stringify(d.error))) : p.ok(d.result);
        };
        return;
      }
    } catch (e) { /* the page is not up yet */ }
    await wait(1500);
  }
  throw new Error('The app page never came up');
}

function shot(name) {
  adb(`exec-out screencap -p > shots/${name}.png`);
  console.log(`SHOT ${name}.png ${readFileSync(`shots/${name}.png`).toString('base64')}`);
}

const apk = process.argv[2];
mkdirSync('shots', { recursive: true });
adb(`install -r ${apk}`);
adb(`shell pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
adb('shell cmd uimode night yes');
console.log('release', adb('shell getprop ro.build.version.release'), 'sdk', adb('shell getprop ro.build.version.sdk'), adb('shell getprop ro.build.id'));
adb(`shell am start -W -n ${PKG}/.MainActivity`);
await wait(8000);
await connect();

for (const [name, thru, on, par] of SHOTS) {
  const text = JSON.stringify(JSON.stringify(state(thru, on, par)));
  await evaluate(`localStorage.setItem('account.intro', '1'); localStorage.setItem('pencil.v1', ${text}); location.replace('/'); 1`);
  await wait(5000);
  adb('shell cmd statusbar expand-notifications');
  await wait(2500);
  shot(name);
  if (name === '3-after-12') {
    // The same round on the lock screen, and with the phone in its light look.
    adb('shell cmd statusbar collapse');
    adb('shell input keyevent KEYCODE_SLEEP'); await wait(1500);
    adb('shell input keyevent KEYCODE_WAKEUP'); await wait(3000);
    shot(name + '-lock');
    adb('shell wm dismiss-keyguard'); await wait(1500);
    adb('shell input keyevent 82'); await wait(1500);
    adb('shell cmd uimode night no'); await wait(2500);
    adb('shell cmd statusbar expand-notifications'); await wait(2500);
    shot(name + '-light');
    adb('shell cmd uimode night yes'); await wait(2000);
  }
  adb('shell cmd statusbar collapse');
  await wait(800);
}
console.log(adb(`shell dumpsys notification --noredact | grep -A40 "pkg=${PKG}" | head -80`));
ws.close();
