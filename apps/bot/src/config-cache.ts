export interface CachedConfig<T> {
  data: T;
  fetchedAt: number;
}

export interface ConfigCacheOptions {
  /** Umur maksimum cache basi yang masih boleh disajikan saat fetcher gagal. */
  staleMaxMs?: number;
  /** Dipanggil sekali per episode kegagalan yang menyajikan cache basi. */
  onFetchError?: (error: unknown) => void;
}

const DEFAULT_STALE_MAX_MS = 5 * 60_000;

export class ConfigCache<T> {
  private cached: CachedConfig<T> | null = null;
  private staleLogged = false;

  constructor(
    private readonly fetcher: (since?: number) => Promise<T>,
    private readonly ttlMs = 10_000,
    private readonly options: ConfigCacheOptions = {}
  ) {}

  async get(since?: number, force = false): Promise<T> {
    const now = Date.now();
    if (!force && this.cached && now - this.cached.fetchedAt < this.ttlMs) {
      return this.cached.data;
    }
    try {
      const data = await this.fetcher(since ?? this.cached?.fetchedAt);
      this.cached = { data, fetchedAt: Date.now() };
      this.staleLogged = false;
      return data;
    } catch (error) {
      const staleMaxMs = this.options.staleMaxMs ?? DEFAULT_STALE_MAX_MS;
      if (this.cached && Date.now() - this.cached.fetchedAt <= staleMaxMs) {
        if (!this.staleLogged) {
          this.staleLogged = true;
          this.options.onFetchError?.(error);
        }
        return this.cached.data;
      }
      throw error;
    }
  }
}
