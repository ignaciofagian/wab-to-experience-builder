import { describe, expect, it } from 'vitest';
import { MigrationLog } from './log.ts';

describe('MigrationLog', () => {
  it('leaves tokens out of the requests', () => {
    const log = new MigrationLog();
    log.request({ url: 'https://user:pass@example.com/a?f=json&token=secret&where=1', milliseconds: 5 });
    log.request({ url: 'https://example.com/b?access_token=secret', milliseconds: 7, error: 'HTTP 500' });
    expect(log.entries.map(({ message }) => message)).toEqual([
      'https://example.com/a?where=1 OK, 5 ms',
      'https://example.com/b failed (HTTP 500), 7 ms',
    ]);
  });
});
