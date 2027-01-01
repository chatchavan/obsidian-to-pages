import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { waitForDocument, SAVE } from '../src/pages.ts';

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => { t += ms; } };
}
const fail = (msg: string) => async () => { throw new Error(`osascript failed: 0:10: execution error: ${msg}`); };
const run = async (ask: () => Promise<string>, c = clock()) => {
  const e = await waitForDocument(ask, 60, true, c).then(() => null, (x: Error) => x);
  return { text: e?.message ?? '', seconds: c.now() / 1000 };
};

test('waits while Pages starts, then returns the name', async () => {
  let n = 0;
  const ask = async () => { if (++n < 5) throw new Error('execution error: Pages got an error: Application isn’t running. (-600)'); return n < 12 ? '' : 'doc'; };
  assert.equal(await waitForDocument(ask, 60, true, clock()), 'doc');
  n = 0;
  const slow = async () => { if (++n < 15) throw new Error('(-1708)'); return 'doc'; }; // 7 s without document commands
  assert.equal(await waitForDocument(slow, 60, true, clock()), 'doc');
});

test('lasting errors stop early and say what to do', async () => {
  for (const code of ['-1708', '-1728']) {
    const r = await run(fail(`Pages got an error: some "exists" message. (${code})`));
    assert.match(r.text, new RegExp(`error ${code}\\)\\. Quit Pages, open it again`));
    assert.match(r.text, /may already be open in Pages, unsaved/);
    assert.ok(r.seconds >= 10 && r.seconds <= 12, String(r.seconds));
  }
  const p = await run(fail('Not authorized to send Apple events to Pages. (-1743)'));
  assert.match(p.text, /Automation/);
  assert.ok(p.seconds < 2);
});

test('a hanging Pages stops at the time limit, not after 60 long attempts', async () => {
  const c = clock();
  const r = await run(async () => { await c.sleep(10000); throw new Error('osascript did not answer within 10 s'); }, c);
  assert.match(r.text, /Pages doesn't answer/);
  assert.ok(r.seconds <= 71, String(r.seconds));
  const unknown = await run(fail('Something else. (-10000)'));
  assert.match(unknown.text, /Something else/);
  assert.match((await run(async () => '')).text, /did not open the document within 60 s/);
});

test('the save script compiles', { skip: process.platform !== 'darwin' }, () => {
  execFileSync('osacompile', ['-o', '/dev/null', '-e', SAVE], { stdio: 'pipe' });
});
