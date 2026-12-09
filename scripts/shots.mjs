// Screenshots of the app's screens with made-up data, for checking a change by eye.
//   node dev.mjs            (in another terminal)
//   node scripts/shots.mjs [out-folder] [name ...]
// Uses headless Edge. It will not go as narrow as a phone, so the app sits in a 390 x 844 frame at the
// left of a wider window: crop the picture to its left 780 pixels (it is taken at 2x). Each shot loads ?demo=<mode> first, which replaces the saved state.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const out = path.resolve(process.argv[2] || 'shots');
const only = process.argv.slice(3);
// SIZE=360x640 node scripts/shots.mjs ... takes them at another phone size (the default is 390 x 844).
const [fw, fh] = (process.env.SIZE || '390x844').split('x').map(Number);
// SCALE=3 takes them at three device pixels to one (the default is 2): 360x720 at 3 is a 1080 x 2160 store screenshot.
const scale = Number(process.env.SCALE) || 2;
// WAIT=4500 takes the picture that many milliseconds in (the default is 6000), to catch a moving part mid-way.
// LONG=1 fills them with long names and a fourth player, to see what a crowded screen does.
// STILL=1 takes them as a phone with motion turned down shows them.
const still = process.env.STILL ? ['--force-prefers-reduced-motion'] : [];
const SHOTS = {
  'home-playing': ['playing', '#/'], 'home-idle': ['all', '#/'], 'home-empty': ['new', '#/'], 'home-one': ['one', '#/'],
  rounds: ['all', '#/rounds'], handicap: ['all', '#/handicap'], 'handicap-one': ['one', '#/handicap'], 'handicap-none': ['new', '#/handicap'],
  courses: ['all', '#/courses'], course: ['all', '#/course/riverside'], 'course-bare': ['all', '#/course/highfield'],
  settings: ['all', '#/settings'], about: ['all', '#/about'], whatsnew: ['all', '#/whatsnew'],
  play: ['all', '#/play'], new: ['all', '#/new/riverside'], 'new-nine': ['all', '#/new/oldquarry'],
  round: ['playing', '#/round'], end: ['playing', '#/end'], card: ['playing', '#/card'],
  'card-done': ['all', '#/card/demo23'], summary: ['all', '#/summary/demo23'], add: ['all', '#/add'], 'rounds-empty': ['new', '#/rounds'],
  scan: ['all', '#/scan'], 'scan-check': ['all', '#/scan', 'scan'], 'add-for': ['all', '#/add/for/echunga'], welcome: ['none', '#/welcome'],
  'round-stb': ['stb', '#/round'], 'card-stb': ['stb', '#/card'], edit: ['all', '#/edit/riverside'], 'home-stb': ['stb', '#/'],
  share: ['all', '#/share/demo23'], 'share-card': ['all', '#/share/demo23/card'], 'share-group': ['all', '#/share/demo23/group'],
};
fs.mkdirSync(out, { recursive: true });
const profile = path.join(os.tmpdir(), 'pencil-shots-profile');
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
for (const [name, [mode, hash, then]] of Object.entries(SHOTS)) {
  if (only.length && !only.includes(name)) continue;
  const file = path.join(out, name + '.png');
  fs.rmSync(file, { force: true });
  try {
    execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', ...still, '--force-device-scale-factor=' + scale, `--window-size=${fw + 130},${fh}`,
      '--user-data-dir=' + profile, '--virtual-time-budget=' + (Number(process.env.WAIT) || 6000), '--screenshot=' + file, `http://localhost:5198/frame?fw=${fw}&fh=${fh}&demo=${mode}${process.env.LONG ? '&long' : ''}${then ? '&then=' + then : ''}${hash}`], { stdio: 'ignore', timeout: 30000 });
  } catch (e) { console.log(name, 'FAILED', String(e.message).slice(0, 80)); continue; }
  // Edge hands the work to a child and returns at once, so wait for the file to land.
  for (let i = 0; i < 80 && !fs.existsSync(file); i++) sleep(250);
  console.log(name, fs.existsSync(file) ? '' : 'MISSING');
}
