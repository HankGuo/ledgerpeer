export class RateLimiter {
  constructor({
    perIpPerMinute = 10,
    perIpPerDay = 40,
    globalDailyLiveCap = 200,
  } = {}) {
    this.perIpPerMinute = perIpPerMinute;
    this.perIpPerDay = perIpPerDay;
    this.globalDailyLiveCap = globalDailyLiveCap;
    this.ipBuckets = new Map();
    this.globalDayKey = RateLimiter._dayKey();
    this.globalDailyCount = 0;
  }

  static _dayKey(now = Date.now()) {
    return new Date(now).toISOString().slice(0, 10);
  }

  /**
   * Check and record a live L3 call for an IP. L1/L2 hits should NOT call consumeLive().
   */
  consumeLive(ip = "unknown", now = Date.now()) {
    const dayKey = RateLimiter._dayKey(now);
    if (dayKey !== this.globalDayKey) {
      this.globalDayKey = dayKey;
      this.globalDailyCount = 0;
    }

    if (this.globalDailyCount >= this.globalDailyLiveCap) {
      return {
        allowed: false,
        reason: "global_daily_budget_exhausted",
        retryAfterSec: 3600,
        remainingGlobal: 0,
      };
    }

    const bucket = this.ipBuckets.get(ip) || { minuteStamps: [], dayKey, dayCount: 0 };
    if (bucket.dayKey !== dayKey) {
      bucket.dayKey = dayKey;
      bucket.dayCount = 0;
    }

    const oneMinAgo = now - 60_000;
    bucket.minuteStamps = bucket.minuteStamps.filter((t) => t > oneMinAgo);

    if (bucket.minuteStamps.length >= this.perIpPerMinute) {
      const oldest = bucket.minuteStamps[0];
      return {
        allowed: false,
        reason: "ip_minute_limit_exceeded",
        retryAfterSec: Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000)),
        remainingGlobal: this.globalDailyLiveCap - this.globalDailyCount,
      };
    }

    if (bucket.dayCount >= this.perIpPerDay) {
      return {
        allowed: false,
        reason: "ip_daily_limit_exceeded",
        retryAfterSec: 3600,
        remainingGlobal: this.globalDailyLiveCap - this.globalDailyCount,
      };
    }

    bucket.minuteStamps.push(now);
    bucket.dayCount += 1;
    this.ipBuckets.set(ip, bucket);
    this.globalDailyCount += 1;

    return {
      allowed: true,
      remainingIpMinute: this.perIpPerMinute - bucket.minuteStamps.length,
      remainingIpDay: this.perIpPerDay - bucket.dayCount,
      remainingGlobal: this.globalDailyLiveCap - this.globalDailyCount,
    };
  }

  stats() {
    return {
      day: this.globalDayKey,
      globalDailyCount: this.globalDailyCount,
      globalDailyLiveCap: this.globalDailyLiveCap,
      trackedIps: this.ipBuckets.size,
    };
  }
}
