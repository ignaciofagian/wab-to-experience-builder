import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ExbConfig } from './types.ts';

const CONFIG_PATH = join('resources', 'config', 'config.json');

/** Finds the configuration of an app of the Developer Edition, and checks that it is one. */
export async function findInstalledConfig(appFolder: string): Promise<string> {
  const file = join(resolve(appFolder), CONFIG_PATH);
  if (!existsSync(file))
    throw new Error(
      `${resolve(appFolder)} is not the folder of an Experience Builder app: it has no ${CONFIG_PATH}. ` +
        'Use server/public/apps/<number>, inside the folder of Experience Builder.',
    );
  let value: unknown;
  try {
    value = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${file} cannot be read as JSON, so it was not replaced.`);
  }
  if (!value || typeof value !== 'object' || !('pages' in value) || !('layouts' in value))
    throw new Error(`${file} is not the configuration of an Experience Builder app, so it was not replaced.`);
  return file;
}

/** Puts the converted app in place of an app of the Developer Edition. Returns the copy of what was there. */
export async function installConfig(file: string, config: ExbConfig, backupFolder: string): Promise<string> {
  await mkdir(backupFolder, { recursive: true });
  let backup = join(backupFolder, 'replaced-config.json');
  // An earlier copy can be the only one of the first app.
  for (let copy = 2; existsSync(backup); copy++) backup = join(backupFolder, `replaced-config-${copy}.json`);
  await copyFile(file, backup);
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`);
  return backup;
}
