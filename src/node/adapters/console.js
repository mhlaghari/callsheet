'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { makeError, checkAdapter } = require('../adapter-contract');
const { pythonCommand } = require('../../main/issues');

const HELPER = path.join(__dirname, '..', 'windows_console.py');

// Replies to a Claude session in an ordinary Windows terminal. The helper
// types into the console of that one process. Ids are "<pid>@<startedAt>".
function create({
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
  execFileFn = childProcess.execFile,
} = {}) {
  const adapter = new EventEmitter();
  adapter.name = 'console';
  adapter.carrierOnly = true;
  adapter.caps = { list: false, read: false, send: true, approve: false, start: false };
  adapter.start = async () => {};
  adapter.stop = async () => {};
  adapter.list = async () => [];

  function run(id, request) {
    if (platform !== 'win32') throw makeError('unsupported', 'Windows only', 409);
    const [, pid, startedAt] = /^(\d+)@(\d+)$/.exec(id) || [];
    if (!pid) throw makeError('bad_id', 'invalid console id', 400);
    return new Promise((resolve, reject) => {
      const child = execFileFn(pythonCommand(env, platform), [HELPER], { timeout: 10000, windowsHide: true, env }, (err, stdout, stderr) => {
        if (!err) return resolve(String(stdout));
        const reason = String(stderr || '').trim().split(/\r?\n/).pop() || err.code || err.message;
        reject(reason === 'agent_left' ? makeError('agent_left', 'The agent is no longer running there', 409)
          : makeError('carrier_failed', `console: ${reason}`, 502));
      });
      child.stdin.on('error', () => {}); // a helper that did not start reports above
      child.stdin.end(JSON.stringify({ pid: Number(pid), startedAt: Number(startedAt), ...request }));
    });
  }

  adapter.screen = async (id) => run(id, { mode: 'screen' });
  adapter.press = async (id, key) => { await run(id, { mode: 'press', key }); };
  adapter.send = async (id, text) => {
    // The list can be seconds old. Text typed into an open question would answer it.
    let record;
    try {
      record = JSON.parse(await fs.readFile(path.join(home, '.claude', 'sessions', `${parseInt(id, 10)}.json`), 'utf8'));
    } catch { throw makeError('agent_left', 'The agent is no longer running there', 409); }
    if (['waiting', 'blocked'].includes(record.status)) throw makeError('dialog_open', 'The agent has an open question', 409);
    // An escape code in the text could end the paste early.
    const clean = String(text ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '').trim();
    await run(id, { mode: 'send', text: clean });
    return { ok: true };
  };

  for (const name of ['read', 'approve', 'startSession']) {
    adapter[name] = async () => { throw makeError('unsupported', `console does not support ${name}`, 409); };
  }
  return checkAdapter(adapter);
}

module.exports = { create };
