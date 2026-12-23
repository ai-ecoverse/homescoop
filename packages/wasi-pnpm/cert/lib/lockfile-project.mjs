import { packageSet } from './registry.mjs';

const set = packageSet();
const now = new Date().toISOString();
const script = (line) => `#!/bin/sh\necho ${line}\n`;
set.add('dep', '1.2.0', { engines: { node: '>=18' } }, { 'index.js': 'module.exports = "dep";\n' });
set.add('plain', '1.0.0', { dependencies: { dep: '^1.0.0' } }, { 'index.js': 'module.exports = "plain";\n' });
set.add('@scope/cli', '2.1.0', { bin: { 'scope-cli': 'cli.sh' }, engines: { node: '^20.19.0 || >=22.12.0' } }, { 'cli.sh': script('scope-cli 2.1.0') });
set.add('only-linux', '1.0.0', { os: ['linux'], cpu: ['x64'], libc: ['glibc'] });
set.add('anywhere', '1.0.0', {}, { 'index.js': 'module.exports = "anywhere";\n' });
set.add('native', '1.0.0', { optionalDependencies: { anywhere: '1.0.0', 'only-linux': '1.0.0' } });
set.add('plugin', '3.0.0', { peerDependencies: { dep: '^1.0.0', types: '*' }, peerDependenciesMeta: { types: { optional: true } } });
set.add('needs-peer', '1.0.0', { peerDependencies: { host: '^5.0.0' } });
set.add('host', '5.1.0');
set.add('old', '0.1.0', { deprecated: "use 'plain' instead: it's newer" });
set.add('revised', '0.1.0-1');
set.add('fresh', '1.0.0');
set.add('fresh', '1.1.0', {}, {}, { published: now });
set.add('@ai-ecoverse/fresh', '1.0.0-1');
set.add('@ai-ecoverse/fresh', '1.0.0-2', {}, {}, { published: now });
set.add('unwanted', '1.0.0');
set.add('with-unwanted', '1.0.0', { dependencies: { unwanted: '1.0.0' } });
set.add('own', '8.0.0');
set.add('brings-own-peer', '1.0.0', { dependencies: { own: '^8.0.0' }, peerDependencies: { own: '^8.0.0' }, peerDependenciesMeta: { own: { optional: true } } });

export const { packages, integrity } = set;

const COMMON = {
  plain: '^1.0.0',
  dep: '1.2.0',
  '@scope/cli': '2.1.0',
  native: '1.0.0',
  plugin: '3.0.0',
  'needs-peer': '1.0.0',
  old: '0.1.0',
  revised: '0.1.0-1',
  fresh: '^1.0.0',
  '@ai-ecoverse/fresh': 'latest',
  aliased: 'npm:dep@1.2.0',
  'with-unwanted': '1.0.0',
  local: 'file:./local',
};

const project = (dependencies) => ({
  'package.json': `${JSON.stringify({ name: 'locked', version: '1.0.0', private: true, dependencies, devDependencies: { anywhere: '1.0.0' } }, null, 2)}\n`,
  'pnpm-workspace.yaml': "autoInstallPeers: true\nminimumReleaseAgeExclude:\n  - '@ai-ecoverse/*'\noverrides:\n  unwanted: '-'\n",
  'local/package.json': '{"name":"local","version":"1.0.0","dependencies":{"dep":"^1.0.0"}}\n',
  'local/index.js': 'module.exports = "local";\n',
});

export const PROJECT = project(COMMON);
export const PROJECT_WITH_OWN_PEER = project({ ...COMMON, 'brings-own-peer': '1.0.0' });

export const LOCKFILE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

overrides:
  unwanted: '-'

