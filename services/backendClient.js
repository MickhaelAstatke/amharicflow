import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env?.EXPO_PUBLIC_SUPABASE_URL || process.env?.SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env?.SUPABASE_ANON_KEY || '';
const STATE_TABLE = process.env?.EXPO_PUBLIC_SUPABASE_STATE_TABLE || 'learner_state';
const ANALYTICS_TABLE = process.env?.EXPO_PUBLIC_SUPABASE_ANALYTICS_TABLE || 'analytics_events';

const isConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let supabase = null;
let currentUserId = null;
let pendingPatch = {};
let pendingAnalytics = [];
let flushTimer = null;
let analyticsTimer = null;
let lastKnownState = {};

if (isConfigured) {
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
}

const scheduleFlush = () => {
  if (flushTimer || !isConfigured) return;
  flushTimer = setTimeout(flushPatch, 400);
};

const scheduleAnalyticsFlush = () => {
  if (analyticsTimer || !isConfigured) return;
  analyticsTimer = setTimeout(flushAnalytics, 1000);
};

async function flushPatch() {
  if (!isConfigured) return;
  const patch = pendingPatch;
  pendingPatch = {};
  clearTimeout(flushTimer);
  flushTimer = null;
  if (!currentUserId || !Object.keys(patch).length) return;
  try {
    const { error } = await supabase
      .from(STATE_TABLE)
      .upsert({
        id: currentUserId,
        state: lastKnownState,
        updated_at: new Date().toISOString(),
      }, {
        onConflict: 'id',
      });
    if (error) throw error;
  } catch (error) {
    console.warn('[backend] Failed to flush state patch', error);
    pendingPatch = { ...patch, ...pendingPatch };
    if (!flushTimer) {
      flushTimer = setTimeout(flushPatch, 5000);
    }
  }
}

async function flushAnalytics() {
  if (!isConfigured) return;
  const events = pendingAnalytics;
  pendingAnalytics = [];
  clearTimeout(analyticsTimer);
  analyticsTimer = null;
  if (!events.length || !currentUserId) return;
  try {
    const payload = events.map((event) => ({
      user_id: currentUserId,
      name: event.name,
      properties: event.properties,
      occurred_at: new Date(event.timestamp).toISOString(),
    }));
    const { error } = await supabase
      .from(ANALYTICS_TABLE)
      .insert(payload);
    if (error) throw error;
  } catch (error) {
    console.warn('[backend] Failed to flush analytics', error);
    pendingAnalytics = [...events, ...pendingAnalytics];
    if (!analyticsTimer) {
      analyticsTimer = setTimeout(flushAnalytics, 5000);
    }
  }
}

async function ensureSession() {
  if (!isConfigured) return { session: null };
  const { data } = await supabase.auth.getSession();
  if (data?.session) {
    currentUserId = data.session.user?.id || null;
    return { session: data.session };
  }
  const { data: anonData, error } = await supabase.auth.signInAnonymously();
  if (error) {
    console.warn('[backend] Anonymous auth failed', error);
    return { session: null, error };
  }
  currentUserId = anonData?.user?.id || null;
  return { session: anonData?.session || null };
}

async function loadRemoteState() {
  if (!isConfigured || !currentUserId) return null;
  const { data, error } = await supabase
    .from(STATE_TABLE)
    .select('state')
    .eq('id', currentUserId)
    .maybeSingle();
  if (error) {
    console.warn('[backend] Failed to load remote state', error);
    return null;
  }
  if (data?.state) {
    lastKnownState = { ...data.state };
  }
  return data?.state || null;
}

async function syncProfile(profile) {
  if (!isConfigured || !currentUserId) {
    return { ok: false, skipped: true };
  }
  try {
    const { error } = await supabase
      .from(STATE_TABLE)
      .upsert({
        id: currentUserId,
        profile,
        state: { ...lastKnownState, profile },
        updated_at: new Date().toISOString(),
      }, {
        onConflict: 'id',
      });
    if (error) throw error;
    lastKnownState = { ...lastKnownState, profile };
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

export const backendClient = {
  isConfigured,
  async bootstrap() {
    try {
      const result = await ensureSession();
      return result;
    } catch (error) {
      console.warn('[backend] bootstrap failed', error);
      return { session: null, error };
    }
  },
  setUser(userId) {
    currentUserId = userId;
  },
  async getRemoteState() {
    return loadRemoteState();
  },
  queueStatePatch(partial) {
    if (!isConfigured || !partial || typeof partial !== 'object') return;
    lastKnownState = { ...lastKnownState, ...partial };
    pendingPatch = { ...pendingPatch, ...partial };
    scheduleFlush();
  },
  async flushQueued() {
    return flushPatch();
  },
  async syncProfile(profile) {
    return syncProfile(profile);
  },
  seedState(state = {}) {
    if (!state || typeof state !== 'object') return;
    lastKnownState = { ...state };
  },
  track(eventName, properties) {
    if (!isConfigured) {
      console.debug('[analytics]', eventName, properties);
      return;
    }
    pendingAnalytics.push({ name: eventName, properties, timestamp: Date.now() });
    scheduleAnalyticsFlush();
  },
  async flushAnalytics() {
    return flushAnalytics();
  },
};

export default backendClient;
