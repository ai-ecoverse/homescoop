export default async function (ctx) {
  const { read, assert, npmName } = ctx;
  const dir = `/node_modules/${npmName}`;
  const pkg = JSON.parse(await read(`${dir}/package.json`));
  assert.ok(pkg.files.includes('THIRD-PARTY-NOTICES.md'), JSON.stringify(pkg.files));
  const licence = await read(`${dir}/LICENSE`);
  assert.match(licence, /Apache License\s+Version 2\.0, January 2004/);
  const notices = await read(`${dir}/THIRD-PARTY-NOTICES.md`);
  assert.ok(notices, 'THIRD-PARTY-NOTICES.md ships');
  const sections = notices.split(/^## /m).slice(1).map((s) => ({ heading: s.slice(0, s.indexOf('\n')), body: s }));
  assert.deepEqual(sections.map((s) => s.heading), [
    'Go go1.27.5 (runtime and standard library)',
    'go.yaml.in/yaml/v4 v4.0.0',
    "go.yaml.in/yaml/v4 v4.0.0: MIT licence of the libyaml-derived files its NOTICE names (go-yaml v3's LICENSE)",
  ]);
  const [go, yaml, mit] = sections.map((s) => s.body.replace(/\s+/g, ' '));
  assert.match(go, /Redistribution and use in source and binary forms/);
  assert.match(go, /Neither the name of Google LLC/);
  assert.match(yaml, /TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
  assert.match(yaml, /ported to Go from C files of libyaml, and thus are still covered by their original MIT license/);
  assert.match(mit, /Copyright \(c\) 2006-2010 Kirill Simonov/);
  assert.match(mit, /Permission is hereby granted, free of charge/);
  assert.match(mit, /The above copyright notice and this permission notice shall be included/);
  assert.doesNotMatch(notices, /gopkg\.in\/yaml\.v3/);
  console.log('notices: LICENSE is okf\'s Apache-2.0; THIRD-PARTY-NOTICES.md has Go 1.27.5 and go.yaml.in/yaml/v4 v4.0.0 (Apache-2.0, NOTICE, and the MIT text of its libyaml-derived files)');
}
