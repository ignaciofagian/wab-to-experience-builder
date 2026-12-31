#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { defaultTokenHosts, HttpArcGisClient } from './arcgis/client.ts';
import { DEFAULT_PORTAL_URL, describeInput, resolveInput } from './input.ts';
import { migrate } from './migrate.ts';
import { reportToMarkdown } from './report.ts';

const HELP = `Usage: wab2exb <app> [options]

Converts an ArcGIS Web AppBuilder app to an ArcGIS Experience Builder configuration.

<app> is the link or item id of a hosted app, the address of a Developer Edition
app, or a local app folder or config.json.

Options:
  -o, --out <dir>    output folder (default: ./out/<app title>)
  --portal <url>     portal of a bare item id (default: ${DEFAULT_PORTAL_URL})
  --token <token>    ArcGIS token for secured content, or set ARCGIS_TOKEN
  -h, --help         show this help
`;

function slugify(value: string): string {
  const plain = value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return (
    plain
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'app'
  );
}

async function run(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      portal: { type: 'string', default: DEFAULT_PORTAL_URL },
      token: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [input] = positionals;
  if (values.help || !input) {
    process.stdout.write(HELP);
    if (!values.help) process.exitCode = 1;
    return;
  }

  const token = values.token ?? process.env.ARCGIS_TOKEN;
  const target = describeInput(input, values.portal);
  const tokenPortal = target.kind === 'item' ? target.portalUrl : values.portal;
  const client = new HttpArcGisClient(token ? { token, tokenHosts: defaultTokenHosts(tokenPortal) } : {});
  const resolved = await resolveInput(input, { client, portalUrl: values.portal });
  const { title, config, report } = await migrate(resolved, client);

  const outDir = resolve(values.out ?? join('out', slugify(title)));
  await mkdir(outDir, { recursive: true });
  const summary = {
    title,
    source: resolved.source,
    generatedAt: new Date().toISOString(),
    widgets: Object.keys(config.widgets).length,
  };
  await writeFile(join(outDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  await writeFile(join(outDir, 'migration-report.md'), reportToMarkdown(report, summary));
  process.stdout.write(
    `Migrated "${title}"\n` +
      `  Not migrated: ${report.count('unsupported')} · With differences: ${report.count('warning')} · Notes: ${report.count('info')}\n` +
      `  ${join(outDir, 'config.json')}\n  ${join(outDir, 'migration-report.md')}\n`,
  );
}

run().catch((error: unknown) => {
  process.stderr.write(`Migration failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
