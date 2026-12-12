// Minimal REST client for Jira and Confluence PB (Server/Data Center 8.x/9.x) — shared by tools/confluence and tools/jira.
// Auth: Personal Access Token (Bearer) or user + password (Basic). Tokens come from the environment (.env), never from
// the command line.

export interface Auth { token?: string; user?: string; password?: string }

/** HTTP error with the status and the full response body (Jira puts per-field errors in `errors`). */
export class AtlassianError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(method: string, url: string, status: number, body: string) {
    super(`HTTP ${status} on ${method} ${url}: ${body.slice(0, 400)}`);
    this.status = status;
    this.body = body;
  }

  /** Field ids rejected by Jira (`{"errors": {"customfield_1": "…"}}`), empty when the body has none. */
  fieldErrors(): Record<string, string> {
    try {
      return (JSON.parse(this.body) as { errors?: Record<string, string> }).errors ?? {};
    } catch {
      return {};
    }
  }
}

export class AtlassianClient {
  readonly #base: string;
  readonly #headers: Record<string, string>;

  constructor(baseUrl: string, auth: Auth, missingCredentials: string) {
    this.#base = baseUrl.replace(/\/+$/, '');
    this.#headers = { Accept: 'application/json', 'Content-Type': 'application/json; charset=utf-8', 'X-Atlassian-Token': 'no-check' };
    if (auth.token) this.#headers.Authorization = `Bearer ${auth.token}`;
    else if (auth.user && auth.password) this.#headers.Authorization = `Basic ${Buffer.from(`${auth.user}:${auth.password}`).toString('base64')}`;
    else throw new Error(missingCredentials);
  }

  async request<T>(method: string, path: string, params?: Record<string, string>, payload?: unknown): Promise<T> {
    const url = `${this.#base}${path}${params ? `?${new URLSearchParams(params)}` : ''}`;
    const response = await fetch(url, { method, headers: this.#headers, body: payload === undefined ? undefined : JSON.stringify(payload), signal: AbortSignal.timeout(30_000) });
    const text = await response.text();
    if (!response.ok) throw new AtlassianError(method, url, response.status, text);
    return (text ? JSON.parse(text) : {}) as T;
  }
}
