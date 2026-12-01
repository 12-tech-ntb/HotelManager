/**
 * HOTEL MANAGEMENT SYSTEM - STATE MANAGEMENT
 * Central In-Memory State Store with pub/sub event bus,
 * Smart Cache (isDirty + in-flight deduplication) for Supabase queries.
 * Synchronized live with Supabase & Supabase Realtime.
 */

class StateStore {
  constructor() {
    this.state = {
      hotel: {
        name: 'Aurora Hotel',
        currency: 'VND'
      },
      rooms: [],
      bookings: [],
      customers: [],
      vouchers: [],
      revenue: {
        currentMonth: 0,
        growthPercentage: 0,
        weeklyDays: []
      }
    };
    this.listeners = new Map();

    // ── Smart Cache metadata ──────────────────────────────────────────────────
    // isDirty[key] = true  → cache invalid, next read must re-fetch from Supabase
    // isDirty[key] = false → cache valid, filter/stats can read from store directly
    this._isDirty = { rooms: true, bookings: true, customers: true, vouchers: true };

    // In-flight deduplication: stores the pending Promise while a fetch is running,
    // so concurrent callers all await the same request instead of firing duplicates.
    this._inflight = { rooms: null, bookings: null, customers: null, vouchers: null };
  }

  /**
   * Get current state slice
   * @param {string} key
   */
  get(key) {
    if (!key) return { ...this.state };
    return this.state[key];
  }

  /**
   * Update state and notify subscribers.
   * Also clears the isDirty flag so the new value is treated as fresh.
   * @param {string} key
   * @param {any} value
   */
  set(key, value) {
    this.state[key] = value;
    if (key in this._isDirty) {
      this._isDirty[key] = false;
      this._inflight[key] = null; // reset in-flight after a fresh write
    }
    this.notify(key, value);
  }

  /**
   * Check if a cache key needs re-fetching from Supabase
   * @param {string} key
   * @returns {boolean}
   */
  isDirty(key) {
    return this._isDirty[key] !== false;
  }

  /**
   * Mark a cache key as dirty (needs re-fetch on next read).
   * Called after any mutation (create / update / delete) on that entity.
   * @param {string} key
   */
  markDirty(key) {
    if (key in this._isDirty) {
      this._isDirty[key] = true;
      this._inflight[key] = null;
    }
  }

  /**
   * Register or retrieve an in-flight fetch Promise for deduplication.
   * If a fetch for `key` is already running, all callers share one Promise.
   * @param {string} key
   * @param {Function} fetcher  async function that returns the fresh data array
   * @returns {Promise<any>}
   */
  async fetchOnce(key, fetcher) {
    // If cache is valid, return immediately from memory
    if (!this.isDirty(key) && this.state[key] && this.state[key].length > 0) {
      return this.state[key];
    }

    // If a fetch is already in-flight, piggyback on it
    if (this._inflight[key]) {
      return this._inflight[key];
    }

    // Start a new fetch and register it so concurrent callers share it
    this._inflight[key] = (async () => {
      try {
        const data = await fetcher();
        // `set()` will flip isDirty=false and clear _inflight
        this.set(key, data);
        return data;
      } catch (err) {
        // On error, reset inflight so next call retries
        this._inflight[key] = null;
        throw err;
      }
    })();

    return this._inflight[key];
  }

  /**
   * Subscribe to state changes
   * @param {string} event
   * @param {Function} callback
   */
  subscribe(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(callback);
    return () => this.listeners.get(event).delete(callback);
  }

  /**
   * Notify subscribers of an event
   */
  notify(event, data) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).forEach(cb => {
        try {
          cb(data);
        } catch (err) {
          console.error(`State listener error on event "${event}":`, err);
        }
      });
    }
  }
}

export const store = new StateStore();
