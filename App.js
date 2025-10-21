import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  SafeAreaView,
  Alert,
  ScrollView,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import { contentManifest, loadContent } from './content';
import {
  Chip,
  colors,
  DSButton,
  DSCard,
  DSTabBar,
  StatBlock,
  TileButton,
  radii,
  spacing,
  useDesignSystem,
  useResponsiveScreen,
} from './designSystem';
import { backendClient } from './services/backendClient';
import { analytics } from './services/analytics';
import { usePurchases } from './services/purchases';

const stringFromBuildValue = (value) => {
  if (value == null) return '';
  if (Array.isArray(value)) return value.join('');
  return String(value);
};

const normalizeBuildValue = (value) => {
  const raw = stringFromBuildValue(value);
  const normalized = typeof raw.normalize === 'function' ? raw.normalize('NFC') : raw;
  const lettersOnly = normalized.replace(/[^\p{L}]+/gu, '');
  if (typeof lettersOnly.toLocaleLowerCase === 'function') {
    return lettersOnly.toLocaleLowerCase();
  }
  if (typeof lettersOnly.toLowerCase === 'function') {
    return lettersOnly.toLowerCase();
  }
  return lettersOnly;
};

const normalizedBuildLength = (value) => {
  const normalized = normalizeBuildValue(value);
  if (normalized.length) return normalized.length;
  return stringFromBuildValue(value).length;
};

// Pure helper for tests and UI: check if picked pieces form target (exact order)
export function isExactBuild(target, pickedArray) {
  return normalizeBuildValue(pickedArray) === normalizeBuildValue(target || '');
}


// --- put near top of App.js (below imports) ---
let __ASYNC = null;
try {
  // Try to require only at runtime (prevents Rollup web build crashes)
  __ASYNC = require('@react-native-async-storage/async-storage').default;
} catch (_) {
  __ASYNC = null;
}

// Safe JSON helpers
const toJSON = (v) => {
  try { return JSON.stringify(v); } catch { return null; }
};

const PROFILE_SYNC_URL = process.env?.EXPO_PUBLIC_PROFILE_SYNC_URL || process.env?.PROFILE_SYNC_URL || null;
const PROFILE_SYNC_TOKEN = process.env?.EXPO_PUBLIC_PROFILE_SYNC_TOKEN || process.env?.PROFILE_SYNC_TOKEN || null;
const fromJSON = (v, fallback) => {
  try { return v != null ? JSON.parse(v) : fallback; } catch { return fallback; }
};

// Persistent store with memory fallback
const __mem = Object.create(null);
const persistLocal = async (key, value) => {
  if (__ASYNC) {
    const raw = toJSON(value);
    if (raw != null) await __ASYNC.setItem(key, raw);
    return;
  }
  __mem[key] = value;
};

export const store = {
  async get(key, fallback) {
    if (__ASYNC) {
      const raw = await __ASYNC.getItem(key);
      return fromJSON(raw, fallback);
    }
    return key in __mem ? __mem[key] : fallback;
  },
  async set(key, value, options = {}) {
    await persistLocal(key, value);
    if (!options?.localOnly) {
      backendClient.queueStatePatch({ [key]: value });
    }
  },
  async hydrate(key, value) {
    await persistLocal(key, value);
  },
  async remove(key, options = {}) {
    if (__ASYNC) {
      await __ASYNC.removeItem(key);
    } else {
      delete __mem[key];
    }
    if (!options?.localOnly) {
      backendClient.queueStatePatch({ [key]: null });
    }
  }
};

const ONBOARDING_FLAG_KEY = 'onboardingStatus';

export const ONBOARDING_PHASES = {
  loading: 'loading',
  profile: 'profile',
  ready: 'ready',
};

export const resolveOnboardingPhase = ({ profileStatus, profile, onboardingStatus }) => {
  if (profileStatus === 'loading' || onboardingStatus === 'unknown') {
    return ONBOARDING_PHASES.loading;
  }
  if (profileStatus === 'saving') {
    return ONBOARDING_PHASES.profile;
  }
  if (profileStatus === 'empty') {
    return ONBOARDING_PHASES.profile;
  }
  if (onboardingStatus === 'pending') {
    return ONBOARDING_PHASES.profile;
  }
  if (!profile) {
    return ONBOARDING_PHASES.profile;
  }
  return ONBOARDING_PHASES.ready;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const QUALITY_SCALE = [
  { value: 0, label: '0 Again', helper: 'Complete miss' },
  { value: 1, label: '1 Hard', helper: 'Needed heavy hints' },
  { value: 2, label: '2 Struggled', helper: 'Almost had it' },
  { value: 3, label: '3 Good', helper: 'Correct with effort' },
  { value: 4, label: '4 Great', helper: 'Solid recall' },
  { value: 5, label: '5 Easy', helper: 'Instant recall' },
];

const formatRelative = (ms) => {
  if (!Number.isFinite(ms)) return 'soon';
  const abs = Math.max(0, ms);
  const minutes = Math.round(abs / 60000);
  if (minutes < 1) return 'moments';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 24) {
    return remMinutes ? `${hours}h ${remMinutes}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
};

const shuffleArray = (array = []) => {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const generateUnitQuestions = (unit) => {
  if (!unit) return [];
  const questions = [];

  const pushQuestion = (q) => {
    if (!q || !q.id || !Array.isArray(q.choices) || q.choices.length < 2) return;
    const uniqueChoices = Array.from(new Set(q.choices));
    if (!uniqueChoices.includes(q.answer)) uniqueChoices.unshift(q.answer);
    const distractors = uniqueChoices.filter((choice) => choice !== q.answer);
    const picked = [q.answer, ...distractors.slice(0, 3)];
    const shuffled = shuffleArray(picked);
    const withAnswer = shuffled.includes(q.answer) ? shuffled : [q.answer, ...shuffled.slice(1)];
    questions.push({
      ...q,
      choices: withAnswer,
    });
  };

  (unit.lessons || []).forEach((lesson) => {
    (lesson.items || []).forEach((item, index) => {
      if (item.type === 'choice' && item.answer && Array.isArray(item.choices)) {
        pushQuestion({
          id: item.id || `${lesson.id}:choice:${index}`,
          prompt: item.prompt || 'Choose the best answer.',
          answer: item.answer,
          choices: item.choices,
          helper: item.explanation || item.meaning || '',
        });
        return;
      }

      if (item.type === 'learn' && item.word && item.meaning) {
        const options = [item.word, ...(item.distractors || [])];
        if (options.length >= 2) {
          pushQuestion({
            id: `${item.id || item.word}-meaning`,
            prompt: `Which Amharic word matches “${item.meaning}”?`,
            answer: item.word,
            choices: options,
            helper: item.prompt,
          });
        }
      }
    });
  });

  return questions.slice(0, 15);
};

const AGE_GROUP_RULES = {
  kid: { label: 'Ages 7-11', min: 6, max: 12, itemPreference: ['build', 'choice', 'learn'] },
  teen: { label: 'Ages 12-17', min: 12, max: 18, itemPreference: ['choice', 'learn', 'build'] },
  adult: { label: 'Adults 18+', min: 18, max: 120, itemPreference: ['learn', 'choice', 'build'] },
};

const difficultyOrder = { beginner: 0, intermediate: 1, advanced: 2 };

const parseRecommendedAgeMin = (age) => {
  if (!age) return 0;
  if (typeof age === 'object' && age.min != null) return age.min;
  const match = String(age).match(/(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
};

const isAgeAppropriate = (recommendedAge, profileAgeRange) => {
  if (!profileAgeRange) return true;
  const rule = AGE_GROUP_RULES[profileAgeRange];
  if (!rule) return true;
  const min = parseRecommendedAgeMin(recommendedAge);
  return min <= rule.max;
};

const matchesDifficulty = (difficulty, proficiency) => {
  if (!proficiency || !difficulty) return true;
  const profileLevel = difficultyOrder[proficiency] ?? 0;
  const contentLevel = difficultyOrder[difficulty] ?? 0;
  if (profileLevel === 0) return contentLevel <= 1;
  if (profileLevel === 1) return contentLevel <= 2;
  return true;
};

const matchesGoals = (contentGoals = [], profileGoals = []) => {
  if (!profileGoals || !profileGoals.length) return true;
  const set = new Set(contentGoals);
  return profileGoals.some((goal) => set.has(goal));
};

const filterUnitsForProfile = (units = [], profile) => {
  if (!profile) return units;
  return units.filter((unit) => {
    const unitGoals = unit.metadata?.goals || unit.recommended?.goals || [];
    const unitDifficulty = unit.metadata?.difficulty || unit.recommended?.difficulty;
    const unitAge = unit.recommended?.age || unit.metadata?.ageRange;
    return (
      isAgeAppropriate(unitAge, profile.ageRange)
      && matchesDifficulty(unitDifficulty, profile.proficiency)
      && matchesGoals(unitGoals, profile.goals)
    );
  });
};

const filterLessonsForProfile = (lessons = [], profile) => {
  if (!profile) return lessons;
  return lessons.filter((lesson) => {
    const lessonAge = lesson.recommended?.age || lesson.metadata?.ageRange;
    const lessonDifficulty = lesson.recommended?.difficulty || lesson.metadata?.difficulty;
    return isAgeAppropriate(lessonAge, profile.ageRange) && matchesDifficulty(lessonDifficulty, profile.proficiency);
  });
};

const scoreItemForProfile = (item, profile) => {
  if (!profile) return 0;
  const rule = AGE_GROUP_RULES[profile.ageRange];
  let score = 0;
  if (rule) {
    const preference = rule.itemPreference || [];
    const idx = preference.indexOf(item.type);
    if (idx >= 0) score += (preference.length - idx) * 2;
  }
  if (profile.proficiency === 'beginner' && (item.metadata?.difficulty === 'beginner' || item.recommended?.difficulty === 'beginner')) {
    score += 1;
  }
  if (profile.proficiency === 'advanced' && (item.metadata?.difficulty === 'advanced' || item.recommended?.difficulty === 'advanced')) {
    score += 2;
  }
  return score;
};

const adaptLessonItems = (items = [], profile, performance) => {
  if (!items.length) return items;
  const scored = items.map((item, idx) => ({ item, idx, score: scoreItemForProfile(item, profile) }));
  const accuracy = performance?.rollingAccuracy ?? null;
  return scored
    .sort((a, b) => {
      if (b.score === a.score) return a.idx - b.idx;
      return b.score - a.score;
    })
    .map((entry) => entry.item)
    .filter((item) => {
      if (!profile) return true;
      const recommendedAge = item.recommended?.age || item.metadata?.ageRange;
      if (!isAgeAppropriate(recommendedAge, profile.ageRange)) return false;
      if (!matchesDifficulty(item.metadata?.difficulty || item.recommended?.difficulty, profile.proficiency)) return false;
      if (profile.proficiency === 'beginner' && item.type === 'build' && accuracy != null && accuracy < 0.5) {
        // keep more supportive content for early struggles
        return false;
      }
      return true;
    });
};

const getItemScaffoldingText = (item, profile) => {
  if (!item) return null;
  if (!profile) return item.scaffolding?.adultNotes || null;
  if (profile.ageRange === 'kid') return item.scaffolding?.kidCopy || null;
  if (profile.ageRange === 'teen') {
    return item.scaffolding?.kidCopy || item.scaffolding?.adultNotes || null;
  }
  return item.scaffolding?.adultNotes || null;
};

const getLessonScaffoldingText = (lesson, profile) => {
  if (!lesson) return null;
  if (!profile) return lesson.scaffolding?.adultNotes || null;
  if (profile.ageRange === 'kid') return lesson.scaffolding?.kidCopy || null;
  if (profile.ageRange === 'teen') {
    return lesson.scaffolding?.kidCopy || lesson.scaffolding?.adultNotes || null;
  }
  return lesson.scaffolding?.adultNotes || null;
};

const computeNextPerformance = (prev = {}, quality = 0) => {
  const safeQuality = Math.max(0, Math.min(5, Math.round(quality ?? 0)));
  const success = safeQuality >= 3 ? 1 : 0;
  const totalReviews = (prev.totalReviews || 0) + 1;
  const successReviews = (prev.successReviews || 0) + success;
  const smoothing = 0.25;
  const previousRolling = prev.rollingAccuracy ?? (prev.totalReviews ? prev.successReviews / prev.totalReviews : 0.75);
  const rollingAccuracy = Number(((previousRolling * (1 - smoothing)) + success * smoothing).toFixed(3));
  let recommendedFrequency = 'standard';
  if (rollingAccuracy >= 0.87 && totalReviews >= 5) recommendedFrequency = 'light';
  if (rollingAccuracy <= 0.6 && totalReviews >= 3) recommendedFrequency = 'intensive';
  const consecutiveMisses = success ? 0 : (prev.consecutiveMisses || 0) + 1;
  return {
    ...prev,
    rollingAccuracy,
    totalReviews,
    successReviews,
    consecutiveMisses,
    lastReviewQuality: safeQuality,
    recommendedFrequency,
    updatedAt: Date.now(),
  };
};

function scheduleCard(card = {}, quality /* 0..5 */, context = {}) {
  const now = Date.now();
  const safeQuality = Math.max(0, Math.min(5, Math.round(quality ?? 0)));

  const baseEasiness = card.easiness ?? 2.5;
  const baseInterval = card.intervalDays ?? 0;
  const baseReps = card.repetitions ?? 0;
  const previousHistory = Array.isArray(card.history) ? card.history : [];

  const profile = context.profile || null;
  const performance = context.performance || null;
  const ageMultiplier = profile?.ageRange === 'kid' ? 0.7 : profile?.ageRange === 'teen' ? 0.9 : profile?.ageRange === 'adult' ? 1.15 : 1;
  const proficiencyMultiplier = profile?.proficiency === 'advanced'
    ? 1.25
    : profile?.proficiency === 'intermediate'
      ? 1
      : profile?.proficiency === 'beginner'
        ? 0.85
        : 1;
  let performanceMultiplier = 1;
  if (performance) {
    const accuracy = performance.rollingAccuracy ?? null;
    if (accuracy != null) {
      if (accuracy >= 0.9) performanceMultiplier *= 1.35;
      else if (accuracy >= 0.8) performanceMultiplier *= 1.1;
      else if (accuracy <= 0.5) performanceMultiplier *= 0.7;
      else if (accuracy <= 0.65) performanceMultiplier *= 0.85;
    }
    if (performance.recommendedFrequency === 'intensive') {
      performanceMultiplier = Math.min(performanceMultiplier, 0.85);
    } else if (performance.recommendedFrequency === 'light') {
      performanceMultiplier = Math.max(performanceMultiplier, 1.2);
    }
  }
  const intervalMultiplier = Math.max(0.5, Math.min(1.6, ageMultiplier * proficiencyMultiplier * performanceMultiplier));

  const nextEasiness = Math.max(
    1.3,
    baseEasiness + (0.1 - (5 - safeQuality) * (0.08 + (5 - safeQuality) * 0.02))
  );

  let nextInterval;
  let nextRepetitions = baseReps;

  if (safeQuality < 3) {
    // failed answers come back quickly with smaller lapses the lower the score
    const quickRetry = safeQuality === 2 ? 0.5 : safeQuality === 1 ? 0.25 : 0.0833; // 12h, 6h, 2h
    nextInterval = Math.max(0.0833, quickRetry * Math.max(0.5, intervalMultiplier));
    nextRepetitions = 0;
  } else {
    if (baseReps <= 0) {
      nextInterval = 1 * intervalMultiplier;
    } else if (baseReps === 1) {
      nextInterval = 6 * intervalMultiplier;
    } else {
      nextInterval = Math.max(1, Math.round(baseInterval * nextEasiness * intervalMultiplier * 10) / 10);
    }
    nextRepetitions = baseReps + 1;
  }

  const dueAt = now + Math.max(0.0833, nextInterval) * DAY_MS;
  const history = [...previousHistory, { quality: safeQuality, reviewedAt: now, dueAt }];
  const trimmedHistory = history.slice(-50);

  return {
    ...card,
    intervalDays: nextInterval,
    easiness: nextEasiness,
    repetitions: nextRepetitions,
    dueAt,
    lastQuality: safeQuality,
    updatedAt: now,
    history: trimmedHistory,
  };
}


const SPEAK_TARGET = {
  script: 'ሰላም',
  transliteration: 'selam',
  locale: 'am-ET',
};

async function scorePronunciation(uri, target = SPEAK_TARGET) {
  if (!uri) {
    throw new Error('No recording to score.');
  }

  const scoringUrl = process.env?.EXPO_PUBLIC_SCORING_URL;
  const scoringToken = process.env?.EXPO_PUBLIC_SCORING_TOKEN;

  if (scoringUrl) {
    const encoding = FileSystem?.EncodingType?.Base64;
    if (!encoding) {
      throw new Error('FileSystem base64 encoding unavailable.');
    }
    const audioBase64 = await FileSystem.readAsStringAsync(uri, { encoding });
    const response = await fetch(scoringUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(scoringToken ? { Authorization: `Bearer ${scoringToken}` } : {}),
      },
      body: JSON.stringify({
        audio: audioBase64,
        format: 'm4a',
        target,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Scoring service error: ${message}`);
    }

    const payload = await response.json();
    return payload;
  }

  // Fallback mock scoring path for development/offline environments.
  return {
    score: 82,
    transcript: target.transliteration,
    phonemes: [
      { symbol: 'sə', accuracy: 0.78, tip: 'Lighten the first s sound and start with a soft breath.' },
      { symbol: 'la', accuracy: 0.9, tip: 'Smooth syllable — keep that lateral sound relaxed.' },
      { symbol: 'm', accuracy: 0.7, tip: 'Close the lips fully at the end to land the /m/ clearly.' },
    ],
  };
}

