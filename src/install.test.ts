import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findInstalledConfig, installConfig } from './install.ts';
import type { ExbConfig } from './types.ts';

const converted = { pages: {}, layouts: {}, widgets: { widget_1: {} } } as unknown as ExbConfig;

describe('installing in the Developer Edition', () => {
  let root = '';
  let file = '';
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wab2exb-'));
    file = join(root, 'app', 'resources', 'config', 'config.json');
    await mkdir(join(file, '..'), { recursive: true });
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('replaces the configuration and keeps a copy of each one it replaced', async () => {
    await writeFile(file, '{"pages":{},"layouts":{},"name":"blank"}');
    const found = await findInstalledConfig(join(root, 'app'));
    expect(found).toBe(file);
    const first = await installConfig(found, converted, join(root, 'out'));
    const second = await installConfig(found, converted, join(root, 'out'));
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(converted);
    expect(JSON.parse(await readFile(first, 'utf8'))).toMatchObject({ name: 'blank' });
    expect(second).not.toBe(first);
  });

  it('refuses folders that are not an app, and files it does not know', async () => {
    await expect(findInstalledConfig(root)).rejects.toThrow('is not the folder of an Experience Builder app');
    await writeFile(file, '{"widgetPool":{}}');
    await expect(findInstalledConfig(join(root, 'app'))).rejects.toThrow('was not replaced');
    await writeFile(file, '{broken');
    await expect(findInstalledConfig(join(root, 'app'))).rejects.toThrow('cannot be read as JSON');
  });
});
