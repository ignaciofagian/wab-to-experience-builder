import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import {
  describeInput,
  resolveLoaded,
  resolveRemote,
  type InputOptions,
  type ResolvedInput,
} from './input.ts';

/** Reads the app and its web map, from a portal, a server or a local folder. */
export async function resolveInput(input: string, options: InputOptions): Promise<ResolvedInput> {
  const target = describeInput(input, options.portalUrl);
  if (target.kind !== 'local') return resolveRemote(input, options);

  const path = resolve(target.path);
  if (!existsSync(path)) throw new Error(`File or folder not found: ${path}`);
  const file = statSync(path).isDirectory() ? join(path, 'config.json') : path;
  // Windows editors may start the file with a mark that is not JSON.
  const readJson = async (name: string): Promise<unknown> =>
    JSON.parse((await readFile(name, 'utf8')).replace(/^\uFEFF/, ''));
  return resolveLoaded(await readJson(file), {
    ...options,
    source: relative(process.cwd(), file) || file,
    read: (name) => readJson(join(file, '..', name)),
  });
}