async function syncProfileWithBackend(profile) {
  if (backendClient.isConfigured) {
    const result = await backendClient.syncProfile(profile);
    if (result.ok || result.skipped) {
      return result;
    }
    if (!PROFILE_SYNC_URL) {
      return result;
    }
  }
  if (!PROFILE_SYNC_URL) {
    return { ok: true, skipped: true };
  }
  try {
    const response = await fetch(PROFILE_SYNC_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(PROFILE_SYNC_TOKEN ? { Authorization: `Bearer ${PROFILE_SYNC_TOKEN}` } : {}),
      },
      body: JSON.stringify({ profile }),
    });
    if (!response.ok) {
      const message = await response.text();
      throw new Error(message || 'Failed to sync profile');
    }
    return { ok: true };
  } catch (error) {
    console.warn('Profile sync failed', error);
    return { ok: false, error };
  }
}


// ------------------ Global app state (very light) ------------------
const useAppState = () => {
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(0);
  const [lastOpen, setLastOpen] = useState(null);
  const [premium, setPremiumState] = useState(false);
  const [reviewCards, setReviewCards] = useState({});
  const [reviewStats, setReviewStats] = useState({});
  const [checkpointProgress, setCheckpointProgress] = useState({});
  const [profile, setProfile] = useState(null);
  const [profileStatus, setProfileStatus] = useState('loading');
  const [profileError, setProfileError] = useState(null);
  const [onboardingStatus, setOnboardingStatus] = useState('unknown');
  const [performance, setPerformance] = useState({
    rollingAccuracy: 0.75,
    totalReviews: 0,
    successReviews: 0,
    consecutiveMisses: 0,
    recommendedFrequency: 'standard',
  });
  const [session, setSession] = useState(null);
  const [syncStatus, setSyncStatus] = useState('idle');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const localState = {
        xp: await store.get('xp', 0),
        streak: await store.get('streak', 0),
        lastOpen: await store.get('lastOpen', null),
        premium: await store.get('premium', false),
        reviewCards: await store.get('reviewCards', {}),
        reviewStats: await store.get('reviewStats', {}),
        checkpointProgress: await store.get('checkpointProgress', {}),
        profile: await store.get('profile', null),
        performance: await store.get('performanceMetrics', null),
        onboarding: await store.get(ONBOARDING_FLAG_KEY, null),
      };

      if (cancelled) return;

      setXp(localState.xp);
      setStreak(localState.streak);
      setLastOpen(localState.lastOpen);
      setPremiumState(localState.premium);
      setReviewCards(localState.reviewCards || {});
      setReviewStats(localState.reviewStats || {});
      setCheckpointProgress(localState.checkpointProgress || {});
      if (localState.profile) {
        setProfile(localState.profile);
        setProfileStatus('ready');
      } else {
        setProfile(null);
        setProfileStatus('empty');
      }
      const initialOnboardingStatus = localState.onboarding || (localState.profile ? 'complete' : 'pending');
      setOnboardingStatus(initialOnboardingStatus);
      if (!localState.onboarding) {
        await store.hydrate(ONBOARDING_FLAG_KEY, initialOnboardingStatus);
      }
      setProfileError(null);
      if (localState.performance) {
        setPerformance({
          rollingAccuracy: localState.performance.rollingAccuracy ?? 0.75,
          totalReviews: localState.performance.totalReviews ?? 0,
          successReviews: localState.performance.successReviews ?? 0,
          consecutiveMisses: localState.performance.consecutiveMisses ?? 0,
          recommendedFrequency: localState.performance.recommendedFrequency || 'standard',
          lastReviewQuality: localState.performance.lastReviewQuality,
          updatedAt: localState.performance.updatedAt,
        });
      }

      const snapshot = {
        xp: localState.xp,
        streak: localState.streak,
        lastOpen: localState.lastOpen,
        premium: localState.premium,
        reviewCards: localState.reviewCards || {},
        reviewStats: localState.reviewStats || {},
        checkpointProgress: localState.checkpointProgress || {},
        performanceMetrics: localState.performance || {},
        profile: localState.profile || null,
      };
      backendClient.seedState(snapshot);

      updateStreak(localState.lastOpen);
      analytics.track('app_opened', { xp: localState.xp, streak: localState.streak });

      const bootstrap = await backendClient.bootstrap();
      if (cancelled) return;
      const nextSession = bootstrap.session || null;
      setSession(nextSession);
      const userId = nextSession?.user?.id || null;
      if (userId) {
        backendClient.setUser(userId);
        analytics.identify(userId);
        setSyncStatus('syncing');
        const remoteState = await backendClient.getRemoteState();
        if (cancelled) return;
        if (remoteState) {
          const merged = {
            ...snapshot,
            ...remoteState,
          };
          setXp(merged.xp ?? 0);
          await store.hydrate('xp', merged.xp ?? 0);
          setStreak(merged.streak ?? 0);
          await store.hydrate('streak', merged.streak ?? 0);
          setLastOpen(merged.lastOpen || null);
          if (merged.lastOpen) await store.hydrate('lastOpen', merged.lastOpen);
          setPremiumState(Boolean(merged.premium));
          await store.hydrate('premium', Boolean(merged.premium));
          setReviewCards(merged.reviewCards || {});
          await store.hydrate('reviewCards', merged.reviewCards || {});
          setReviewStats(merged.reviewStats || {});
          await store.hydrate('reviewStats', merged.reviewStats || {});
          setCheckpointProgress(merged.checkpointProgress || {});
          await store.hydrate('checkpointProgress', merged.checkpointProgress || {});
          if (merged.profile) {
            setProfile(merged.profile);
            await store.hydrate('profile', merged.profile);
            setProfileStatus('ready');
            setOnboardingStatus('complete');
            await store.hydrate(ONBOARDING_FLAG_KEY, 'complete');
          }
          if (merged.performanceMetrics) {
            setPerformance({
              rollingAccuracy: merged.performanceMetrics.rollingAccuracy ?? 0.75,
              totalReviews: merged.performanceMetrics.totalReviews ?? 0,
              successReviews: merged.performanceMetrics.successReviews ?? 0,
              consecutiveMisses: merged.performanceMetrics.consecutiveMisses ?? 0,
              recommendedFrequency: merged.performanceMetrics.recommendedFrequency || 'standard',
              lastReviewQuality: merged.performanceMetrics.lastReviewQuality,
              updatedAt: merged.performanceMetrics.updatedAt,
            });
            await store.hydrate('performanceMetrics', merged.performanceMetrics);
          }
          backendClient.seedState({ ...merged });
        } else {
          backendClient.queueStatePatch(snapshot);
        }
        setSyncStatus('idle');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const updateStreak = useCallback(async (last) => {
    const today = new Date().toDateString();
    if (!last) {
      setStreak(1);
      await store.set('streak', 1);
      await store.set('lastOpen', today);
      setLastOpen(today);
      analytics.track('streak_reset', { streak: 1 });
      return;
    }
    if (last === today) return;
    const yest = new Date(Date.now() - 86400000).toDateString();
    if (last === yest) {
      setStreak((s) => {
        const ns = s + 1;
        store.set('streak', ns);
        analytics.track('streak_incremented', { streak: ns });
        return ns;
      });
    } else {
      setStreak(1);
      await store.set('streak', 1);
      analytics.track('streak_reset', { streak: 1 });
    }
    await store.set('lastOpen', today);
    setLastOpen(today);
  }, []);

  const setPremium = useCallback(async (value) => {
    setPremiumState(Boolean(value));
    await store.set('premium', Boolean(value));
    analytics.track('premium_status_changed', { active: Boolean(value) });
  }, []);

  const awardXp = useCallback((amount = 10, meta = {}) => {
    setXp((x) => {
      const nx = x + amount;
      store.set('xp', nx);
      analytics.track('xp_awarded', { amount, total: nx, ...meta });
      return nx;
    });
  }, []);

  const updateProfile = useCallback(async (updates = {}) => {
    setProfileError(null);
    setProfileStatus('saving');
    const base = updates?.reset ? {} : (profile || {});
    const next = { ...base, ...updates, updatedAt: Date.now() };
    setProfile(next);
    await store.set('profile', next);
    analytics.track('profile_updated', { fields: Object.keys(updates || {}) });
    const result = await syncProfileWithBackend(next);
    if (result.ok) {
      const synced = { ...next, syncedAt: Date.now() };
      setProfile(synced);
      await store.set('profile', synced);
      setProfileStatus('ready');
      setOnboardingStatus('complete');
      await store.set(ONBOARDING_FLAG_KEY, 'complete', { localOnly: true });
      return { ok: true, profile: synced };
    }
    setProfileStatus('ready');
    const error = result.error || new Error('Unable to sync profile');
    setProfileError(error);
    return { ok: false, error };
  }, [profile]);

  const addToReview = useCallback(async (cardId, meta = {}) => {
    setReviewCards((prev) => {
      if (prev[cardId]) {
        const merged = { ...prev[cardId], meta: { ...(prev[cardId].meta || {}), ...meta } };
        const next = { ...prev, [cardId]: merged };
        store.set('reviewCards', next);
        return next;
      }
      const now = Date.now();
      const entry = {
        id: cardId,
        easiness: 2.5,
        intervalDays: 0,
        repetitions: 0,
        dueAt: now,
        history: [],
        meta,
      };
      const next = { ...prev, [cardId]: entry };
      store.set('reviewCards', next);
      analytics.track('review_enqueued', { cardId, meta });
      return next;
    });
  }, []);

  const recordReviewQuality = useCallback((cardId, quality) => {
    let updatedCard = null;
    const projectedPerformance = computeNextPerformance(performance, quality);
    setReviewCards((prev) => {
      const card = prev[cardId] || { id: cardId };
      updatedCard = scheduleCard(card, quality, { profile, performance: projectedPerformance });
      const next = { ...prev, [cardId]: updatedCard };
      store.set('reviewCards', next);
      return next;
    });

    setReviewStats((prev) => {
      const today = new Date().toISOString().slice(0, 10);
      const base = prev[today] || { reviews: 0, passes: 0, fails: 0 };
      const passed = quality >= 3;
      const nextDay = {
        reviews: base.reviews + 1,
        passes: base.passes + (passed ? 1 : 0),
        fails: base.fails + (passed ? 0 : 1),
      };
      const nextStats = { ...prev, [today]: nextDay };
      store.set('reviewStats', nextStats);
      if (quality >= 3) awardXp(5 + quality, { context: 'review' });
      analytics.track('review_quality_recorded', {
        cardId,
        quality,
        passed: quality >= 3,
      });
      return nextStats;
    });

    setPerformance((prev) => {
      const nextPerf = computeNextPerformance(prev, quality);
      store.set('performanceMetrics', nextPerf);
      return nextPerf;
    });

    return updatedCard;
  }, [awardXp, performance, profile]);

  const updateCheckpointProgress = useCallback((unitId, updater) => {
    setCheckpointProgress((prev) => {
      const current = prev[unitId] || { unlocked: false, mastered: false };
      const nextState = typeof updater === 'function' ? updater(current) : updater;
      const next = { ...prev, [unitId]: { ...current, ...nextState, id: unitId } };
      store.set('checkpointProgress', next);
      analytics.track('checkpoint_updated', { unitId, nextState: next[unitId] });
      return next;
    });
  }, []);

  const ensureUnlocked = useCallback((unitId) => {
    setCheckpointProgress((prev) => {
      if (prev[unitId]?.unlocked) return prev;
      const next = { ...prev, [unitId]: { ...(prev[unitId] || {}), id: unitId, unlocked: true } };
      store.set('checkpointProgress', next);
      analytics.track('checkpoint_unlocked', { unitId });
      return next;
    });
  }, []);

  const value = {
    xp,
    streak,
    premium,
    setPremium,
    awardXp,
    reviewCards,
    addToReview,
    recordReviewQuality,
    reviewStats,
    checkpointProgress,
    updateCheckpointProgress,
    ensureUnlocked,
    profile,
    profileStatus,
    profileError,
    updateProfile,
    performance,
    session,
    syncStatus,
    onboardingStatus,
  };
  return value;
};

const AppContext = React.createContext(null);

const ContentContext = React.createContext({ status: 'loading', units: [], manifest: contentManifest, error: null });

const useContentState = () => {
  const [state, setState] = useState({ status: 'loading', units: [], manifest: contentManifest, error: null });

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const units = await loadContent();
        if (!alive) return;
        setState({ status: 'ready', units, manifest: contentManifest, error: null });
      } catch (error) {
        console.error('Failed to load content manifest', error);
        if (!alive) return;
        setState((prev) => ({ ...prev, status: 'error', error }));
      }
    })();
    return () => { alive = false; };
  }, []);

  return state;
};