importers:

  .:
    dependencies:
      '@ai-ecoverse/fresh':
        specifier: latest
        version: 1.0.0-2
      '@scope/cli':
        specifier: 2.1.0
        version: 2.1.0
      aliased:
        specifier: npm:dep@1.2.0
        version: dep@1.2.0
      dep:
        specifier: 1.2.0
        version: 1.2.0
      fresh:
        specifier: ^1.0.0
        version: 1.0.0
      local:
        specifier: file:./local
        version: file:local
      native:
        specifier: 1.0.0
        version: 1.0.0
      needs-peer:
        specifier: 1.0.0
        version: 1.0.0(host@5.1.0)
      old:
        specifier: 0.1.0
        version: 0.1.0
      plain:
        specifier: ^1.0.0
        version: 1.0.0
      plugin:
        specifier: 3.0.0
        version: 3.0.0(dep@1.2.0)
      revised:
        specifier: 0.1.0-1
        version: 0.1.0-1
      with-unwanted:
        specifier: 1.0.0
        version: 1.0.0
    devDependencies:
      anywhere:
        specifier: 1.0.0
        version: 1.0.0

packages:

  '@ai-ecoverse/fresh@1.0.0-2':
    resolution: {integrity: ${integrity('@ai-ecoverse/fresh', '1.0.0-2')}}

  '@scope/cli@2.1.0':
    resolution: {integrity: ${integrity('@scope/cli', '2.1.0')}}
    engines: {node: ^20.19.0 || >=22.12.0}
    hasBin: true

  anywhere@1.0.0:
    resolution: {integrity: ${integrity('anywhere', '1.0.0')}}

  dep@1.2.0:
    resolution: {integrity: ${integrity('dep', '1.2.0')}}
    engines: {node: '>=18'}

  fresh@1.0.0:
    resolution: {integrity: ${integrity('fresh', '1.0.0')}}

  host@5.1.0:
    resolution: {integrity: ${integrity('host', '5.1.0')}}

  local@file:local:
    resolution: {directory: local, type: directory}

  native@1.0.0:
    resolution: {integrity: ${integrity('native', '1.0.0')}}

  needs-peer@1.0.0:
    resolution: {integrity: ${integrity('needs-peer', '1.0.0')}}
    peerDependencies:
      host: ^5.0.0

  old@0.1.0:
    resolution: {integrity: ${integrity('old', '0.1.0')}}
    deprecated: 'use ''plain'' instead: it''s newer'

  only-linux@1.0.0:
    resolution: {integrity: ${integrity('only-linux', '1.0.0')}}
    cpu: [x64]
    os: [linux]
    libc: [glibc]

  plain@1.0.0:
    resolution: {integrity: ${integrity('plain', '1.0.0')}}

  plugin@3.0.0:
    resolution: {integrity: ${integrity('plugin', '3.0.0')}}
    peerDependencies:
      dep: ^1.0.0
      types: '*'
    peerDependenciesMeta:
      types:
        optional: true

  revised@0.1.0-1:
    resolution: {integrity: ${integrity('revised', '0.1.0-1')}}

  with-unwanted@1.0.0:
    resolution: {integrity: ${integrity('with-unwanted', '1.0.0')}}

snapshots:

  '@ai-ecoverse/fresh@1.0.0-2': {}

  '@scope/cli@2.1.0': {}

  anywhere@1.0.0: {}

  dep@1.2.0: {}

  fresh@1.0.0: {}

  host@5.1.0: {}

  local@file:local:
    dependencies:
      dep: 1.2.0

  native@1.0.0:
    optionalDependencies:
      anywhere: 1.0.0
      only-linux: 1.0.0

  needs-peer@1.0.0(host@5.1.0):
    dependencies:
      host: 5.1.0

  old@0.1.0: {}

  only-linux@1.0.0:
    optional: true

  plain@1.0.0:
    dependencies:
      dep: 1.2.0

  plugin@3.0.0(dep@1.2.0):
    dependencies:
      dep: 1.2.0

  revised@0.1.0-1: {}

  with-unwanted@1.0.0: {}
`;

export const OWN_PEER_BLOCK = `  brings-own-peer@1.0.0:
    resolution: {integrity: ${integrity('brings-own-peer', '1.0.0')}}
    peerDependencies:
      own: ^8.0.0
    peerDependenciesMeta:
      own:
        optional: true
`;
