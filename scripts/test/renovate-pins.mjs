import { pins } from '../renovate-audit.mjs';

const MATCH = { matchDatasources: 'datasource', matchDepNames: 'depName', matchPackageNames: 'packageName' };
const SET = {
  overrideDatasource: 'datasource',
  overrideDepName: 'depName',
  overridePackageName: 'packageName',
  extractVersion: 'extractVersion',
  versioning: 'versioning',
};

export function recipePins(config) {
  return pins(config).map((pin) => {
    const dep = { ...pin, dir: pin.packageFile.split('/')[1] };
    for (const rule of config.packageRules) {
      if (!Object.keys(SET).some((key) => key in rule)) continue;
      const unknown = Object.keys(rule).filter((key) => key.startsWith('match') && !(key in MATCH));
      if (unknown.length) throw new Error(`renovate-pins: ${unknown} is not modelled; teach this helper`);
      if (!Object.entries(MATCH).every(([key, field]) => !rule[key] || rule[key].includes(dep[field]))) continue;
      for (const [key, field] of Object.entries(SET)) if (key in rule) dep[field] = rule[key];
    }
    return dep;
  });
}