// ------------------ UI atoms ------------------
const Tile = ({ children, onPress, locked, accessibilityLabel }) => (
  <TileButton onPress={onPress} disabled={locked} accessibilityLabel={accessibilityLabel}>
    {children}
  </TileButton>
);

const Button = ({ title, onPress, variant = 'solid', style, locked, disabled, accessibilityLabel, children }) => {
  const mappedVariant = variant === 'solid' ? 'primary' : variant;
  return (
    <DSButton
      title={title}
      onPress={onPress}
      variant={mappedVariant}
      style={style}
      disabled={locked || disabled}
      accessibilityLabel={accessibilityLabel}
    >
      {children}
    </DSButton>
  );
};

const Stat = ({ label, value }) => <StatBlock label={label} value={value} />;

// ------------------ Simple Tab Navigator (no deps) ------------------
const TAB_ITEMS = [
  { key: 'Home', label: 'Home', accessibilityLabel: 'Home – journey overview', helper: 'Path' },
  { key: 'Learn', label: 'Learn', accessibilityLabel: 'Learn – lessons and stories', helper: 'Lessons' },
  { key: 'Checkpoints', label: 'Checkpoints', accessibilityLabel: 'Checkpoints – mastery quizzes', helper: 'Quiz' },
  { key: 'Lesson', label: 'Lesson', accessibilityLabel: 'Current lesson detail', helper: 'Focus' },
  { key: 'Review', label: 'Review', accessibilityLabel: 'Review – spaced practice cards', helper: 'Practice' },
  { key: 'Speak', label: 'Speak', accessibilityLabel: 'Speak – pronunciation coach', helper: 'Voice' },
  { key: 'Profile', label: 'Profile', accessibilityLabel: 'Profile and preferences', helper: 'You' },
  { key: 'Tests', label: 'Tests', accessibilityLabel: 'Developer tests and diagnostics', helper: 'Dev' },
];

// ------------------ Screens ------------------
const HomeScreen = ({ go }) => {
  const { xp, streak, profile, performance, syncStatus } = React.useContext(AppContext);
  const { units, status } = React.useContext(ContentContext);
  const { typography, layout, spacingStyles, palette } = useDesignSystem();
  const responsive = useResponsiveScreen();

  const filteredUnits = useMemo(() => {
    if (status !== 'ready') return units;
    const matched = filterUnitsForProfile(units, profile);
    return matched.length ? matched : units;
  }, [units, profile, status]);
  const suppressedUnits = status === 'ready' ? Math.max(0, units.length - filteredUnits.length) : 0;
  const activeUnit = filteredUnits[0];
  const activeLesson = useMemo(() => {
    if (!activeUnit) return null;
    const lessons = filterLessonsForProfile(activeUnit.lessons || [], profile);
    return lessons.length ? lessons[0] : null;
  }, [activeUnit, profile]);
  const previewItems = useMemo(() => {
    const adapted = adaptLessonItems(activeLesson?.items || [], profile, performance);
    const source = adapted.length ? adapted : (activeLesson?.items || []);
    return source.slice(0, 6);
  }, [activeLesson, profile, performance]);
  const continueRoute = activeUnit && activeLesson
    ? { unitId: activeUnit.id, lessonId: activeLesson.id }
    : null;

  const statItems = useMemo(
    () => [
      { label: 'XP', value: xp },
      { label: 'Streak', value: `${streak} days` },
      { label: 'Level', value: 'A1' },
    ],
    [xp, streak]
  );

  const achievementChips = useMemo(() => {
    const chips = [];
    if (streak >= 3) chips.push(`🔥 ${streak}-day streak`);
    if (xp >= 100) chips.push(`🎯 ${xp} XP earned`);
    if (previewItems.length) {
      const first = previewItems[0];
      const label = first?.prompt || first?.meaning || first?.word || 'New lesson';
      chips.push(`Next: ${label}`);
    }
    return chips.slice(0, 3);
  }, [streak, xp, previewItems]);

  return (
    <ScrollView
      contentContainerStyle={[layout.screen, responsive.isCompact && layout.screenCompact]}
      accessibilityLabel="Home screen with progress overview"
    >
      {syncStatus === 'syncing' && (
        <Text style={[typography.helper, { color: palette.accent }]}>Syncing progress…</Text>
      )}
      <Text style={typography.display} accessibilityRole="header">
        AmharicFlow
      </Text>
      <Text style={[typography.bodyMuted, spacingStyles.mtSm]}>
        Learn Amharic through culture, sound, and joyful streaks.
      </Text>

      {suppressedUnits > 0 && (
        <Text style={[typography.helper, spacingStyles.mtSm]}>
          Showing {filteredUnits.length} units tailored to you (hidden {suppressedUnits}).
        </Text>
      )}

      <View style={[layout.rowBetween, spacingStyles.mtLg]}>
        {statItems.map((item) => (
          <Stat key={item.label} label={item.label} value={item.value} />
        ))}
      </View>

      {achievementChips.length > 0 && (
        <View style={[{ flexDirection: 'row', flexWrap: 'wrap' }, spacingStyles.mtSm]}>
          {achievementChips.map((chip) => (
            <View key={chip} style={{ marginRight: spacing.sm, marginBottom: spacing.sm }}>
              <Chip active>{chip}</Chip>
            </View>
          ))}
        </View>
      )}

      <DSCard tone="highlight" style={spacingStyles.mtXl} accessibilityLabel="Today's path with upcoming steps">
        <Text style={typography.headline}>Today's Path</Text>
        <Text style={[typography.helper, spacingStyles.mtSm]}>
          Short steps keep learning light for younger learners. Tap a tile to peek ahead.
        </Text>
        <View style={[{ flexDirection: 'row', flexWrap: 'wrap' }, spacingStyles.mtMd]}>
          {status !== 'ready' && (
            <Text style={typography.helper}>Loading lessons…</Text>
          )}
          {status === 'ready' && previewItems.length === 0 && (
            <Text style={[typography.helper, { color: palette.warning }]}>
              Set or broaden your goals to preview upcoming activities.
            </Text>
          )}
          {status === 'ready' &&
            previewItems.map((item, index) => {
              const rawLabel = item.char || item.word || item.text || item.target || '—';
              const trimmed = rawLabel.replace(/\s+.*/, '');
              return (
                <Tile
                  key={item.id}
                  accessibilityLabel={`Step ${index + 1}. ${rawLabel}`}
                  locked={false}
                >
                  {trimmed}
                </Tile>
              );
            })}
        </View>

        <View style={[{ flexDirection: responsive.isCompact ? 'column' : 'row' }, spacingStyles.mtMd]}>
          <Button
            title="Continue Lesson"
            onPress={() => (continueRoute ? go('Lesson', continueRoute) : null)}
            locked={!continueRoute}
          />
          <Button
            title="Quick Tips"
            onPress={() => go('Learn')}
            variant="outline"
            style={responsive.isCompact ? spacingStyles.mtSm : spacingStyles.mlSm}
          />
        </View>
      </DSCard>
    </ScrollView>
  );
};


