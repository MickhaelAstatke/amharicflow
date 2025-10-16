import { backendClient } from './backendClient';

class AnalyticsClient {
  constructor() {
    this.initialisedAt = Date.now();
  }

  identify(userId) {
    backendClient.setUser(userId);
  }

  track(name, properties = {}) {
    backendClient.track(name, {
      ...properties,
      appVersion: '1.0.0',
      platform: typeof navigator !== 'undefined' ? navigator.userAgent : 'native',
      ts: Date.now(),
    });
  }

  async flush() {
    await backendClient.flushAnalytics();
  }
}

export const analytics = new AnalyticsClient();

export default analytics;
