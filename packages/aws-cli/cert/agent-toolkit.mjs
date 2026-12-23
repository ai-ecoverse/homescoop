import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { awsResponder } from './lib/fake-aws.mjs';
import { clearLog, ok, requests, setState } from './lib/aws.mjs';
import { onTerminal } from './lib/terminal.mjs';

function zip(name, text) {
  const data = Buffer.from(text);
  const file = Buffer.from(name);
  const common = Buffer.alloc(26);
  common.writeUInt16LE(20, 0);
  common.writeUInt16LE(0x21, 8);
  common.writeUInt32LE(crc32(data), 10);
  common.writeUInt32LE(data.length, 14);
  common.writeUInt32LE(data.length, 18);
  common.writeUInt16LE(file.length, 22);
  const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, file, data]);
  const central = Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, Buffer.alloc(14), file]);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
}

const skill = (version) => {
  const bytes = zip('SKILL.md', `cert skill ${version}\n`);
  return { version, zip: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') };
};
const command = (agent) => `aws agent-toolkit update-skill --hook --agent ${agent} --no-cli-auto-prompt || true`;
const MINE = { matcher: 'startup', hooks: [{ type: 'command', command: 'echo mine' }] };
const SETTINGS = { model: 'cert', hooks: { SessionStart: [MINE] } };

export default async function (ctx) {
  const { assert, read, write } = ctx;
  await ctx.serve(awsResponder);
  await setState(ctx, { skills: { 'cert-skill': skill('v1') } });
  await ok(ctx, 'rm -rf ~/.aws ~/.claude ~/.claude.json ~/.cursor ~/.codex ~/.agents; mkdir -p ~/.claude ~/.cursor ~/.codex');
  await write('/root/.claude/settings.json', JSON.stringify(SETTINGS));
  const json = async (path) => {
    const text = await read(`/root/${path}`);
    return text === null ? null : JSON.parse(text);
  };
  const autoUpdate = async () => (await json('.aws/cli/agent-toolkit/state.json'))?.agent_toolkit_auto_update;
  const configure = async (...flags) => (await ok(ctx, `aws configure agent-toolkit ${flags.join(' ')} </dev/null`)).stdout;
  const installed = {
    claude: { ...SETTINGS, hooks: { SessionStart: [MINE, { matcher: 'startup', hooks: [{ type: 'command', command: command('claude-code'), timeout: 60 }] }] } },
    codex: { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: command('codex'), timeout: 60 }] }] } },
    cursor: { version: 1, hooks: { sessionStart: [{ command: command('cursor'), timeout: 60 }] } },
  };
  const hooks = async () => ({ claude: await json('.claude/settings.json'), codex: await json('.codex/hooks.json'), cursor: await json('.cursor/hooks.json') });
  const skillText = () => ok(ctx, 'cat ~/.claude/skills/cert-skill/SKILL.md ~/.cursor/skills/cert-skill/SKILL.md ~/.agents/skills/cert-skill/SKILL.md').then((r) => r.stdout);

  const first = await configure('--yes');
  assert.match(first, /Automatic skill updates enabled\./, `the first run turns automatic updates on:\n${first}`);
  assert.equal((first.match(/: hook installed$/gm) ?? []).length, 3, first);
  assert.deepEqual(await hooks(), installed, 'the three agents get the hook, and the user\'s own hook and settings stay');
  assert.equal(await autoUpdate(), true);
  assert.equal(await skillText(), 'cert skill v1\n'.repeat(3));
  assert.match((await json('.claude.json')).mcpServers['aws-mcp'].args[1], /^https:\/\/aws-mcp\.us-east-1\.api\.aws\/mcp$/);

  const again = await configure('--yes');
  assert.equal((again.match(/: already installed$/gm) ?? []).length, 3, again);
  assert.deepEqual(await hooks(), installed, 'a second run adds no second hook');

  await setState(ctx, { skills: { 'cert-skill': skill('v2') } });
  const hook = (await json('.claude/settings.json')).hooks.SessionStart[1].hooks[0].command;
  const updated = await ok(ctx, `${hook} </dev/null`);
  assert.equal(updated.stderr, '');
  const report = JSON.parse(updated.stdout);
  assert.equal(report.systemMessage, 'AWS agent skills updated: cert-skill.');
  assert.deepEqual(report.hookSpecificOutput, { hookEventName: 'SessionStart', additionalContext: report.systemMessage, reloadSkills: true });
  assert.equal((await ok(ctx, 'cat ~/.claude/skills/cert-skill/SKILL.md')).stdout, 'cert skill v2\n');
  await clearLog(ctx);
  assert.equal((await ok(ctx, `${hook} </dev/null`)).stdout, '', 'the hook checks once a day');
  assert.deepEqual(await requests(ctx), []);

  const off = await configure('--yes', '--no-auto-update');
  assert.match(off, /Automatic skill updates turned off\./, off);
  assert.equal((off.match(/: hook removed$/gm) ?? []).length, 3, off);
  assert.deepEqual(await hooks(), { claude: SETTINGS, codex: {}, cursor: { version: 1 } }, 'the hooks are gone, the user\'s own is not');
  assert.equal(await autoUpdate(), false);
  await clearLog(ctx);
  assert.equal((await ok(ctx, `${command('cursor')} </dev/null`)).stdout, '', 'a hook left behind does nothing');
  assert.deepEqual(await requests(ctx), []);

  const wizard = (answer) => onTerminal(ctx, ['aws', 'configure', 'agent-toolkit'], [
    ['enter to confirm[^]*Cursor', '\r'],
    ['Install 1 default AWS skills\\? \\[Y/n\\]: ', '\r'],
    ['Configure AWS MCP server connection\\? \\[Y/n\\]: ', '\r'],
    [`${answer === 'n' ? 'Keep them on' : 'Keep AWS skills up to date automatically'}\\?[^]*\\[Y/n\\]: `, `${answer}\r`],
  ]);
  assert.equal((await wizard('y')).status, 0);
  assert.deepEqual(await hooks(), { ...installed, cursor: { version: 1, hooks: installed.cursor.hooks } }, 'yes at the terminal installs the hooks');
  assert.equal(await autoUpdate(), true);
  assert.equal((await wizard('n')).status, 0);
  assert.deepEqual(await hooks(), { claude: SETTINGS, codex: {}, cursor: { version: 1 } }, 'no at the terminal removes them');
  assert.equal(await autoUpdate(), false);

  await ok(ctx, 'rm -rf ~/.aws ~/.claude ~/.claude.json ~/.cursor ~/.codex ~/.agents');
  console.log('aws configure agent-toolkit: installs a skill and the update hook for Claude Code, Codex and Cursor once, beside the user\'s own hook; the hook updates the skill and checks once a day; --no-auto-update and a no at the terminal remove it');
}
