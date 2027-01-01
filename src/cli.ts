#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { defaultTokenHosts, HttpArcGisClient } from './arcgis/client.ts';
import { findApps } from './catalog.ts';
import { DEFAULT_PORTAL_URL, describeInput } from './input.ts';
import { resolveInput } from './local-input.ts';
import { findInstalledConfig, installConfig } from './install.ts';
import { formatEntry, MigrationLog } from './log.ts';
import { migrate, type MigrationResult } from './migrate.ts';
import { reportToMarkdown, slugify } from './report.ts';

const HELP = `Usage: wab2exb <app>... [options]
       wab2exb --list <user> [options]

Converts ArcGIS Web AppBuilder apps to ArcGIS Experience Builder configurations.

<app> is the link or item id of a hosted app, the address of a Developer Edition
app, or a local app folder or config.json.

Options:
  -o, --out <dir>    output folder (default: ./out/<app title>)
  --into <folder>    also put the app in place of a blank one of Experience Builder:
                     server/public/apps/<number>. What was there is copied to --out
  --list <user>      list the Web AppBuilder apps of a user, without converting them
  --portal <url>     portal of an item id or a user (default: ${DEFAULT_PORTAL_URL})
  --token <token>    ArcGIS token for secured content, or set ARCGIS_TOKEN
  -v, --verbose      show the log while the app is converted
  -h, --help         show this help
`;

interface Options {
  out?: string;
  into?: string;
  portal: string;
  token?: string;
  verbose: boolean;
}

/** Folders written by this command, as two apps can have the same title. */
const written = new Set<string>();

function folderFor(title: string, out: string | undefined): string {
  const base = out ?? join('out', slugify(title));
  let folder = resolve(base);
  for (let copy = 2; written.has(folder); copy++) folder = resolve(`${base}-${copy}`);
  written.add(folder);
  return folder;
}

async function convert(input: string, { out, into, portal, token, verbose }: Options): Promise<void> {
  // A wrong folder is said before the work, not after.
  const installed = into ? await findInstalledConfig(into) : undefined;
  const target = describeInput(input, portal);
  const tokenPortal = target.kind === 'item' ? target.portalUrl : portal;
  const log = new MigrationLog((entry) => {
    if (verbose) process.stderr.write(`${formatEntry(entry)}\n`);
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
    const resolved = await resolveInput(input, { client, portalUrl: portal });
    source = resolved.source;
    result = await migrate(resolved, client, log);
  } catch (error) {
    log.add('error', (error as Error).message);
    const file = await writeLog(resolve(out ?? 'out'));
    process.stderr.write(`Log: ${file}\n`);
    throw error;
  }
  const { title, config, report } = result;
  const widgets = Object.keys(config.widgets).length;
  log.add('info', `Finished: ${report.converted.length} widgets migrated, ${widgets} created`);

  const outDir = folderFor(title, out);
  const logFile = await writeLog(outDir);
  const summary = { title, source, generatedAt: new Date().toISOString(), widgets };
  await writeFile(join(outDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  await writeFile(join(outDir, 'migration-report.md'), reportToMarkdown(report, summary));
  process.stdout.write(
    `Migrated "${title}"\n` +
      `  Migrated: ${report.converted.length} · Not migrated: ${report.count('unsupported')} · With differences: ${report.count('warning')} · Notes: ${report.count('info')}\n` +
      `  ${join(outDir, 'config.json')}\n  ${join(outDir, 'migration-report.md')}\n  ${logFile}\n`,
  );
  if (!installed) return;
  const backup = await installConfig(installed, config, outDir);
  process.stdout.write(`  Placed in ${installed}\n  What was there: ${backup}\n`);
}

async function listApps(userName: string, portal: string, token: string | undefined): Promise<void> {
  const client = new HttpArcGisClient(token ? { token, tokenHosts: defaultTokenHosts(portal) } : {});
  const { apps, total } = await findApps(client, portal, userName);
  if (apps.length === 0) throw new Error(`${userName} has no apps that can be read in ${portal}`);
  for (const { id, title } of apps) process.stdout.write(`${id}  ${title}\n`);
  if (total > apps.length) process.stdout.write(`The latest ${apps.length} of ${total} apps.\n`);
}

async function run(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      into: { type: 'string' },
      list: { type: 'string' },
      portal: { type: 'string', default: DEFAULT_PORTAL_URL },
      token: { type: 'string' },
      verbose: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help || (positionals.length === 0 && !values.list)) {
    process.stdout.write(HELP);
    if (!values.help) process.exitCode = 1;
    return;
  }
  const token = values.token ?? process.env.ARCGIS_TOKEN;
  const { list, out, into, portal, verbose } = values;
  if (list) return listApps(list, portal, token);

  if (into && positionals.length > 1) throw new Error('--into takes one app at a time.');

  const options: Options = {
    portal,
    verbose,
    ...(out ? { out } : {}),
    ...(into ? { into } : {}),
    ...(token ? { token } : {}),
  };
  for (const input of positionals)
    try {
      await convert(input, options);
    } catch (error) {
      // One that fails does not stop the others.
      process.stderr.write(`Migration failed: ${input}: ${(error as Error).message}\n`);
      process.exitCode = 1;
    }
}

run()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  // Connections to servers that never answered would keep the process open. Closing them at once fails in Windows.
  .finally(() => setTimeout(() => process.exit(), 1000).unref());
