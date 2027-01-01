export type QueryParams = Record<string, string | number | boolean | undefined>;

/** Abstraction over HTTP so converters can be tested with canned responses. */
export interface ArcGisClient {
  /** GETs a JSON document, once per address. ArcGIS REST endpoints get `f=json` added automatically. */
  getJson<T>(url: string, params?: QueryParams): Promise<T>;
  getText(url: string): Promise<string>;
  /** Without it, the size of the images is not known. */
  getBytes?(url: string): Promise<Uint8Array>;
}

export class ArcGisRequestError extends Error {
  readonly url: string;
  readonly code: number | undefined;

  constructor(message: string, url: string, code?: number, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ArcGisRequestError';
    this.url = url;
    this.code = code;
  }
}

export interface HttpArcGisClientOptions {
  /** Token appended to requests sent to `tokenHosts`. */
  token?: string;
  /**
   * Host names (or `*.domain` wildcards) the token may be sent to. The token
   * is never sent anywhere else, so third-party services cannot capture it.
   */
  tokenHosts?: readonly string[];
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Called when a request ends. The address may carry the token. */
  onRequest?: (record: RequestRecord) => void;
}

export interface RequestRecord {
  url: string;
  milliseconds: number;
  /** Why it failed, if it did. */
  error?: string;
}

/** True when `host` matches `pattern`, a host name or a `*.domain` wildcard. */
export function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith('*.')) return host === pattern.slice(2) || host.endsWith(pattern.slice(1));
  return host === pattern;
}

export class HttpArcGisClient implements ArcGisClient {
  private readonly options: HttpArcGisClientOptions;
  /** Hosts that let a request time out: asking them again would only add more waiting. */
  private readonly silentHosts = new Set<string>();
  private readonly cache = new Map<string, Promise<unknown>>();
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpArcGisClientOptions = {}) {
    this.options = options;
    // Wrapped: browsers throw "Illegal invocation" when fetch is called as a method of another object.
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  }

  getJson<T>(url: string, params: QueryParams = {}): Promise<T> {
    const target = this.buildUrl(url, { f: 'json', ...params });
    const key = target.href;
    let pending = this.cache.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = this.recorded(target, this.requestJson<T>(target, url));
      this.cache.set(key, pending);
    }
    return pending;
  }

  async getText(url: string): Promise<string> {
    const target = new URL(url);
    return this.recorded(
      target,
      this.request(target, url).then((response) => response.text()),
    );
  }

  async getBytes(url: string): Promise<Uint8Array> {
    const target = this.buildUrl(url, {});
    return this.recorded(
      target,
      this.request(target, url).then(async (response) => new Uint8Array(await response.arrayBuffer())),
    );
  }

  private async recorded<T>(target: URL, pending: Promise<T>): Promise<T> {
    const start = performance.now();
    const record = (error?: string): void =>
      this.options.onRequest?.({
        url: target.href,
        milliseconds: Math.round(performance.now() - start),
        ...(error === undefined ? {} : { error }),
      });
    try {
      const result = await pending;
      record();
      return result;
    } catch (error) {
      record((error as Error).message);
      throw error;
    }
  }

  private buildUrl(url: string, params: QueryParams): URL {
    const target = new URL(url);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) target.searchParams.set(key, String(value));
    }
    const { token, tokenHosts = [] } = this.options;
    if (token && tokenHosts.some((pattern) => hostMatches(target.hostname, pattern))) {
      // ArcGIS Online serves everything over HTTPS: never send its token in clear text.
      if (target.protocol === 'http:' && hostMatches(target.hostname, '*.arcgis.com'))
        target.protocol = 'https:';
      target.searchParams.set('token', token);
    }
    return target;
  }

  private async request(target: URL, displayUrl: string): Promise<Response> {
    if (this.silentHosts.has(target.host))
      throw new ArcGisRequestError('The server did not answer before', displayUrl);
    let response: Response;
    try {
      response = await this.fetchImpl(target, {
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000),
      });
    } catch (error) {
      throw this.networkError(error, target, displayUrl);
    }
    if (!response.ok) throw new ArcGisRequestError(`HTTP ${response.status}`, displayUrl, response.status);
    return response;
  }

  private networkError(error: unknown, target: URL, displayUrl: string): ArcGisRequestError {
    const { name, message } = error as Error;
    if (name === 'TimeoutError') this.silentHosts.add(target.host);
    return new ArcGisRequestError(`Request failed: ${message}`, displayUrl, undefined, { cause: error });
  }

  private async requestJson<T>(target: URL, displayUrl: string): Promise<T> {
    const response = await this.request(target, displayUrl);
    let content: string;
    try {
      content = await response.text();
    } catch (error) {
      // The connection can also fail halfway through the answer.
      throw this.networkError(error, target, displayUrl);
    }
    let body: unknown;
    try {
      body = JSON.parse(content);
    } catch {
      throw new ArcGisRequestError('Response is not JSON', displayUrl);
    }
    if (body && typeof body === 'object' && 'error' in body && body.error) {
      const error = body.error as { message?: string; code?: number };
      throw new ArcGisRequestError(error.message || 'ArcGIS error', displayUrl, error.code);
    }
    return body as T;
  }
}

/** Default token hosts for a portal: the portal itself and, for ArcGIS Online, its hosted services. */
export function defaultTokenHosts(portalUrl: string): string[] {
  const host = new URL(portalUrl).hostname;
  return host === 'arcgis.com' || host.endsWith('.arcgis.com') ? [host, '*.arcgis.com'] : [host];
}
