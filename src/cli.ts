#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { defaultTokenHosts, HttpArcGisClient } from './arcgis/client.ts';
import { DEFAULT_PORTAL_URL, describeInput } from './input.ts';
import { resolveInput } from './local-input.ts';
import { formatEntry, MigrationLog } from './log.ts';
import { migrate, type MigrationResult } from './migrate.ts';
import { reportToMarkdown, slugify } from './report.ts';

const HELP = `Usage: wab2exb <app> [options]

Converts an ArcGIS Web AppBuilder app to an ArcGIS Experience Builder configuration.

<app> is the link or item id of a hosted app, the address of a Developer Edition
app, or a local app folder or config.json.

Options:
  -o, --out <dir>    output folder (default: ./out/<app title>)
  --portal <url>     portal of a bare item id (default: ${DEFAULT_PORTAL_URL})
  --token <token>    ArcGIS token for secured content, or set ARCGIS_TOKEN
  -v, --verbose      show the log while the app is converted
  -h, --help         show this help
`;

async function run(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      portal: { type: 'string', default: DEFAULT_PORTAL_URL },
      token: { type: 'string' },
      verbose: { type: 'boolean', short: 'v', default: false },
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
  const log = new MigrationLog((entry) => {
    if (values.verbose) process.stderr.write(`${formatEntry(entry)}\n`);
  });
  const client = new HttpArcGisClient({
    onRequest: log.request,
    ...(token ? { token, tokenHosts: defaultTokenHosts(tokenPortal) } : {}),
  });
  const writeLog = async (folder: string): Promise<string> => {
    const file = join(folder, 'migration-log.txt');
    await mkdir(folder, { recursive: true });
    await writeFile(file, log.toText());
    return file;
  };

  let result: MigrationResult;
  let source: string;
  try {
    const resolved = await resolveInput(input, { client, portalUrl: values.portal });
    source = resolved.source;
    result = await migrate(resolved, client, log);
  } catch (error) {
    log.add('error', (error as Error).message);
    const file = await writeLog(resolve(values.out ?? 'out'));
    process.stderr.write(`Log: ${file}\n`);
    throw error;
  }
  const { title, config, report } = result;
  const widgets = Object.keys(config.widgets).length;
  log.add('info', `Finished: ${report.converted.length} widgets migrated, ${widgets} created`);

  const outDir = resolve(values.out ?? join('out', slugify(title)));
  const logFile = await writeLog(outDir);
  const summary = { title, source, generatedAt: new Date().toISOString(), widgets };
  await writeFile(join(outDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  await writeFile(join(outDir, 'migration-report.md'), reportToMarkdown(report, summary));
  process.stdout.write(
    `Migrated "${title}"\n` +
      `  Migrated: ${report.converted.length} · Not migrated: ${report.count('unsupported')} · With differences: ${report.count('warning')} · Notes: ${report.count('info')}\n` +
      `  ${join(outDir, 'config.json')}\n  ${join(outDir, 'migration-report.md')}\n  ${logFile}\n`,
  );
}

run()
  .catch((error: unknown) => {
    process.stderr.write(`Migration failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  // Connections to servers that never answered would keep the process open.
  .finally(() => process.stdout.write('', () => process.exit()));
