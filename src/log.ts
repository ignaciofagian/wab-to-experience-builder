import type { RequestRecord } from './arcgis/client.ts';

export type LogLevel = 'info' | 'request' | 'done' | 'warning' | 'unsupported' | 'error';

export interface LogEntry {
  time: Date;
  level: LogLevel;
  message: string;
}

/** Address of a request without its token, short enough to read. */
function cleanUrl(address: string): string {
  const url = new URL(address);
  for (const name of [...url.searchParams.keys()])
    if (name === 'f' || /token/i.test(name)) url.searchParams.delete(name);
  url.username = '';
  url.password = '';
  return url.href;
}

/** Everything that happens during a migration, in order. It never holds the token. */
export class MigrationLog {
  readonly entries: LogEntry[] = [];
  private readonly onEntry: ((entry: LogEntry) => void) | undefined;

  constructor(onEntry?: (entry: LogEntry) => void) {
    this.onEntry = onEntry;
  }

  add(level: LogLevel, message: string): void {
    const entry = { time: new Date(), level, message: message.replace(/\s*\r?\n\s*/g, ' ') };
    this.entries.push(entry);
    this.onEntry?.(entry);
  }

  /** Notes a request; pass it to the client as `onRequest`. */
  readonly request = ({ url, milliseconds, error }: RequestRecord): void => {
    const result = error === undefined ? 'OK' : `failed (${error})`;
    this.add('request', `${cleanUrl(url)} ${result}, ${milliseconds} ms`);
  };

  toText(): string {
    return this.entries.map((entry) => `${formatEntry(entry)}\n`).join('');
  }
}

export function formatEntry({ time, level, message }: LogEntry): string {
  return `${time.toISOString()} ${level.toUpperCase().padEnd(11)} ${message}`;
}