const CheckpointsScreen = () => {
  const { units, status } = React.useContext(ContentContext);
  const { checkpointProgress, updateCheckpointProgress, ensureUnlocked, awardXp, streak } = React.useContext(AppContext);
  const { typography, layout, spacingStyles, palette } = useDesignSystem();
  const responsive = useResponsiveScreen();
  const [activeUnitId, setActiveUnitId] = useState(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [selectedChoice, setSelectedChoice] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [summary, setSummary] = useState(null);
  const correctRef = useRef(0);

  useEffect(() => {
    if (units.length) ensureUnlocked(units[0].id);
  }, [units, ensureUnlocked]);

  const activeUnit = useMemo(() => units.find((u) => u.id === activeUnitId) || null, [units, activeUnitId]);
  const questions = useMemo(() => generateUnitQuestions(activeUnit), [activeUnit]);
  const currentQuestion = questions[questionIndex];
  const masteryThreshold = 80;

  const quizStyles = useMemo(
    () =>
      StyleSheet.create({
        option: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: palette.border,
          borderRadius: radii.md,
          padding: spacing.lg,
          marginBottom: spacing.sm,
          backgroundColor: palette.surface,
        },
        optionCorrect: {
          borderColor: palette.success,
          backgroundColor: 'rgba(22, 163, 74, 0.12)',
        },
        optionWrong: {
          borderColor: palette.danger,
          backgroundColor: 'rgba(220, 38, 38, 0.12)',
        },
      }),
    [palette]
  );

  const startQuiz = (unit) => {
    const generated = generateUnitQuestions(unit);
    if (!generated.length) {
      setSummary({
        unitId: unit.id,
        title: unit.title,
        percent: 0,
        passed: false,
        correct: 0,
        total: 0,
        message: 'Finish the lessons to unlock playful checkpoint questions.',
      });
      return;
    }
    setActiveUnitId(unit.id);
    setQuestionIndex(0);
    setCorrectCount(0);
    correctRef.current = 0;
    setSelectedChoice(null);
    setFeedback(null);
    setSummary(null);
  };

  const handleSelect = (choice) => {
    if (!currentQuestion || selectedChoice) return;
    const isCorrect = choice === currentQuestion.answer;
    setSelectedChoice(choice);
    setCorrectCount((count) => {
      const next = count + (isCorrect ? 1 : 0);
      correctRef.current = next;
      return next;
    });
    setFeedback(isCorrect ? 'Correct! Your mastery is climbing.' : `Almost! Correct answer: ${currentQuestion.answer}`);
  };

  const concludeQuiz = (unit, total) => {
    const percent = total ? Math.round((correctRef.current / total) * 100) : 0;
    const passed = percent >= masteryThreshold && total > 0;
    updateCheckpointProgress(unit.id, (current) => ({
      ...current,
      unlocked: true,
      mastered: passed ? true : current.mastered,
      lastScore: percent,
      lastAttemptAt: Date.now(),
      total,
    }));
    const streakBoost = Math.min(30, streak * 2);
    if (passed) {
      const xpReward = Math.round(80 * (1 + streakBoost / 100));
      awardXp(xpReward);
      const unitIndex = units.findIndex((u) => u.id === unit.id);
      const nextUnit = units[unitIndex + 1];
      if (nextUnit) ensureUnlocked(nextUnit.id);
    }
    const xpSummary = passed ? Math.round(80 * (1 + streakBoost / 100)) : 0;
    setSummary({
      unitId: unit.id,
      title: unit.title,
      percent,
      passed,
      correct: correctRef.current,
      total,
      message: passed
        ? `Mastery unlocked! +${xpSummary} XP with streak boost +${streakBoost}%`
        : 'Review the lessons and try again to unlock the next unit.',
    });
    setActiveUnitId(null);
    setQuestionIndex(0);
    setSelectedChoice(null);
    setFeedback(null);
    setCorrectCount(0);
    correctRef.current = 0;
  };

  const handleNext = () => {
    if (!activeUnit || !currentQuestion) return;
    const total = questions.length;
    const isLast = questionIndex >= total - 1;
    if (isLast) {
      concludeQuiz(activeUnit, total);
      return;
    }
    setQuestionIndex((idx) => idx + 1);
    setSelectedChoice(null);
    setFeedback(null);
  };

  const cancelQuiz = () => {
    setActiveUnitId(null);
    setSelectedChoice(null);
    setFeedback(null);
    setCorrectCount(0);
    correctRef.current = 0;
  };

  return (
    <ScrollView
      contentContainerStyle={[layout.screen, responsive.isCompact && layout.screenCompact]}
      accessibilityLabel="Checkpoints screen"
    >
      <Text style={typography.headline} accessibilityRole="header">
        Checkpoints & Quizzes
      </Text>
      <Text style={[typography.bodyMuted, spacingStyles.mtSm]}>
        Pass mastery quizzes to unlock new stories and celebrate progress.
      </Text>

      {summary && (
        <DSCard
          tone={summary.passed ? 'highlight' : 'muted'}
          style={spacingStyles.mtLg}
          accessibilityLabel={`Summary for ${summary.title}. Score ${summary.percent} percent.`}
        >
          <Text style={typography.title}>{summary.title}</Text>
          <Text style={[typography.body, spacingStyles.mtSm]}>
            Score {summary.percent}% ({summary.correct}/{summary.total || 0})
          </Text>
          <Text style={[typography.helper, spacingStyles.mtSm]}>{summary.message}</Text>
        </DSCard>
      )}

      {status !== 'ready' && (
        <Text style={[typography.helper, spacingStyles.mtLg]}>Loading checkpoints…</Text>
      )}

      {status === 'ready' && !activeUnit && (
        <View style={spacingStyles.mtLg}>
          {units.map((unit) => {
            const progress = checkpointProgress[unit.id] || {};
            const unlocked = !!progress.unlocked;
            const mastered = !!progress.mastered;
            const lastScore = progress.lastScore;
            const statusLabel = mastered
              ? 'Mastered'
              : unlocked
                ? lastScore != null
                  ? `Unlocked · Last score ${lastScore}%`
                  : 'Unlocked'
                : 'Locked · Clear prior checkpoint';
            return (
              <DSCard
                key={unit.id}
                tone={mastered ? 'highlight' : unlocked ? 'default' : 'muted'}
                style={spacingStyles.mtSm}
                accessibilityLabel={`${unit.title}. ${statusLabel}.`}
              >
                <Text style={typography.title}>{unit.title}</Text>
                <Text style={[typography.helper, spacingStyles.mtSm]}>{unit.description}</Text>
                <Text style={[typography.caption, spacingStyles.mtSm, { color: palette.accent }]}>{statusLabel}</Text>
                <Button
                  title={mastered ? 'Review Mastery' : unlocked ? 'Start Checkpoint' : 'Locked'}
                  onPress={() => (unlocked ? startQuiz(unit) : null)}
                  locked={!unlocked}
                  style={spacingStyles.mtSm}
                />
              </DSCard>
            );
          })}
        </View>
      )}

      {activeUnit && (
        <DSCard
          style={spacingStyles.mtLg}
          accessibilityLabel={`${activeUnit.title} checkpoint question ${questionIndex + 1} of ${questions.length}`}
        >
          <Text style={typography.title}>{activeUnit.title}</Text>
          <Text style={[typography.helper, spacingStyles.mtSm]}>
            Question {questionIndex + 1} of {questions.length}
          </Text>

          {currentQuestion && (
            <View style={spacingStyles.mtMd}>
              <Text style={[typography.bodyStrong, { fontSize: typography.bodyStrong.fontSize + 2 }]}>
                {currentQuestion.prompt}
              </Text>
              {currentQuestion.helper && (
                <Text style={[typography.helper, spacingStyles.mtSm]}>{currentQuestion.helper}</Text>
              )}
              <View style={spacingStyles.mtMd}>
                {currentQuestion.choices.map((choice) => {
                  const isCorrectChoice = choice === currentQuestion.answer;
                  const isSelected = choice === selectedChoice;
                  return (
                    <TouchableOpacity
                      key={choice}
                      onPress={() => handleSelect(choice)}
                      disabled={!!selectedChoice}
                      style={[
                        quizStyles.option,
                        selectedChoice && isCorrectChoice && quizStyles.optionCorrect,
                        selectedChoice && isSelected && !isCorrectChoice && quizStyles.optionWrong,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !!selectedChoice, selected: isSelected }}
                      accessibilityLabel={`${choice}${isCorrectChoice ? ' correct answer' : ''}`}
                    >
                      <Text style={typography.body}>{choice}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {feedback && <Text style={[typography.helper, spacingStyles.mtSm]}>{feedback}</Text>}

          <View style={[{ flexDirection: responsive.isCompact ? 'column' : 'row' }, spacingStyles.mtLg]}>
            <Button
              title={questionIndex >= questions.length - 1 ? 'Finish' : 'Next'}
              onPress={handleNext}
              locked={!selectedChoice}
            />
            <Button
              title="Stop"
              onPress={cancelQuiz}
              variant="outline"
              style={responsive.isCompact ? spacingStyles.mtSm : spacingStyles.mlSm}
            />
          </View>
        </DSCard>
      )}
    </ScrollView>
  );
};

const LearnScreen = ({ go }) => {
  const { units, status } = React.useContext(ContentContext);
  const { checkpointProgress, ensureUnlocked, profile } = React.useContext(AppContext);
  const [page, setPage] = useState(0);
  const unitsPerPage = 3;
  useEffect(() => { setPage(0); }, [units.length]);
  const { typography, spacingStyles, palette } = useDesignSystem();

  useEffect(() => {
    if (units.length) {
      ensureUnlocked(units[0].id);
    }
  }, [units, ensureUnlocked]);

  const filteredUnits = useMemo(() => {
    if (status !== 'ready') return units;
    const matched = filterUnitsForProfile(units, profile);
    return matched.length ? matched : units;
  }, [units, profile, status]);

  useEffect(() => { setPage(0); }, [filteredUnits.length]);

  const suppressedUnits = status === 'ready' ? Math.max(0, units.length - filteredUnits.length) : 0;

  const totalPages = Math.max(1, Math.ceil((filteredUnits.length || 1) / unitsPerPage));
  const start = page * unitsPerPage;
  const visibleUnits = filteredUnits.slice(start, start + unitsPerPage);

  return (
    <SafeAreaView style={styles.containerPad}>
      <Text style={styles.h2}>Units</Text>
      {status !== 'ready' && (
        <Text style={[typography.helper, spacingStyles.mtMd]}>Loading course content…</Text>
      )}
      {status === 'ready' && suppressedUnits > 0 && (
        <Text style={[typography.helper, spacingStyles.mtSm]}>
          Filtered out {suppressedUnits} unit{suppressedUnits === 1 ? '' : 's'} not matched to your profile.
        </Text>
      )}
      {status === 'ready' && (
        <>
          <FlatList
            data={visibleUnits}
            keyExtractor={(u) => u.id}
            renderItem={({ item }) => {
              const progress = checkpointProgress[item.id] || {};
              const unlocked = !!progress.unlocked;
              const mastered = progress.mastered;
              const statusLabel = mastered ? 'Mastered' : unlocked ? 'Unlocked' : 'Locked – pass checkpoint';
              const lessonsForProfile = filterLessonsForProfile(item.lessons || [], profile);
              const lessonsToShow = lessonsForProfile;
              const hiddenLessons = (item.lessons?.length || 0) - lessonsForProfile.length;
              return (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={[typography.helper, spacingStyles.mbSm]}>{item.description}</Text>
                  <Text style={[typography.helper, spacingStyles.mbSm]}>
                    {item.metadata?.cefr || '—'} · {item.metadata?.difficulty || '—'} · ages {item.metadata?.ageRange || '—'}
                  </Text>
                  <Text
                    style={[
                      typography.bodyStrong,
                      spacingStyles.mbSm,
                      { color: unlocked ? palette.success : palette.danger },
                    ]}
                  >
                    {statusLabel}
                  </Text>
                  {hiddenLessons > 0 && (
                    <Text style={[typography.helper, spacingStyles.mbSm, { color: palette.warning }]}>
                      {hiddenLessons} lesson{hiddenLessons === 1 ? '' : 's'} hidden for this profile. Adjust goals to see everything.
                    </Text>
                  )}
                  {lessonsToShow.length === 0 && (
                    <Text style={typography.helper}>
                      No lessons unlocked for this profile yet. Update your profile to explore more here.
                    </Text>
                  )}
                  {lessonsToShow.map((lesson) => (
                    <View key={lesson.id} style={styles.lessonRow}>
                      <Text style={{ flex: 1 }}>{lesson.title}</Text>
                      <Button
                        title={unlocked ? 'Start' : 'Locked'}
                        onPress={() => go('Lesson', { unitId: item.id, lessonId: lesson.id })}
                        locked={!unlocked}
                      />
                    </View>
                  ))}
                </View>
              );
            }}
          />
                  <View style={[styles.rowBetween, spacingStyles.mtLg]}>
                    <Button
                      title="Prev"
                      variant="outline"
                      disabled={page === 0}
                      onPress={() => setPage((p) => Math.max(0, p - 1))}
                    />
                    <Text style={typography.helper}>Page {page + 1} of {totalPages}</Text>
                    <Button
                      title="Next"
                      variant="outline"
              disabled={page >= totalPages - 1}
              onPress={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            />
          </View>
        </>
      )}
    </SafeAreaView>
  );
};

const LessonScreen = ({ route }) => {
  const { unitId, lessonId } = route || {};
  const { awardXp, addToReview, profile, performance } = React.useContext(AppContext);
  const { units, status } = React.useContext(ContentContext);
  const { typography, spacingStyles, palette } = useDesignSystem();

  const unit = units.find((u) => u.id === unitId) || units[0];
  const lessons = unit?.lessons || [];
  const filteredLessons = useMemo(() => filterLessonsForProfile(lessons, profile), [lessons, profile]);
  const hasLessonsForProfile = filteredLessons.length > 0;
  const [lessonIndex, setLessonIndex] = useState(0);

  useEffect(() => {
    if (!hasLessonsForProfile) return;
    const idx = filteredLessons.findIndex((l) => l.id === lessonId);
    setLessonIndex(idx >= 0 ? idx : 0);
  }, [filteredLessons, lessonId, unit?.id, hasLessonsForProfile]);

  useEffect(() => {
    if (!hasLessonsForProfile) return;
    if (lessonIndex >= filteredLessons.length) {
      setLessonIndex(0);
    }
  }, [filteredLessons.length, lessonIndex, hasLessonsForProfile]);

  const lesson = hasLessonsForProfile ? filteredLessons[lessonIndex] : null;
  const baseItems = lesson?.items || [];
  const items = useMemo(() => adaptLessonItems(baseItems, profile, performance), [baseItems, profile, performance]);

  const [index, setIndex] = useState(0);
  useEffect(() => { setIndex(0); }, [lessonIndex, unit?.id, items.length]);
  const item = items[index];

  const [soundState, setSoundState] = useState('idle');
  const [soundError, setSoundError] = useState(null);
  const playbackRef = useRef(null);
  const resolvedAudioSource = useMemo(() => {
    if (!item?.audio) return null;
    if (item.audio.require) return item.audio.require;
    if (item.audio.uri) return { uri: item.audio.uri };
    return null;
  }, [item]);
  const hasAudio = !!resolvedAudioSource;
  const audioButtonLabel = soundState === 'loading'
    ? 'Loading audio…'
    : soundState === 'playing'
      ? 'Playing…'
      : soundState === 'finished'
        ? 'Replay audio'
        : 'Play audio';

  const cleanupSound = useCallback(async () => {
    if (playbackRef.current) {
      try { await playbackRef.current.stopAsync(); } catch (_) {}
      try { await playbackRef.current.unloadAsync(); } catch (_) {}
      playbackRef.current = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setSoundError(null);
      await cleanupSound();
      if (!resolvedAudioSource) {
        setSoundState('idle');
        return;
      }
      setSoundState('loading');
      try {
        const { sound } = await Audio.Sound.createAsync(resolvedAudioSource, { shouldPlay: false });
        if (cancelled) {
          await sound.unloadAsync();
          return;
        }
        playbackRef.current = sound;
        sound.setOnPlaybackStatusUpdate((status) => {
          if (!status.isLoaded) {
            setSoundState('error');
            setSoundError(new Error(status.error || 'Audio not loaded'));
            return;
          }
          if (status.isBuffering) {
            setSoundState('loading');
          } else if (status.isPlaying) {
            setSoundState('playing');
          } else if (status.didJustFinish) {
            setSoundState('finished');
          } else {
            setSoundState('ready');
          }
        });
        setSoundState('ready');
      } catch (err) {
        if (!cancelled) {
          console.warn('Failed to load audio', err);
          setSoundState('error');
          setSoundError(err);
        }
      }
    })();
    return () => {
      cancelled = true;
      cleanupSound();
    };
  }, [cleanupSound, resolvedAudioSource]);

  const handlePlayAudio = useCallback(async () => {
    if (!playbackRef.current) return;
    try {
      setSoundState('loading');
      await playbackRef.current.replayAsync();
    } catch (err) {
      console.warn('Failed to play audio', err);
      setSoundError(err);
      setSoundState('error');
    }
  }, []);

  // ---- Build-the-word state (only used when item.type === 'build') ----
  const [picked, setPicked] = useState([]);          // the characters chosen in order
  const [usedIdx, setUsedIdx] = useState(new Set()); // indexes of item.pieces already chosen

  useEffect(() => {
    // Reset build state whenever the item changes
    setPicked([]);
    setUsedIdx(new Set());
  }, [index, lessonIndex, unit?.id, items]);

  if (status !== 'ready') {
    return (
      <SafeAreaView style={styles.containerPad}>
        <Text style={styles.h2}>Lesson</Text>
        <Text style={[typography.helper, spacingStyles.mtMd]}>Loading lesson data…</Text>
      </SafeAreaView>
    );
  }

  const noLessonsForProfile = filteredLessons.length === 0;

  if (!unit || !lesson) {
    return (
      <SafeAreaView style={styles.containerPad}>
        <Text style={styles.h2}>Lesson</Text>
        <Text style={[typography.helper, spacingStyles.mtMd]}>
          {noLessonsForProfile
            ? 'All lessons in this unit are tuned for other learner profiles. Update your learning profile to unlock them.'
            : 'No lesson selected. Choose one from Learn.'}
        </Text>
      </SafeAreaView>
    );
  }

  const lessonScaffolding = useMemo(() => getLessonScaffoldingText(lesson, profile), [lesson, profile]);
  const itemScaffolding = useMemo(() => getItemScaffoldingText(item, profile), [item, profile]);
  const scaffoldingColor = profile?.ageRange === 'kid'
    ? palette.warning
    : profile?.ageRange === 'teen'
      ? palette.accent
      : palette.primary;

  const next = () => {
    if (!hasLessonsForProfile) {
      Alert.alert('No lessons yet', 'Update your learning profile to unlock activities in this unit.');
      return;
    }
    if (!items.length) {
      Alert.alert('More practice coming soon', 'Adjust your goals or proficiency for additional activities.');
      return;
    }
    if (index < items.length - 1) {
      setIndex(index + 1);
    } else if (lessonIndex < filteredLessons.length - 1) {
      const nextLesson = lessonIndex + 1;
      setLessonIndex(nextLesson);
      setIndex(0);
      Alert.alert('Lesson complete', 'Moving to the next lesson.');
      analytics.track('lesson_progressed', { unitId: unit?.id, lessonId: lesson?.id, nextLesson: filteredLessons[nextLesson]?.id });
    } else {
      Alert.alert('Lesson complete', 'Nice! +30 XP');
      analytics.track('lesson_completed', { unitId: unit?.id, lessonId: lesson?.id, reward: 30 });
      awardXp(30, { context: 'lesson_complete', unitId: unit?.id, lessonId: lesson?.id });
    }
  };

  const onCorrect = () => {
    awardXp(10, { context: 'lesson_item', unitId: unit?.id, lessonId: lesson?.id, itemId: item?.id || index });
    if (item) {
      const reviewMeta = {
        prompt: item.prompt,
        answer: item.answer || item.target || item.word || item.meaning,
        unitId: unit?.id,
        lessonId: lesson?.id,
        lessonTitle: lesson?.title,
        type: item.type,
        choices: item.choices,
        recommended: item.recommended,
        scaffolding: item.scaffolding,
        profileAgeRange: profile?.ageRange,
        proficiency: profile?.proficiency,
      };
      if (item.type === 'choice' || item.type === 'build') {
        addToReview(item.id || `${unit.id}:${lesson.id}:${index}`, reviewMeta);
      }
    }
    next();
  };

  // ----- Build item handlers -----
  const onPickPiece = (char, pieceIdx) => {
    if (usedIdx.has(pieceIdx)) return; // do not allow double-use
    const nextPicked = [...picked, char];
    const nextUsed = new Set(usedIdx);
    nextUsed.add(pieceIdx);

    setPicked(nextPicked);
    setUsedIdx(nextUsed);
  };

  const onUndo = () => {
    if (!picked.length) return;
    const lastChar = picked[picked.length - 1];

    // Remove the most recent used index corresponding to lastChar.
    // Since pieces can repeat in future, roll back by scanning from end.
    const arrUsed = Array.from(usedIdx);
    for (let i = arrUsed.length - 1; i >= 0; i--) {
      const idx = arrUsed[i];
      if (item.pieces[idx] === lastChar) {
        const newUsed = new Set(usedIdx);
        newUsed.delete(idx);
        setUsedIdx(newUsed);
        break;
      }
    }
    setPicked(p => p.slice(0, -1));
  };

  const onReset = () => {
    setPicked([]);
    setUsedIdx(new Set());
  };

  const expectedBuildLength = useMemo(() => {
    if (item?.type !== 'build') return 0;
    const fromTarget = normalizedBuildLength(item?.target || '');
    if (fromTarget) return fromTarget;
    const pieceSource = Array.isArray(item?.requiredPieces) && item.requiredPieces.length
      ? item.requiredPieces
      : item?.pieces;
    if (Array.isArray(pieceSource) && pieceSource.length) {
      return normalizedBuildLength(pieceSource.join(''));
    }
    return 0;
  }, [item?.type, item?.target, item?.pieces, item?.requiredPieces]);

  const pickedBuildLength = useMemo(() => {
    if (item?.type !== 'build') return 0;
    return normalizedBuildLength(picked.join(''));
  }, [item?.type, picked]);

  const canSubmit = item?.type === 'build'
    ? expectedBuildLength > 0 && pickedBuildLength === expectedBuildLength
    : false;

  const remainingPieces = Math.max(expectedBuildLength - pickedBuildLength, 0);
  const buildButtonTitle = canSubmit
    ? 'Submit'
    : expectedBuildLength > 0
      ? `Pick ${remainingPieces} more`
      : 'Pick pieces';

  const handleSubmitBuild = () => {
    if (!canSubmit) return;
    if (isExactBuild(item.target, picked)) {
      onCorrect();
    } else {
      Alert.alert('Not quite', 'Wrong order. Try again.');
      onReset();
    }
  };

  // ---------------- UI ----------------
  return (
    <SafeAreaView style={styles.containerPad}>
      <Text style={styles.h2}>{unit.title}</Text>
      <View style={[styles.rowBetween, { marginTop: 8, alignItems: 'center' }]}>
        <Button
          title="Prev Lesson"
          variant="outline"
          disabled={lessonIndex === 0 || !hasLessonsForProfile}
          onPress={() => {
            if (lessonIndex === 0 || !hasLessonsForProfile) return;
            setLessonIndex((idx) => Math.max(0, idx - 1));
            setIndex(0);
          }}
        />
        <Text style={{ flex: 1, textAlign: 'center', fontWeight: '600' }}>{lesson?.title || 'No lesson available'}</Text>
        <Button
          title="Next Lesson"
          variant="outline"
          disabled={!hasLessonsForProfile || lessonIndex >= filteredLessons.length - 1}
          onPress={() => {
            if (!hasLessonsForProfile || lessonIndex >= filteredLessons.length - 1) return;
            setLessonIndex((idx) => Math.min(filteredLessons.length - 1, idx + 1));
            setIndex(0);
          }}
        />
      </View>

      <View style={styles.lessonBox}>
        {lessonScaffolding && (
          <Text style={[typography.helper, spacingStyles.mbSm, { color: scaffoldingColor }]}>{lessonScaffolding}</Text>
        )}
        {!items.length && (
          <Text style={typography.helper}>
            This lesson has no activities for the current profile. Update your goals or proficiency to unlock more practice.
          </Text>
        )}
        {/* LEARN */}
        {item?.type === 'learn' && (
          <View style={{ alignItems: 'center' }}>
            {item.char && <Text style={{ fontSize: 64, marginBottom: 8 }}>{item.char}</Text>}
            {item.word && <Text style={{ fontSize: 48, marginBottom: 8 }}>{item.word}</Text>}
            <Text style={[typography.body, spacingStyles.mtSm]}>
              {item.latin}{item.meaning ? ` · ${item.meaning}` : ''}
            </Text>
            {itemScaffolding && (
              <Text style={[typography.helper, spacingStyles.mtSm, { color: scaffoldingColor, textAlign: 'center' }]}>{itemScaffolding}</Text>
            )}
            {hasAudio && (
              <View style={styles.audioBlock}>
                <Button
                  title={audioButtonLabel}
                  onPress={handlePlayAudio}
                  disabled={soundState === 'loading' || soundState === 'playing'}
                />
                {soundState === 'loading' && <ActivityIndicator style={{ marginTop: 8 }} />}
                {soundState === 'error' && soundError && (
                  <Text style={styles.audioError}>Audio unavailable: {soundError.message}</Text>
                )}
                {item.audio?.label && (
                  <Text style={styles.audioCaption}>{item.audio.label}</Text>
                )}
              </View>
            )}
            <Button title="Continue" onPress={next} style={spacingStyles.mtMd} />
          </View>
        )}

        {/* CHOICE */}
        {item?.type === 'choice' && (
          <View>
            <Text style={{ fontSize: 18, marginBottom: spacing.lg }}>{item.prompt}</Text>
            {itemScaffolding && (
              <Text style={[typography.helper, spacingStyles.mbSm, { color: scaffoldingColor }]}>{itemScaffolding}</Text>
            )}
            <View style={styles.gridWrap}>
              {item.choices.map((c, i) => (
                <Tile
                  key={i}
                  onPress={() => (c === item.answer ? onCorrect() : Alert.alert('Try again'))}
                >
                  {c}
                </Tile>
              ))}
            </View>
          </View>
        )}

        {/* BUILD (order-sensitive) */}
        {item?.type === 'build' && (
          <View>
            <Text style={{ fontSize: 18, marginBottom: spacing.sm }}>Build: {item.target}</Text>
            {itemScaffolding && (
              <Text style={[typography.helper, spacingStyles.mbSm, { color: scaffoldingColor }]}>{itemScaffolding}</Text>
            )}

            {/* Selected preview */}
            <View style={[styles.card, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
              <Text style={{ fontSize: 20 }}>
                {picked.length ? picked.join('') : '—'}
              </Text>
              <View style={{ flexDirection: 'row' }}>
                <Button title="Undo" variant="outline" onPress={onUndo} />
                <View style={{ width: 8 }} />
                <Button title="Reset" variant="outline" onPress={onReset} />
              </View>
            </View>

            {/* Available pieces */}
            <Text style={[typography.helper, spacingStyles.mtMd]}>Tap letters in order</Text>
            <View style={styles.gridWrap}>
              {item.pieces.map((c, i) => {
                const pickedAlready = usedIdx.has(i);
                return (
                  <TouchableOpacity
                    key={i}
                    onPress={() => onPickPiece(c, i)}
                    disabled={pickedAlready}
                    style={[
                      styles.tile,
                      pickedAlready && { opacity: 0.5, borderWidth: 2, borderColor: palette.border },
                    ]}
                  >
                    <Text style={styles.tileText}>{c}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Submit only when the length matches the target */}
            <Button
              title={buildButtonTitle}
              onPress={handleSubmitBuild}
              variant={canSubmit ? 'solid' : 'outline'}
              style={spacingStyles.mtSm}
            />
          </View>
        )}
      </View>

      <Text style={[typography.helper, { textAlign: 'center' }]}>
        Item {items.length ? index + 1 : 0} / {items.length} · Lesson {filteredLessons.length ? lessonIndex + 1 : 0} / {filteredLessons.length}
      </Text>
    </SafeAreaView>
  );
};


const ReviewScreen = () => {
  const { reviewCards, recordReviewQuality, reviewStats, streak, performance, profile } = React.useContext(AppContext);
  const { units } = React.useContext(ContentContext);
  const [showAnswer, setShowAnswer] = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const { typography, spacingStyles, palette } = useDesignSystem();

  const now = Date.now();
  const cards = useMemo(() => {
    return Object.values(reviewCards || {}).sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
  }, [reviewCards]);

  const dueCards = useMemo(() => cards.filter((c) => (c.dueAt || 0) <= now), [cards, now]);
  const activeCard = dueCards[0] || null;

  const itemIndex = useMemo(() => {
    const index = new Map();
    (units || []).forEach((unit) => {
      (unit.lessons || []).forEach((lesson) => {
        (lesson.items || []).forEach((item, idx) => {
          const key = item.id || `${unit.id}:${lesson.id}:${idx}`;
          index.set(key, { unit, lesson, item });
        });
      });
    });
    return index;
  }, [units]);

  const resolvedContent = activeCard ? itemIndex.get(activeCard.id) : null;
  const activeItem = resolvedContent?.item;

  const prompt = activeCard?.meta?.prompt
    || activeItem?.prompt
    || activeItem?.question
    || activeItem?.word
    || 'Review prompt';

  const answer = activeCard?.meta?.answer
    || activeItem?.answer
    || activeItem?.target
    || activeItem?.word
    || activeItem?.meaning
    || '';

  const choices = activeCard?.meta?.choices || activeItem?.choices;

  const todayKey = new Date().toISOString().slice(0, 10);
  const todayStats = reviewStats[todayKey] || { reviews: 0, passes: 0, fails: 0 };
  const nextCard = cards.find((c) => (c.dueAt || 0) > now);
  const reminderText = nextCard ? formatRelative(nextCard.dueAt - now) : null;
  const streakBoost = Math.min(30, streak * 2);
  const accuracyPercent = performance?.rollingAccuracy != null ? Math.round(performance.rollingAccuracy * 100) : null;
  const frequencyDescriptor = performance?.recommendedFrequency === 'intensive'
    ? 'Intensive — plan shorter gaps until accuracy rebounds.'
    : performance?.recommendedFrequency === 'light'
      ? 'Light — stretch intervals thanks to strong accuracy.'
      : 'Standard — keep a steady rhythm.';
  const encouragement = profile?.ageRange === 'kid'
    ? 'Keep practicing in short bursts and celebrate every win!'
    : profile?.ageRange === 'teen'
      ? 'Stay consistent and challenge yourself with harder cards when ready.'
      : 'Maintain a sustainable cadence and lean into grammar notes for tricky items.';

  const handleReveal = () => setShowAnswer(true);

  const handleQuality = (value) => {
    if (!activeCard) {
      Alert.alert('No cards due', 'All reviews are caught up.');
      return;
    }
    const updated = recordReviewQuality(activeCard.id, value);
    const delay = updated ? updated.dueAt - Date.now() : 0;
    const message = value < 3
      ? `We scheduled a quick retry in ${formatRelative(delay)}.`
      : `Next review in ${formatRelative(delay)}.`;
    setLastResult({
      id: activeCard.id,
      quality: value,
      message,
    });
    setShowAnswer(false);
  };

  return (
    <SafeAreaView style={styles.containerPad}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <Text style={styles.h2}>Smart Review</Text>
        <Text style={styles.sub}>
          Due now: {dueCards.length} · Scheduled later: {cards.length - dueCards.length}
        </Text>
        <Text style={[typography.helper, spacingStyles.mtSm]}>
          Today: {todayStats.reviews} reviews ({todayStats.passes} passes · {todayStats.fails} retries)
        </Text>
        <Text style={[typography.helper, spacingStyles.mtSm, { color: palette.primary }]}>
          {streak > 0 ? `Streak ${streak} day${streak === 1 ? '' : 's'} · XP boost +${streakBoost}%` : 'Build a streak to boost XP'}
        </Text>
        <Text style={[typography.body, spacingStyles.mtSm]}>
          {accuracyPercent != null ? `Rolling accuracy ${accuracyPercent}% · ${frequencyDescriptor}` : frequencyDescriptor}
        </Text>
        <Text style={[typography.helper, spacingStyles.mtSm]}>{encouragement}</Text>
        {reminderText && (
          <Text style={[typography.helper, spacingStyles.mtSm, { color: palette.success }]}>
            Next reminder in {reminderText}
          </Text>
        )}
        {lastResult && (
          <DSCard tone="highlight" style={spacingStyles.mtSm} accessibilityLabel={`Logged review quality ${lastResult.quality}`}>
            <Text style={[typography.bodyStrong, { color: palette.success }]}>Logged quality {lastResult.quality}</Text>
            <Text style={[typography.helper, spacingStyles.mtSm, { color: palette.success }]}>{lastResult.message}</Text>
          </DSCard>
        )}

        {!activeCard && (
          <DSCard tone="muted" style={spacingStyles.mtLg} accessibilityLabel="No review cards due">
            <Text style={typography.bodyStrong}>You're all caught up!</Text>
            <Text style={[typography.helper, spacingStyles.mtSm]}>
              Check back later for new reviews or unlock more lessons to queue fresh cards.
            </Text>
          </DSCard>
        )}

        {activeCard && (
          <DSCard style={spacingStyles.mtLg} accessibilityLabel={`Review prompt ${prompt}`}>
            <Text style={styles.cardTitle}>Prompt</Text>
            <Text style={{ fontSize: 18 }}>{prompt}</Text>
            {choices && (
              <View style={spacingStyles.mtMd}>
                <Text style={[typography.helper, spacingStyles.mbSm]}>Choices</Text>
                {choices.map((choice, idx) => (
                  <Text key={idx} style={{ paddingVertical: 2, color: palette.text }}>• {choice}</Text>
                ))}
              </View>
            )}
            {showAnswer ? (
              <View style={spacingStyles.mtMd}>
                <Text style={[typography.bodyStrong, { color: palette.success }]}>Answer</Text>
                <Text style={{ marginTop: 4, fontSize: 18 }}>{answer || 'Reflect on your answer.'}</Text>
              </View>
            ) : (
              <Button title="Reveal answer" onPress={handleReveal} style={spacingStyles.mtMd} />
            )}

            <Text style={[typography.helper, spacingStyles.mtLg]}>How well did you recall it?</Text>
            <View style={styles.ratingRow}>
              {QUALITY_SCALE.map((opt) => {
                const isActive = opt.value === activeCard.lastQuality;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    onPress={() => handleQuality(opt.value)}
                    style={[styles.ratingChip, isActive && styles.ratingChipActive]}
                  >
                    <Text style={[styles.ratingChipText, isActive && styles.ratingChipTextActive]}>{opt.label}</Text>
                    <Text style={{ fontSize: 10, color: isActive ? palette.surface : palette.textSubtle }}>{opt.helper}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </DSCard>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};


const SpeakScreen = () => {
  const { premium } = React.useContext(AppContext);
  const [status, setStatus] = useState('idle');
  const [uri, setUri] = useState(null);
  const [error, setError] = useState(null);
  const [waveform, setWaveform] = useState([]);
  const [score, setScore] = useState(null);
  const [playbackState, setPlaybackState] = useState('idle');
  const recordingRef = useRef(null);
  const playbackRef = useRef(null);
  const { typography, spacingStyles, palette } = useDesignSystem();

  const cleanupPlayback = useCallback(async () => {
    if (playbackRef.current) {
      try { await playbackRef.current.stopAsync(); } catch (_) {}
      try { await playbackRef.current.unloadAsync(); } catch (_) {}
      playbackRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (recordingRef.current) {
        recordingRef.current.stopAndUnloadAsync().catch(() => {});
      }
      cleanupPlayback();
    };
  }, [cleanupPlayback]);

  const startRec = useCallback(async () => {
    if (!premium) {
      Alert.alert('Premium required', 'Speaking Coach is a premium feature.');
      return;
    }

    try {
      setError(null);
      setScore(null);
      setWaveform([]);
      await cleanupPlayback();
      setPlaybackState('idle');
      setUri(null);
      setStatus('requesting');

      const permission = await Audio.requestPermissionsAsync();
      if (permission.status !== 'granted') {
        setStatus('idle');
        Alert.alert('Microphone needed', 'Enable microphone access to practice speaking.');
        return;
      }

      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        interruptionModeIOS: Audio.INTERRUPTION_MODE_IOS_DO_NOT_MIX,
        interruptionModeAndroid: Audio.INTERRUPTION_MODE_ANDROID_DO_NOT_MIX,
        shouldDuckAndroid: true,
        staysActiveInBackground: false,
      });

      const preset = Audio.RecordingOptionsPresets.HIGH_QUALITY;
      const recordingOptions = {
        ...preset,
        android: {
          ...(preset.android || {}),
          meteringEnabled: true,
        },
        ios: {
          ...(preset.ios || {}),
          meteringEnabled: true,
        },
        web: {
          ...(preset.web || {}),
        },
      };

      const { recording } = await Audio.Recording.createAsync(
        recordingOptions,
        (statusUpdate) => {
          if (statusUpdate.metering != null) {
            setWaveform((prev) => {
              const next = [...prev.slice(-40), statusUpdate.metering];
              return next;
            });
          }
        },
        120
      );

      recordingRef.current = recording;
      setStatus('recording');
    } catch (err) {
      console.error('startRec error', err);
      setError(err);
      setStatus('error');
      Alert.alert('Recording error', err.message || 'Unable to start recording.');
    }
  }, [cleanupPlayback, premium]);

  const stopRec = useCallback(async () => {
    const recording = recordingRef.current;
    if (!recording) return;

    try {
      setStatus('processing');
      await recording.stopAndUnloadAsync();
      const newUri = recording.getURI();
      recordingRef.current = null;
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
      });
      setUri(newUri);
      setStatus('uploading');
      const result = await scorePronunciation(newUri, SPEAK_TARGET);
      setScore(result);
      setStatus('scored');
    } catch (err) {
      console.error('stopRec error', err);
      setError(err);
      setStatus('error');
      Alert.alert('Processing error', err.message || 'Unable to complete recording.');
    }
  }, []);

  const playRecording = useCallback(async () => {
    if (!uri) return;
    try {
      setPlaybackState('loading');
      if (!playbackRef.current) {
        const { sound } = await Audio.Sound.createAsync({ uri });
        playbackRef.current = sound;
        sound.setOnPlaybackStatusUpdate((statusUpdate) => {
          if (!statusUpdate.isLoaded) {
            setPlaybackState('error');
            return;
          }
          if (statusUpdate.isBuffering) {
            setPlaybackState('loading');
          } else if (statusUpdate.isPlaying) {
            setPlaybackState('playing');
          } else if (statusUpdate.didJustFinish) {
            setPlaybackState('finished');
          } else {
            setPlaybackState('ready');
          }
        });
      }
      await playbackRef.current.replayAsync();
    } catch (err) {
      console.error('playRecording error', err);
      setPlaybackState('error');
      setError(err);
    }
  }, [uri]);

  const isRecording = status === 'recording';
  const isBusy = status === 'requesting' || status === 'processing' || status === 'uploading';
  const startLabel = status === 'uploading' ? 'Uploading…'
    : status === 'processing' ? 'Processing…'
      : status === 'requesting' ? 'Preparing…'
        : 'Start recording';
  const playbackLabel = playbackState === 'loading' ? 'Loading…'
    : playbackState === 'playing' ? 'Playing…'
      : 'Replay attempt';
  const rawScore = score?.score ?? score?.overallScore ?? score?.overall ?? null;
  const displayScore = rawScore != null
    ? (rawScore <= 1 ? Math.round(rawScore * 100) : Math.round(rawScore))
    : null;

  return (
    <SafeAreaView style={styles.containerPad}>
      <Text style={styles.h2}>Speak: {SPEAK_TARGET.script} ({SPEAK_TARGET.transliteration})</Text>
      <Text style={styles.sub}>Repeat after the native speaker and get pronunciation tips.</Text>

      <View style={styles.rowLeft}>
        {!isRecording && (
          <Button
            title={startLabel}
            onPress={startRec}
            disabled={isBusy || !premium}
          />
        )}
        {isRecording && (
          <Button title="Stop" onPress={stopRec} />
        )}
      </View>

      {!premium && (
        <Text style={styles.premiumNotice}>Upgrade to Premium to unlock Speaking Coach.</Text>
      )}

      {isRecording && waveform.length > 0 && (
        <View style={styles.waveform}>
          {waveform.map((value, idx) => {
            const height = Math.max(6, 70 + value);
            return <View key={idx} style={[styles.waveformBar, { height }]} />;
          })}
        </View>
      )}

      {status === 'uploading' && (
        <DSCard style={spacingStyles.mtMd} accessibilityLabel="Uploading recording for scoring">
          <Text style={typography.bodyStrong}>Uploading recording securely…</Text>
          <Text style={[typography.helper, spacingStyles.mtSm]}>
            Scoring your pronunciation with the cloud coach.
          </Text>
        </DSCard>
      )}

      {uri && (
        <View style={[styles.rowLeft, spacingStyles.mtLg]}> 
          <Button
            title={playbackLabel}
            onPress={playRecording}
            disabled={playbackState === 'loading' || playbackState === 'playing'}
          />
          <Button
            title="Try again"
            variant="outline"
            onPress={startRec}
            disabled={isRecording || isBusy || !premium}
            style={spacingStyles.mlSm}
          />
        </View>
      )}

      {displayScore != null && (
        <DSCard style={spacingStyles.mtXl} accessibilityLabel={`Speaking score ${displayScore} out of 100`}>
          <Text style={[typography.bodyStrong, { fontSize: typography.bodyStrong.fontSize + 2 }]}>Score: {displayScore}/100</Text>
          {score?.transcript && (
            <Text style={[typography.helper, spacingStyles.mtSm]}>Model heard: {score.transcript}</Text>
          )}
          <Text style={[typography.bodyStrong, spacingStyles.mtLg]}>Phoneme feedback</Text>
          {Array.isArray(score?.phonemes) && score.phonemes.map((p, idx) => {
            const accuracyValue = p.accuracy ?? 0;
            const percent = accuracyValue <= 1 ? Math.round(accuracyValue * 100) : Math.round(accuracyValue);
            return (
              <View key={idx} style={styles.phonemeRow}>
                <Text style={styles.phonemeSymbol}>{p.symbol}</Text>
                <Text style={styles.phonemeAccuracy}>{percent}%</Text>
                <Text style={styles.phonemeTip}>{p.tip}</Text>
              </View>
            );
          })}
        </DSCard>
      )}

      {error && (
        <Text style={[typography.helper, spacingStyles.mtLg, { color: palette.danger }]}>{error.message}</Text>
      )}
    </SafeAreaView>
  );
};

const AGE_OPTIONS = [
  { value: 'kid', label: AGE_GROUP_RULES.kid.label, helper: 'Playful path with games and songs.' },
  { value: 'teen', label: AGE_GROUP_RULES.teen.label, helper: 'Balanced challenges with real-life chats.' },
  { value: 'adult', label: AGE_GROUP_RULES.adult.label, helper: 'Focus on grammar, culture, and fluency.' },
];

const GOAL_OPTIONS = [
  { value: 'alphabet', label: 'Master the Fidel', helper: 'Learn to read and write the Amharic script.' },
  { value: 'conversation', label: 'Conversations', helper: 'Greet and chat with friends or family.' },
  { value: 'travel', label: 'Travel basics', helper: 'Navigate markets, taxis, and cafes.' },
  { value: 'daily-life', label: 'Daily life vocab', helper: 'Talk about food, routines, and shopping.' },
  { value: 'grammar', label: 'Grammar foundations', helper: 'Understand pronouns and verb patterns.' },
  { value: 'culture', label: 'Culture & stories', helper: 'Enjoy stories and cultural context.' },
];

const PROFICIENCY_OPTIONS = [
  { value: 'beginner', label: 'Beginner', helper: 'Starting fresh or reviewing basics.' },
  { value: 'intermediate', label: 'Intermediate', helper: 'Comfortable with core phrases.' },
  { value: 'advanced', label: 'Advanced', helper: 'Ready for nuance and speed.' },
];

const ProfileSetupScreen = ({ onComplete, onCancel }) => {
  const { profile, profileStatus, profileError, updateProfile } = React.useContext(AppContext);
  const [name, setName] = useState(profile?.name || '');
  const [motivation, setMotivation] = useState(profile?.motivation || '');
  const [ageRange, setAgeRange] = useState(profile?.ageRange || null);
  const [goals, setGoals] = useState(profile?.goals || []);
  const [proficiency, setProficiency] = useState(profile?.proficiency || 'beginner');
  const [localMessage, setLocalMessage] = useState(null);
  const [showNameError, setShowNameError] = useState(false);
  const saving = profileStatus === 'saving';
  const { typography, spacingStyles, palette } = useDesignSystem();

  useEffect(() => {
    if (!profile) return;
    setName(profile.name || '');
    setMotivation(profile.motivation || '');
    setAgeRange(profile.ageRange || null);
    setGoals(profile.goals || []);
    setProficiency(profile.proficiency || 'beginner');
    setShowNameError(false);
  }, [profile]);

  const toggleGoal = (value) => {
    setGoals((prev) => {
      if (prev.includes(value)) {
        return prev.filter((goal) => goal !== value);
      }
      return [...prev, value];
    });
  };

  const handleSave = async () => {
    setLocalMessage(null);
    const trimmedName = name.trim();
    const trimmedMotivation = motivation.trim();
    if (!trimmedName) {
      setShowNameError(true);
      setLocalMessage({ type: 'error', text: 'Share your name so we can personalize encouragement and reminders.' });
      return;
    }
    if (showNameError) {
      setShowNameError(false);
    }
    if (!ageRange || !proficiency) {
      setLocalMessage({ type: 'error', text: 'Select your age range and proficiency level to personalize lessons.' });
      return;
    }
    const result = await updateProfile({
      name: trimmedName,
      motivation: trimmedMotivation || null,
      ageRange,
      goals,
      proficiency,
    });
    if (result.ok) {
      setLocalMessage({ type: 'success', text: 'Profile saved! Adaptive lessons unlocked.' });
      onComplete?.(result.profile);
    } else {
      setLocalMessage({ type: 'error', text: result.error?.message || 'Unable to save profile.' });
    }
  };

  return (
    <View>
      <Text style={styles.cardTitle}>Set up your learning profile</Text>
      <Text style={styles.sectionNote}>Personalize lessons for your age, goals, and experience.</Text>

      <Text style={[styles.cardTitle, spacingStyles.mtMd]}>Your name</Text>
      <TextInput
        style={[styles.textInput, showNameError && styles.textInputError]}
        value={name}
        onChangeText={(value) => {
          setName(value);
          if (showNameError && value.trim()) {
            setShowNameError(false);
            setLocalMessage((prev) => (prev?.type === 'error' ? null : prev));
          }
        }}
        placeholder="e.g. Selam"
        editable={!saving}
        autoCapitalize="words"
        accessibilityLabel="Learner name"
        returnKeyType="next"
      />
      {showNameError && (
        <Text style={[styles.sectionNote, { color: palette.danger }]}>Add your name to continue.</Text>
      )}

      <Text style={[styles.cardTitle, spacingStyles.mtMd]}>What motivates you?</Text>
      <Text style={styles.sectionNote}>Optional — add a short note we can show when practice feels tough.</Text>
      <TextInput
        style={[styles.textArea]}
        value={motivation}
        onChangeText={setMotivation}
        placeholder="I want to speak with family in Addis..."
        editable={!saving}
        multiline
        numberOfLines={3}
        maxLength={280}
        accessibilityLabel="Motivation note (optional)"
        textAlignVertical="top"
        returnKeyType="done"
      />

      <Text style={[styles.cardTitle, spacingStyles.mtMd]}>Age group</Text>
      {AGE_OPTIONS.map((opt) => {
        const active = ageRange === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            onPress={() => setAgeRange(opt.value)}
            style={[styles.optionChip, active && styles.optionChipActive]}
            disabled={saving}
          >
            <Text style={[styles.optionChipLabel, active && styles.optionChipLabelActive]}>{opt.label}</Text>
            <Text style={[styles.optionChipHelper, active && styles.optionChipHelperActive]}>{opt.helper}</Text>
          </TouchableOpacity>
        );
      })}

      <Text style={[styles.cardTitle, spacingStyles.mtMd]}>Goals</Text>
      <Text style={styles.sectionNote}>Pick a few targets so we can queue the right content.</Text>
      <View style={spacingStyles.mtSm}>
        {GOAL_OPTIONS.map((opt) => {
          const active = goals.includes(opt.value);
          return (
            <TouchableOpacity
              key={opt.value}
              onPress={() => toggleGoal(opt.value)}
              style={[styles.optionChip, active && styles.optionChipActive]}
              disabled={saving}
            >
              <Text style={[styles.optionChipLabel, active && styles.optionChipLabelActive]}>{opt.label}</Text>
              <Text style={[styles.optionChipHelper, active && styles.optionChipHelperActive]}>{opt.helper}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={[styles.cardTitle, spacingStyles.mtMd]}>Current proficiency</Text>
      {PROFICIENCY_OPTIONS.map((opt) => {
        const active = proficiency === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            onPress={() => setProficiency(opt.value)}
            style={[styles.optionChip, active && styles.optionChipActive]}
            disabled={saving}
          >
            <Text style={[styles.optionChipLabel, active && styles.optionChipLabelActive]}>{opt.label}</Text>
            <Text style={[styles.optionChipHelper, active && styles.optionChipHelperActive]}>{opt.helper}</Text>
          </TouchableOpacity>
        );
      })}

      {(localMessage || profileError) && (
        <Text
          style={[
            typography.helper,
            spacingStyles.mtMd,
            { color: (localMessage?.type || (profileError ? 'error' : '')) === 'error' ? palette.danger : palette.success },
          ]}
        >
          {localMessage?.text || profileError?.message}
        </Text>
      )}

      <View style={[styles.rowLeft, spacingStyles.mtMd]}>
        <Button title={saving ? 'Saving…' : 'Save profile'} onPress={handleSave} disabled={saving} />
        {onCancel && (
          <Button
            title="Cancel"
            variant="outline"
            onPress={() => {
              setLocalMessage(null);
              setShowNameError(false);
              onCancel();
            }}
            style={spacingStyles.mlSm}
          />
        )}
      </View>
    </View>
  );
};

const ProfileScreen = () => {
  const { xp, streak, premium, setPremium, profile, profileStatus, profileError, performance } = React.useContext(AppContext);
  const [editing, setEditing] = useState(false);
  const needsProfile = !profile;
  const nameLabel = profile?.name ? profile.name : 'Not set';
  const motivationLabel = profile?.motivation
    ? profile.motivation
    : 'Add a motivation note to keep your practice on track.';
  const ageLabel = profile?.ageRange ? (AGE_GROUP_RULES[profile.ageRange]?.label || profile.ageRange) : 'Not set';
  const goalLabel = profile?.goals?.length
    ? profile.goals.map((goal) => goal.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ')).join(', ')
    : 'General practice';
  const proficiencyLabel = profile?.proficiency ? profile.proficiency.charAt(0).toUpperCase() + profile.proficiency.slice(1) : 'Not set';
  const accuracyPercent = performance?.rollingAccuracy != null ? Math.round(performance.rollingAccuracy * 100) : null;
  const frequencyDescriptor = performance?.recommendedFrequency === 'intensive'
    ? 'Intensive review cadence'
    : performance?.recommendedFrequency === 'light'
      ? 'Light review cadence'
      : 'Standard review cadence';
  const { spacingStyles, palette } = useDesignSystem();
  const { status: purchaseStatus, entitlementActive, products, purchasePremium, restorePurchases } = usePurchases();

  useEffect(() => {
    if (premium !== entitlementActive) {
      setPremium(entitlementActive);
    }
  }, [entitlementActive, premium, setPremium]);

  const product = products?.[0];
  const upgradeLabel = product?.price ? `Upgrade – ${product.price}` : 'Upgrade';

  const handlePurchase = async () => {
    try {
      analytics.track('purchase_initiated', { productId: product?.productId });
      await purchasePremium();
    } catch (error) {
      Alert.alert('Purchase failed', error.message || 'Unable to start purchase.');
      analytics.track('purchase_failed_to_start', { message: error.message });
    }
  };

  const handleRestore = async () => {
    try {
      const restored = await restorePurchases();
      if (restored) {
        Alert.alert('Restored', 'Premium subscription restored.');
        analytics.track('purchase_restored', {});
      } else {
        Alert.alert('No purchases', 'No active subscription found to restore.');
      }
    } catch (error) {
      Alert.alert('Restore failed', error.message || 'Unable to restore purchases.');
      analytics.track('purchase_restore_failed', { message: error.message });
    }
  };

  return (
    <SafeAreaView style={styles.containerPad}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <Text style={styles.h2}>Your Progress</Text>
        <View style={styles.rowBetween}>
          <Stat label="XP" value={xp} />
          <Stat label="Streak" value={`${streak}d`} />
          <Stat label="Level" value="A1" />
        </View>

        <Text style={[styles.h2, spacingStyles.mtXl]}>Learning Profile</Text>
        {(needsProfile || editing) ? (
          <View style={styles.card}>
            <ProfileSetupScreen
              onComplete={() => setEditing(false)}
              onCancel={needsProfile ? undefined : () => setEditing(false)}
            />
            {profileStatus === 'saving' && (
              <Text style={[styles.sectionNote, spacingStyles.mtSm, { color: palette.accent }]}>Syncing profile…</Text>
            )}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Profile summary</Text>
            <Text style={styles.sectionNote}>Name: {nameLabel}</Text>
            <Text style={styles.sectionNote}>Motivation: {motivationLabel}</Text>
            <Text style={styles.sectionNote}>Age range: {ageLabel}</Text>
            <Text style={styles.sectionNote}>Goals: {goalLabel}</Text>
            <Text style={styles.sectionNote}>Proficiency: {proficiencyLabel}</Text>
            <Text style={styles.sectionNote}>
              Review cadence: {frequencyDescriptor}{accuracyPercent != null ? ` · accuracy ${accuracyPercent}%` : ''}
            </Text>
            {profileError && (
              <Text style={[styles.sectionNote, spacingStyles.mtSm, { color: palette.danger }]}>Sync issue: {profileError.message}</Text>
            )}
            <View style={[styles.rowLeft, spacingStyles.mtMd]}>
              <Button title="Edit profile" onPress={() => setEditing(true)} />
            </View>
          </View>
        )}

        <Text style={[styles.h2, spacingStyles.mtXl]}>Premium</Text>
        <View style={styles.card}>
          <Text>Unlock Speaking Coach, Offline lessons, Adaptive review</Text>
          <View style={styles.rowLeft}>
            <Button
              title={premium ? 'Premium active' : upgradeLabel}
              onPress={premium ? undefined : handlePurchase}
              disabled={premium || purchaseStatus === 'purchasing'}
            />
            <Button
              title="Restore"
              variant='outline'
              onPress={handleRestore}
              style={spacingStyles.mlSm}
            />
          </View>
          {purchaseStatus !== 'idle' && (
            <Text style={[styles.sectionNote, spacingStyles.mtSm]}>
              Purchase status: {purchaseStatus}
            </Text>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

// ------------------ Self-tests (basic runtime assertions) ------------------
function runSelfTests() {
  const results = [];
  // Test: awardXp increments
  let localXp = 0; const award = (n) => localXp += n; award(10); award(5);
  results.push({ name: 'XP increments (10+5=15)', pass: localXp === 15, got: localXp });

  // Test: review scheduling pushes due into future
  const now = Date.now();
  const card = { id: 'u:l:i', dueAt: now - 1000, interval: 1 };
  const newInterval = Math.min(card.interval * 2, 32);
  const later = now + newInterval * 24*3600*1000;
  results.push({ name: 'Review reschedule future dueAt', pass: later > now, got: later - now });

  // Test: lesson choice correctness
  const item = { type: 'choice', answer: 'ሀ' };
  const choose = (c) => c === item.answer;
  results.push({ name: 'Choice correct', pass: choose('ሀ') === true });
  results.push({ name: 'Choice wrong', pass: choose('ሁ') === false });

  {
    const target = 'ሰላም';
    const picked = ['ሰ', 'ላ', 'ም'];
    results.push({ name: 'Build exact match', pass: isExactBuild(target, picked) });
    results.push({ name: 'Build wrong order', pass: !isExactBuild(target, ['ላ', 'ሰ', 'ም']) });
    const spacedTarget = 'ቡና እባክህ';
    const spacedPicked = ['ቡ', 'ና', ' ', 'እ', 'ባ', 'ክ', 'ህ'];
    results.push({ name: 'Build ignores spaces', pass: isExactBuild(spacedTarget, spacedPicked) });
    const punctTarget = 'እንዴት ነሽ?';
    const punctPicked = ['እ', 'ን', 'ዴ', 'ት', ' ', 'ነ', 'ሽ', '?'];
    results.push({ name: 'Build handles punctuation', pass: isExactBuild(punctTarget, punctPicked) });
  }

  {
    const blocked = resolveOnboardingPhase({ profileStatus: 'empty', profile: null, onboardingStatus: 'pending' });
    results.push({ name: 'Onboarding blocks access when pending', pass: blocked === ONBOARDING_PHASES.profile });
    const ready = resolveOnboardingPhase({ profileStatus: 'ready', profile: { id: 'p1' }, onboardingStatus: 'complete' });
    results.push({ name: 'Onboarding allows access once complete', pass: ready === ONBOARDING_PHASES.ready });
  }

  {
    const sample = { name: 'Sena', motivation: 'Practice daily to talk with family.' };
    const serialized = toJSON(sample);
    const restored = fromJSON(serialized, null);
    results.push({ name: 'Profile stores learner name', pass: restored?.name === sample.name });
    results.push({ name: 'Profile stores motivation note', pass: restored?.motivation === sample.motivation });
  }

  return results;
}

const TestsScreen = () => {
  const tests = useMemo(runSelfTests, []);
  const { typography, spacingStyles, palette } = useDesignSystem();
  return (
    <SafeAreaView style={styles.containerPad}>
      <Text style={styles.h2}>Runtime Self-Tests</Text>
      <View style={styles.card}>
        {tests.map((t, i) => (
          <View key={i} style={spacingStyles.mbSm}>
            <Text style={typography.bodyStrong}>{t.name}</Text>
            <Text style={{ color: t.pass ? palette.success : palette.danger }}>
              {t.pass ? 'PASS' : 'FAIL'} {t.got !== undefined ? `· got: ${String(t.got)}` : ''}
            </Text>
          </View>
        ))}
      </View>
      <Text style={[typography.helper, spacingStyles.mtSm]}>Add more tests as features grow.</Text>
    </SafeAreaView>
  );
};

// ------------------ App Shell ------------------
export default function App() {
  const appState = useAppState();
  const contentState = useContentState();
  const [tab, setTab] = useState('Home');
  const { layout } = useDesignSystem();
  const onboardingPhase = resolveOnboardingPhase({
    profileStatus: appState.profileStatus,
    profile: appState.profile,
    onboardingStatus: appState.onboardingStatus,
  });
  const showLoadingProfile = onboardingPhase === ONBOARDING_PHASES.loading;
  const blockForProfileSetup = onboardingPhase === ONBOARDING_PHASES.profile;
  useEffect(() => {
    Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: false,
    }).catch(() => {});
  }, []);
  const [route, setRoute] = useState(null);

  useEffect(() => {
    if (route || contentState.status !== 'ready') return;
    const firstUnit = contentState.units[0];
    const firstLesson = firstUnit?.lessons?.[0];
    if (firstUnit && firstLesson) {
      setRoute({ unitId: firstUnit.id, lessonId: firstLesson.id });
    }
  }, [route, contentState.status, contentState.units]);

  const go = (nextTab, params) => {
    if (params) setRoute(params);
    setTab(nextTab);
  };

  return (
    <AppContext.Provider value={appState}>
      <ContentContext.Provider value={contentState}>
        <SafeAreaView style={layout.safeArea}>
          {showLoadingProfile ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" />
              <Text style={[styles.sectionNote, { marginTop: spacing.md }]}>Loading your profile…</Text>
            </View>
          ) : blockForProfileSetup ? (
            <View style={styles.containerPad}>
              <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: spacing.lg }}>
                <Text style={styles.h2}>Let’s personalize your lessons</Text>
                <Text style={[styles.sectionNote, { marginTop: spacing.sm }]}>Answer a few quick questions to unlock AmharicFlow.</Text>
                <View style={{ marginTop: spacing.lg }}>
                  <ProfileSetupScreen />
                </View>
              </ScrollView>
            </View>
          ) : (
            <>
              <DSTabBar tabs={TAB_ITEMS} currentKey={tab} onChange={setTab} />
              {tab === 'Home' && <HomeScreen go={go} />}
              {tab === 'Learn' && <LearnScreen go={go} />}
              {tab === 'Checkpoints' && <CheckpointsScreen />}
              {tab === 'Lesson' && <LessonScreen route={route} />}
              {tab === 'Review' && <ReviewScreen />}
              {tab === 'Speak' && <SpeakScreen />}
              {tab === 'Profile' && <ProfileScreen />}
              {tab === 'Tests' && <TestsScreen />}
            </>
          )}
        </SafeAreaView>
      </ContentContext.Provider>
    </AppContext.Provider>
  );
}

// ------------------ Styles (avoid unsupported props like `gap`) ------------------
const basePalette = colors.light;

const styles = StyleSheet.create({
  container: { padding: spacing.lg, backgroundColor: basePalette.surface },
  containerPad: { flex: 1, padding: spacing.lg, backgroundColor: basePalette.surface },
  title: { fontSize: 28, fontWeight: '700', color: basePalette.text },
  sub: { color: basePalette.textSubtle, marginTop: spacing.sm },
  h2: { fontSize: 20, fontWeight: '700', color: basePalette.text },

  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.md },
  rowLeft: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md },

  gridWrap: { flexDirection: 'row', flexWrap: 'wrap', marginVertical: spacing.md },
  tile: {
    backgroundColor: basePalette.surfaceHighlight,
    borderRadius: radii.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    minWidth: 64,
    alignItems: 'center',
    marginRight: spacing.md,
    marginBottom: spacing.md,
  },
  tileText: { fontSize: 24, color: basePalette.text },

  btn: {
    backgroundColor: basePalette.primary,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
  },
  btnOutline: { backgroundColor: basePalette.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: basePalette.primary },
  btnText: { color: basePalette.surface, fontWeight: '600' },

  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    padding: spacing.lg,
    borderRadius: radii.lg,
    marginTop: spacing.lg,
    backgroundColor: basePalette.surface,
  },
  cardTitle: { fontWeight: '700', marginBottom: spacing.sm, fontSize: 16, color: basePalette.text },
  lessonRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: spacing.sm },
  lessonBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    borderRadius: radii.lg,
    padding: spacing.lg,
    marginVertical: spacing.lg,
    backgroundColor: basePalette.surface,
  },

  audioBlock: { marginTop: spacing.lg, alignItems: 'center' },
  audioCaption: { marginTop: spacing.xs, color: basePalette.textSubtle, fontSize: 12 },
  audioError: { marginTop: spacing.xs, color: basePalette.danger, textAlign: 'center' },

  waveform: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 80,
    marginTop: spacing.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.sm,
    backgroundColor: basePalette.surfaceMuted,
  },
  waveformBar: { width: 4, marginHorizontal: 1, borderRadius: 2, backgroundColor: basePalette.accent },
  premiumNotice: { marginTop: spacing.md, color: basePalette.warning },
  phonemeRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: spacing.sm },
  phonemeSymbol: { width: 48, fontWeight: '700', color: basePalette.text },
  phonemeAccuracy: { width: 60, color: basePalette.text, fontWeight: '600' },
  phonemeTip: { flex: 1, color: basePalette.textSubtle },

  stat: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    padding: spacing.lg,
    borderRadius: radii.md,
    minWidth: 90,
    alignItems: 'center',
    backgroundColor: basePalette.surface,
  },
  statLabel: { fontSize: 12, color: basePalette.textSubtle },
  statValue: { fontSize: 18, fontWeight: '700', color: basePalette.text },

  ratingRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.sm },
  ratingChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginRight: spacing.sm,
    marginBottom: spacing.sm,
    backgroundColor: basePalette.surface,
  },
  ratingChipActive: { backgroundColor: basePalette.primary, borderColor: basePalette.primary },
  ratingChipText: { fontWeight: '600', color: basePalette.text },
  ratingChipTextActive: { color: basePalette.surface },

  optionChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: basePalette.surface,
  },
  optionChipActive: { backgroundColor: basePalette.primary, borderColor: basePalette.primary },
  optionChipLabel: { fontWeight: '600', color: basePalette.text },
  optionChipLabelActive: { color: basePalette.surface },
  optionChipHelper: { color: basePalette.textSubtle, fontSize: 12, marginTop: spacing.xs },
  optionChipHelperActive: { color: basePalette.surface },
  sectionNote: { color: basePalette.textSubtle, marginTop: spacing.xs },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
    backgroundColor: basePalette.surface,
  },

  textInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: basePalette.surface,
    color: basePalette.text,
    marginTop: spacing.xs,
  },
  textInputError: {
    borderColor: basePalette.danger,
  },
  textArea: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: basePalette.surface,
    color: basePalette.text,
    minHeight: 96,
    marginTop: spacing.xs,
  },

  quizOption: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: basePalette.border,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: basePalette.surface,
  },
  quizOptionCorrect: { borderColor: basePalette.success, backgroundColor: 'rgba(22, 163, 74, 0.12)' },
  quizOptionWrong: { borderColor: basePalette.danger, backgroundColor: 'rgba(220, 38, 38, 0.12)' },
  quizOptionText: { fontSize: 16, color: basePalette.text },

  tabBar: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: basePalette.border },
  tabBtn: { flex: 1, paddingVertical: spacing.sm, alignItems: 'center' },
  tabBtnActive: { borderBottomWidth: 2, borderColor: basePalette.primary },
  tabText: { color: basePalette.textSubtle },
  tabTextActive: { color: basePalette.primary, fontWeight: '700' },
});
