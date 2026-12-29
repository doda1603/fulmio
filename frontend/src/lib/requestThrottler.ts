/**
 * Request Throttler - serializes and rate-limits API requests
 * to avoid 429 Too Many Requests errors from external APIs
 */

type QueuedRequest<T> = {
  execute: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

class RequestThrottler {
  private queue: QueuedRequest<unknown>[] = [];
  private isProcessing = false;
  private lastRequestTime = 0;
  
  constructor(
    private minDelayMs: number = 150, // Minimum delay between requests
    private maxConcurrent: number = 1  // Max concurrent requests (1 = fully serial)
  ) {}

  /**
   * Queue a request to be executed with rate limiting
   */
  async throttle<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.push({
        execute: fn as () => Promise<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.processQueue();
    });
  }

  /**
   * Execute multiple requests in series with throttling
   * Returns results in same order as input, with errors as null
   */
  async throttleAll<T>(
    fns: Array<() => Promise<T>>
  ): Promise<Array<{ status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown }>> {
    const results = await Promise.all(
      fns.map(fn => 
        this.throttle(fn)
          .then(value => ({ status: 'fulfilled' as const, value }))
          .catch(reason => ({ status: 'rejected' as const, reason }))
      )
    );
    return results;
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    while (this.queue.length > 0) {
      const request = this.queue.shift();
      if (!request) break;

      // Ensure minimum delay between requests
      const now = Date.now();
      const elapsed = now - this.lastRequestTime;
      if (elapsed < this.minDelayMs) {
        await this.sleep(this.minDelayMs - elapsed);
      }

      try {
        this.lastRequestTime = Date.now();
        const result = await request.execute();
        request.resolve(result);
      } catch (error) {
        request.reject(error);
      }
    }

    this.isProcessing = false;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Clear all pending requests (they will be rejected)
   */
  clear(): void {
    const pending = this.queue.splice(0);
    pending.forEach(req => req.reject(new Error('Request cancelled')));
  }

  /**
   * Get number of pending requests
   */
  get pendingCount(): number {
    return this.queue.length;
  }
}

// Shared throttler for Open-Meteo weather API (150ms between requests)
export const weatherApiThrottler = new RequestThrottler(150, 1);

// Shared throttler for Open-Meteo air quality API
export const airQualityApiThrottler = new RequestThrottler(150, 1);

// Shared throttler for ensemble API (slightly longer delay)
export const ensembleApiThrottler = new RequestThrottler(200, 1);

// Export class for custom instances
export { RequestThrottler };
