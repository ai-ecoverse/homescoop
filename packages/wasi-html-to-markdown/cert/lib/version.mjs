import { readFileSync } from 'node:fs';

const RECIPE = new URL('../../recipe.yaml', import.meta.url);

function block (text, section) {
  const lines = text.split('\n');
  const start = lines.indexOf(`${section}:`);
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && /^\S/.test(l));
  return lines.slice(start + 1, end < 0 ? lines.length : end);
}

function field (text, section, key, shape) {
  const line = block(text, section).find((l) => l.startsWith(`  ${key}: `));
  const value = line && /^ {2}\S+: "([^"]*)"$/.exec(line)?.[1];
  if (!value || !shape.test(value)) throw new Error(`wasi-html-to-markdown: recipe.yaml's ${section}.${key} is ${value ? `"${value}"` : 'missing'}, not ${shape}`);
  return value;
}

export function recipePins (text = readFileSync(RECIPE, 'utf8')) {
  const version = /^version: "(\d+\.\d+\.\d+)"$/m.exec(text)?.[1];
  if (!version) throw new Error('wasi-html-to-markdown: recipe.yaml names no X.Y.Z version');
  return {
    version,
    commit: field(text, 'source', 'commit', /^[0-9a-f]{40}$/),
    date: field(text, 'build', 'date', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  };
}

export function versionStdout ({ version, commit, date } = recipePins()) {
  return `html2markdown\n\nGitVersion:  ${version}\nGitCommit:   ${commit}\nBuildDate:   ${date}\n`;
}
