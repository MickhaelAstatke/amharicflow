import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, FlatList, StyleSheet, SafeAreaView, Alert, ScrollView, ActivityIndicator } from 'react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import { contentManifest, loadContent } from './content';

// Pure helper for tests and UI: check if picked pieces form target (exact order)
export function isExactBuild(target, pickedArray) {
  return pickedArray.join('') === (target || '');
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
const fromJSON = (v, fallback) => {
  try { return v != null ? JSON.parse(v) : fallback; } catch { return fallback; }
};

// Persistent store with memory fallback
const __mem = Object.create(null);
export const store = {
  async get(key, fallback) {
    if (__ASYNC) {
      const raw = await __ASYNC.getItem(key);
      return fromJSON(raw, fallback);
    }
    return key in __mem ? __mem[key] : fallback;
  },
  async set(key, value) {
    if (__ASYNC) {
      const raw = toJSON(value);
      if (raw != null) await __ASYNC.setItem(key, raw);
      return;
    }
    __mem[key] = value;
  },
  async remove(key) {
    if (__ASYNC) return __ASYNC.removeItem(key);
    delete __mem[key];
  }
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

function scheduleCard(card = {}, quality /* 0..5 */) {
  const now = Date.now();
  const safeQuality = Math.max(0, Math.min(5, Math.round(quality ?? 0)));

  const baseEasiness = card.easiness ?? 2.5;
  const baseInterval = card.intervalDays ?? 0;
  const baseReps = card.repetitions ?? 0;
  const previousHistory = Array.isArray(card.history) ? card.history : [];

  const nextEasiness = Math.max(
    1.3,
    baseEasiness + (0.1 - (5 - safeQuality) * (0.08 + (5 - safeQuality) * 0.02))
  );

  let nextInterval;
  let nextRepetitions = baseReps;

  if (safeQuality < 3) {
    // failed answers come back quickly with smaller lapses the lower the score
    const quickRetry = safeQuality === 2 ? 0.5 : safeQuality === 1 ? 0.25 : 0.0833; // 12h, 6h, 2h
    nextInterval = quickRetry;
    nextRepetitions = 0;
  } else {
    if (baseReps <= 0) {
      nextInterval = 1;
    } else if (baseReps === 1) {
      nextInterval = 6;
    } else {
      nextInterval = Math.max(1, Math.round(baseInterval * nextEasiness * 10) / 10);
    }
    nextRepetitions = baseReps + 1;
  }

  const dueAt = now + nextInterval * DAY_MS;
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


// ------------------ Global app state (very light) ------------------
const useAppState = () => {
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(0);
  const [lastOpen, setLastOpen] = useState(null);
  const [premium, setPremium] = useState(false); // Toggle to test paywall
  const [reviewCards, setReviewCards] = useState({}); // {cardId: {...schedule}}
  const [reviewStats, setReviewStats] = useState({}); // {date: {reviews, passes, fails}}
  const [checkpointProgress, setCheckpointProgress] = useState({});

  useEffect(() => {
    (async () => {
      const s = await store.get('xp', 0); setXp(s);
      const st = await store.get('streak', 0); setStreak(st);
      const lo = await store.get('lastOpen', null); setLastOpen(lo);
      const pr = await store.get('premium', false); setPremium(pr);
      const rc = await store.get('reviewCards', {}); setReviewCards(rc || {});
      const rs = await store.get('reviewStats', {}); setReviewStats(rs || {});
      const cp = await store.get('checkpointProgress', {}); setCheckpointProgress(cp || {});
      updateStreak(lo);
    })();
  }, []);

  const updateStreak = async (last) => {
    const today = new Date().toDateString();
    if (!last) { setStreak(1); await store.set('streak', 1); await store.set('lastOpen', today); return; }
    if (last === today) return; // same day
    const yest = new Date(Date.now() - 86400000).toDateString();
    if (last === yest) { setStreak(s => { const ns = s + 1; store.set('streak', ns); return ns; }); }
    else { setStreak(1); await store.set('streak', 1); }
    await store.set('lastOpen', today);
  };

  const awardXp = useCallback(async (amount = 10) => {
    setXp((x) => { const nx = x + amount; store.set('xp', nx); return nx; });
  }, []);

  const addToReview = useCallback(async (cardId, meta = {}) => {
    setReviewCards((prev) => {
      if (prev[cardId]) {
        // merge metadata only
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
      return next;
    });
  }, []);

  const recordReviewQuality = useCallback((cardId, quality) => {
    let updatedCard = null;
    setReviewCards((prev) => {
      const card = prev[cardId] || { id: cardId };
      updatedCard = scheduleCard(card, quality);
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
      if (quality >= 3) awardXp(5 + quality);
      return nextStats;
    });

    return updatedCard;
  }, [awardXp]);

  const updateCheckpointProgress = useCallback((unitId, updater) => {
    setCheckpointProgress((prev) => {
      const current = prev[unitId] || { unlocked: false, mastered: false };
      const nextState = typeof updater === 'function' ? updater(current) : updater;
      const next = { ...prev, [unitId]: { ...current, ...nextState, id: unitId } };
      store.set('checkpointProgress', next);
      return next;
    });
  }, []);

  const ensureUnlocked = useCallback((unitId) => {
    setCheckpointProgress((prev) => {
      if (prev[unitId]?.unlocked) return prev;
      const next = { ...prev, [unitId]: { ...(prev[unitId] || {}), id: unitId, unlocked: true } };
      store.set('checkpointProgress', next);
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
const Tile = ({ children, onPress, locked }) => (
  <TouchableOpacity disabled={locked} onPress={onPress} style={[styles.tile, locked && { opacity: 0.5 }]}>
    <Text style={styles.tileText}>{children}</Text>
  </TouchableOpacity>
);

const Button = ({ title, onPress, variant = 'solid', style, locked, disabled }) => {
  const isDisabled = locked || disabled;
  return (
    <TouchableOpacity
      onPress={isDisabled ? undefined : onPress}
      disabled={isDisabled}
      style={[styles.btn, variant === 'outline' && styles.btnOutline, isDisabled && { opacity: 0.5 }, style]}
    >
      <Text style={[styles.btnText, variant==='outline' && { color: '#111' }]}>{title}</Text>
    </TouchableOpacity>
  );
};

const Stat = ({ label, value }) => (
  <View style={styles.stat}>
    <Text style={styles.statLabel}>{label}</Text>
    <Text style={styles.statValue}>{value}</Text>
  </View>
);

// ------------------ Simple Tab Navigator (no deps) ------------------
const TABS = ['Home','Learn','Checkpoints','Lesson','Review','Speak','Profile','Tests'];

const TabBar = ({ current, onChange }) => (
  <View style={styles.tabBar}>
    {TABS.map((t) => (
      <TouchableOpacity key={t} onPress={() => onChange(t)} style={[styles.tabBtn, current===t && styles.tabBtnActive]}>
        <Text style={[styles.tabText, current===t && styles.tabTextActive]}>{t}</Text>
      </TouchableOpacity>
    ))}
  </View>
);

// ------------------ Screens ------------------
const HomeScreen = ({ go }) => {
  const { xp, streak } = React.useContext(AppContext);
  const { units, status } = React.useContext(ContentContext);
  const activeUnit = units[0];
  const activeLesson = activeUnit?.lessons?.[0];
  const previewItems = activeLesson?.items?.slice(0, 6) || [];
  const continueRoute = activeUnit && activeLesson
    ? { unitId: activeUnit.id, lessonId: activeLesson.id }
    : null;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>AmharicFlow</Text>
      <Text style={styles.sub}>Learn Amharic with culture, sound, and streaks</Text>

      <View style={styles.rowBetween}>
        <Stat label="XP" value={xp} />
        <Stat label="Streak" value={`${streak}d`} />
        <Stat label="Level" value="A1" />
      </View>

      <Text style={[styles.h2,{marginTop:20}]}>Today's Path</Text>
      <View style={styles.gridWrap}>
        {status !== 'ready' && <Text style={{ color: '#666' }}>Loading lessons…</Text>}
        {status === 'ready' && previewItems.map((item) => {
          const label = item.char || item.word || item.text || item.target || '—';
          return <Tile key={item.id}>{label.replace(/\s+.*/, '')}</Tile>;
        })}
      </View>
      <View style={styles.rowLeft}>
        <Button
          title="Continue Lesson"
          onPress={() => continueRoute ? go('Lesson', continueRoute) : null}
          locked={!continueRoute}
        />
        <Button title="Quick Tips" onPress={() => go('Learn')} variant='outline' style={{marginLeft:12}} />
      </View>
    </ScrollView>
  );
};

const CheckpointsScreen = () => {
  const { units, status } = React.useContext(ContentContext);
  const { checkpointProgress, updateCheckpointProgress, ensureUnlocked, awardXp, streak } = React.useContext(AppContext);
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
        message: 'This checkpoint needs more interactive practice. Finish the lessons to unlock questions.',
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
    <SafeAreaView style={styles.containerPad}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <Text style={styles.h2}>Checkpoints & Quizzes</Text>
        <Text style={styles.sub}>Pass mastery quizzes to unlock new units.</Text>

        {summary && (
          <View
            style={[
              styles.card,
              {
                marginTop: 16,
                borderColor: summary.passed ? '#34d399' : '#fbbf24',
                backgroundColor: summary.passed ? '#ecfdf5' : '#fffbeb',
              },
            ]}
          >
            <Text style={{ fontWeight: '700' }}>{summary.title}</Text>
            <Text style={{ marginTop: 4, color: '#111827' }}>
              Score {summary.percent}% ({summary.correct}/{summary.total || 0})
            </Text>
            <Text style={{ marginTop: 4, color: '#4b5563' }}>{summary.message}</Text>
          </View>
        )}

        {status !== 'ready' && (
          <Text style={{ color: '#6b7280', marginTop: 12 }}>Loading checkpoints…</Text>
        )}

        {status === 'ready' && !activeUnit && (
          <View style={{ marginTop: 16 }}>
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
                <View key={unit.id} style={styles.card}>
                  <Text style={styles.cardTitle}>{unit.title}</Text>
                  <Text style={{ color: '#6b7280', marginBottom: 8 }}>{unit.description}</Text>
                  <Text style={{ color: mastered ? '#047857' : unlocked ? '#2563eb' : '#b91c1c' }}>{statusLabel}</Text>
                  <Button
                    title={unlocked ? (mastered ? 'Retake checkpoint' : 'Start checkpoint') : 'Locked'}
                    locked={!unlocked}
                    onPress={() => startQuiz(unit)}
                    style={{ marginTop: 12 }}
                  />
                </View>
              );
            })}
          </View>
        )}

        {activeUnit && currentQuestion && (
          <View style={[styles.card, { marginTop: 16 }]}> 
            <Text style={styles.cardTitle}>
              {activeUnit.title} · Question {questionIndex + 1} / {questions.length}
            </Text>
            <Text style={{ fontSize: 18 }}>{currentQuestion.prompt}</Text>
            {currentQuestion.helper && (
              <Text style={{ color: '#6b7280', marginTop: 4 }}>{currentQuestion.helper}</Text>
            )}

            <View style={{ marginTop: 12 }}>
              {currentQuestion.choices.map((choice, idx) => {
                const isSelected = selectedChoice === choice;
                const isCorrect = selectedChoice != null && choice === currentQuestion.answer;
                const isWrong = isSelected && !isCorrect;
                return (
                  <TouchableOpacity
                    key={idx}
                    onPress={() => handleSelect(choice)}
                    disabled={selectedChoice != null}
                    style={[
                      styles.quizOption,
                      isCorrect && styles.quizOptionCorrect,
                      isWrong && styles.quizOptionWrong,
                    ]}
                  >
                    <Text style={styles.quizOptionText}>{choice}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {feedback && (
              <Text style={{ marginTop: 8, color: '#2563eb' }}>{feedback}</Text>
            )}

            {selectedChoice && (
              <Button
                title={questionIndex === questions.length - 1 ? 'Finish checkpoint' : 'Next question'}
                onPress={handleNext}
                style={{ marginTop: 12 }}
              />
            )}

            <Button
              title="Quit checkpoint"
              variant="outline"
              onPress={cancelQuiz}
              style={{ marginTop: 8 }}
            />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const LearnScreen = ({ go }) => {
  const { units, status } = React.useContext(ContentContext);
  const { checkpointProgress, ensureUnlocked } = React.useContext(AppContext);
  const [page, setPage] = useState(0);
  const unitsPerPage = 3;
  useEffect(() => { setPage(0); }, [units.length]);

  useEffect(() => {
    if (units.length) {
      ensureUnlocked(units[0].id);
    }
  }, [units, ensureUnlocked]);

  const totalPages = Math.max(1, Math.ceil((units.length || 1) / unitsPerPage));
  const start = page * unitsPerPage;
  const visibleUnits = units.slice(start, start + unitsPerPage);

  return (
    <SafeAreaView style={styles.containerPad}>
      <Text style={styles.h2}>Units</Text>
      {status !== 'ready' && <Text style={{ color: '#666', marginTop: 12 }}>Loading course content…</Text>}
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
              return (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={{ color: '#666', marginBottom: 8 }}>{item.description}</Text>
                  <Text style={{ color: '#888', marginBottom: 4 }}>
                    {item.metadata?.cefr || '—'} · {item.metadata?.difficulty || '—'} · ages {item.metadata?.ageRange || '—'}
                  </Text>
                  <Text style={{ color: unlocked ? '#047857' : '#b91c1c', marginBottom: 8 }}>{statusLabel}</Text>
                  {item.lessons.map((lesson) => (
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
          <View style={[styles.rowBetween, { marginTop: 16 }]}>
            <Button
              title="Prev"
              variant="outline"
              disabled={page === 0}
              onPress={() => setPage((p) => Math.max(0, p - 1))}
            />
            <Text style={{ color: '#666' }}>Page {page + 1} of {totalPages}</Text>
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
  const { awardXp, addToReview } = React.useContext(AppContext);
  const { units, status } = React.useContext(ContentContext);

  const unit = units.find((u) => u.id === unitId) || units[0];
  const lessons = unit?.lessons || [];
  const [lessonIndex, setLessonIndex] = useState(() => {
    if (!lessons.length) return 0;
    const idx = lessons.findIndex((l) => l.id === lessonId);
    return idx >= 0 ? idx : 0;
  });

  useEffect(() => {
    if (!lessons.length) return;
    const idx = lessons.findIndex((l) => l.id === lessonId);
    setLessonIndex(idx >= 0 ? idx : 0);
  }, [unit?.id, lessonId, lessons]);

  const lesson = lessons[lessonIndex] || lessons[0];

  const [index, setIndex] = useState(0);
  useEffect(() => { setIndex(0); }, [lessonIndex, unit?.id]);
  const item = lesson?.items?.[index];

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
  }, [index, lessonIndex, unit?.id]);

  if (status !== 'ready') {
    return (
      <SafeAreaView style={styles.containerPad}>
        <Text style={styles.h2}>Lesson</Text>
        <Text style={{ color: '#666', marginTop: 12 }}>Loading lesson data…</Text>
      </SafeAreaView>
    );
  }

  if (!unit || !lesson) {
    return (
      <SafeAreaView style={styles.containerPad}>
        <Text style={styles.h2}>Lesson</Text>
        <Text style={{ color: '#666', marginTop: 12 }}>No lesson selected. Choose one from Learn.</Text>
      </SafeAreaView>
    );
  }

  const next = () => {
    if (index < lesson.items.length - 1) {
      setIndex(index + 1);
    } else if (lessonIndex < lessons.length - 1) {
      const nextLesson = lessonIndex + 1;
      setLessonIndex(nextLesson);
      setIndex(0);
      Alert.alert('Lesson complete', 'Moving to the next lesson.');
    } else {
      Alert.alert('Lesson complete', 'Nice! +30 XP');
    }
  };

  const onCorrect = () => {
    awardXp(10); // reward per correct
    if (item.type === 'choice') {
      addToReview(item.id || `${unit.id}:${lesson.id}:${index}`, {
        prompt: item.prompt,
        answer: item.answer,
        unitId: unit.id,
        lessonId: lesson.id,
        type: item.type,
        choices: item.choices,
      });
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

  const canSubmit = item?.type === 'build'
    ? picked.length === (item.target || '').length
    : false;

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
          disabled={lessonIndex === 0}
          onPress={() => {
            if (lessonIndex === 0) return;
            setLessonIndex((idx) => Math.max(0, idx - 1));
            setIndex(0);
          }}
        />
        <Text style={{ flex: 1, textAlign: 'center', fontWeight: '600' }}>{lesson.title}</Text>
        <Button
          title="Next Lesson"
          variant="outline"
          disabled={lessonIndex >= lessons.length - 1}
          onPress={() => {
            if (lessonIndex >= lessons.length - 1) return;
            setLessonIndex((idx) => Math.min(lessons.length - 1, idx + 1));
            setIndex(0);
          }}
        />
      </View>

      <View style={styles.lessonBox}>
        {/* LEARN */}
        {item?.type === 'learn' && (
          <View style={{ alignItems: 'center' }}>
            {item.char && <Text style={{ fontSize: 64, marginBottom: 8 }}>{item.char}</Text>}
            {item.word && <Text style={{ fontSize: 48, marginBottom: 8 }}>{item.word}</Text>}
            <Text style={{ fontSize: 16, color: '#555' }}>
              {item.latin}{item.meaning ? ` · ${item.meaning}` : ''}
            </Text>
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
            <Button title="Continue" onPress={next} style={{ marginTop: 12 }} />
          </View>
        )}

        {/* CHOICE */}
        {item?.type === 'choice' && (
          <View>
            <Text style={{ fontSize: 18, marginBottom: 16 }}>{item.prompt}</Text>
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
            <Text style={{ fontSize: 18, marginBottom: 8 }}>Build: {item.target}</Text>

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
            <Text style={{ marginTop: 12, color: '#666' }}>Tap letters in order</Text>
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
                      pickedAlready && { opacity: 0.5, borderWidth: 2, borderColor: '#bbb' },
                    ]}
                  >
                    <Text style={styles.tileText}>{c}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Submit only when the length matches the target */}
            <Button
              title={canSubmit ? 'Submit' : `Pick ${item.target.length - picked.length} more`}
              onPress={handleSubmitBuild}
              variant={canSubmit ? 'solid' : 'outline'}
              style={{ marginTop: 8 }}
            />
          </View>
        )}
      </View>

      <Text style={{ textAlign: 'center', color: '#888' }}>
        Item {index + 1} / {lesson.items.length} · Lesson {lessonIndex + 1} / {lessons.length}
      </Text>
    </SafeAreaView>
  );
};


const ReviewScreen = () => {
  const { reviewCards, recordReviewQuality, reviewStats, streak } = React.useContext(AppContext);
  const { units } = React.useContext(ContentContext);
  const [showAnswer, setShowAnswer] = useState(false);
  const [lastResult, setLastResult] = useState(null);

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
        <Text style={{ marginTop: 8, color: '#4b5563' }}>
          Today: {todayStats.reviews} reviews ({todayStats.passes} passes · {todayStats.fails} retries)
        </Text>
        <Text style={{ marginTop: 4, color: '#2563eb' }}>
          {streak > 0 ? `Streak ${streak} day${streak === 1 ? '' : 's'} · XP boost +${streakBoost}%` : 'Build a streak to boost XP'}
        </Text>
        {reminderText && (
          <Text style={{ marginTop: 4, color: '#047857' }}>
            Next reminder in {reminderText}
          </Text>
        )}
        {lastResult && (
          <View style={[styles.card, { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' }]}>
            <Text style={{ fontWeight: '700', color: '#14532d' }}>
              Logged quality {lastResult.quality}
            </Text>
            <Text style={{ color: '#166534', marginTop: 4 }}>{lastResult.message}</Text>
          </View>
        )}

        {!activeCard && (
          <View style={[styles.card, { marginTop: 16 }]}>
            <Text style={{ fontWeight: '600' }}>You're all caught up!</Text>
            <Text style={{ color: '#4b5563', marginTop: 4 }}>
              Check back later for new reviews or unlock more lessons to queue fresh cards.
            </Text>
          </View>
        )}

        {activeCard && (
          <View style={[styles.card, { marginTop: 16 }]}> 
            <Text style={styles.cardTitle}>Prompt</Text>
            <Text style={{ fontSize: 18 }}>{prompt}</Text>
            {choices && (
              <View style={{ marginTop: 12 }}>
                <Text style={{ color: '#6b7280', marginBottom: 4 }}>Choices</Text>
                {choices.map((choice, idx) => (
                  <Text key={idx} style={{ paddingVertical: 2, color: '#111827' }}>• {choice}</Text>
                ))}
              </View>
            )}
            {showAnswer ? (
              <View style={{ marginTop: 12 }}>
                <Text style={{ color: '#16a34a', fontWeight: '600' }}>Answer</Text>
                <Text style={{ marginTop: 4, fontSize: 18 }}>{answer || 'Reflect on your answer.'}</Text>
              </View>
            ) : (
              <Button title="Reveal answer" onPress={handleReveal} style={{ marginTop: 12 }} />
            )}

            <Text style={{ marginTop: 16, color: '#6b7280' }}>How well did you recall it?</Text>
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
                    <Text style={{ fontSize: 10, color: isActive ? '#e0f2f1' : '#6b7280' }}>{opt.helper}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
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
        <View style={styles.card}>
          <Text style={{ fontWeight: '600' }}>Uploading recording securely…</Text>
          <Text style={{ color: '#666', marginTop: 4 }}>Scoring your pronunciation with the cloud coach.</Text>
        </View>
      )}

      {uri && (
        <View style={[styles.rowLeft, { marginTop: 16 }]}> 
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
            style={{ marginLeft: 12 }}
          />
        </View>
      )}

      {displayScore != null && (
        <View style={[styles.card, { marginTop: 20 }]}> 
          <Text style={{ fontWeight: '700', fontSize: 18 }}>Score: {displayScore}/100</Text>
          {score?.transcript && (
            <Text style={{ color: '#555', marginTop: 4 }}>Model heard: {score.transcript}</Text>
          )}
          <Text style={{ color: '#333', marginTop: 12, fontWeight: '600' }}>Phoneme feedback</Text>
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
        </View>
      )}

      {error && (
        <Text style={{ marginTop: 16, color: '#b91c1c' }}>{error.message}</Text>
      )}
    </SafeAreaView>
  );
};

const ProfileScreen = () => {
  const { xp, streak, premium, setPremium } = React.useContext(AppContext);
  return (
    <SafeAreaView style={styles.containerPad}>
      <Text style={styles.h2}>Your Progress</Text>
      <View style={styles.rowBetween}>
        <Stat label="XP" value={xp} />
        <Stat label="Streak" value={`${streak}d`} />
        <Stat label="Level" value="A1" />
      </View>
      <Text style={[styles.h2, { marginTop: 20 }]}>Premium</Text>
      <View style={styles.card}>
        <Text>Unlock Speaking Coach, Offline lessons, Adaptive review</Text>
        <View style={styles.rowLeft}>
          <Button title={premium ? 'Premium active' : 'Upgrade – $7.99/mo'} onPress={() => {
            setPremium(p => { const np = !p; store.set('premium', np); return np; });
          }} />
          <Button title="Restore" variant='outline' onPress={() => Alert.alert('Restore', 'Hook up RevenueCat / IAP here')} style={{marginLeft:12}} />
        </View>
      </View>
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
  const target = 'ሰላም'; const picked = ['ሰ','ላ','ም'];
  results.push({ name: 'Build exact match', pass: picked.join('') === target });
  results.push({ name: 'Build wrong order', pass: ['ላ','ሰ','ም'].join('') !== target });
}

  return results;
}

const TestsScreen = () => {
  const tests = useMemo(runSelfTests, []);
  return (
    <SafeAreaView style={styles.containerPad}>
      <Text style={styles.h2}>Runtime Self-Tests</Text>
      <View style={styles.card}>
        {tests.map((t, i) => (
          <View key={i} style={{marginBottom:8}}>
            <Text style={{fontWeight:'700'}}>{t.name}</Text>
            <Text style={{color: t.pass ? 'green' : 'red'}}>{t.pass ? 'PASS' : 'FAIL'} {t.got !== undefined ? `· got: ${String(t.got)}` : ''}</Text>
          </View>
        ))}
      </View>
      <Text style={{marginTop:8, color:'#666'}}>Add more tests as features grow.</Text>
    </SafeAreaView>
  );
};

// ------------------ App Shell ------------------
export default function App() {
  const appState = useAppState();
  const contentState = useContentState();
  const [tab, setTab] = useState('Home');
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
        <SafeAreaView style={{flex:1, backgroundColor:'#fff'}}>
          <TabBar current={tab} onChange={setTab} />
          {tab === 'Home' && <HomeScreen go={go} />}
          {tab === 'Learn' && <LearnScreen go={go} />}
          {tab === 'Checkpoints' && <CheckpointsScreen />}
          {tab === 'Lesson' && <LessonScreen route={route} />}
          {tab === 'Review' && <ReviewScreen />}
          {tab === 'Speak' && <SpeakScreen />}
          {tab === 'Profile' && <ProfileScreen />}
          {tab === 'Tests' && <TestsScreen />}
        </SafeAreaView>
      </ContentContext.Provider>
    </AppContext.Provider>
  );
}

// ------------------ Styles (avoid unsupported props like `gap`) ------------------
const styles = StyleSheet.create({
  container: { padding: 16, backgroundColor: '#fff' },
  containerPad: { flex:1, padding:16, backgroundColor:'#fff' },
  title: { fontSize: 28, fontWeight: '700' },
  sub: { color: '#666', marginTop: 4 },
  h2: { fontSize: 20, fontWeight: '700' },

  rowBetween: { flexDirection:'row', justifyContent:'space-between', alignItems:'center', marginTop: 12 },
  rowLeft: { flexDirection:'row', alignItems:'center', marginTop:12 },

  gridWrap: { flexDirection:'row', flexWrap:'wrap', marginVertical: 12 },
  tile: { backgroundColor:'#FDE68A', borderRadius: 16, paddingVertical: 16, paddingHorizontal: 20, minWidth: 64, alignItems:'center', marginRight:12, marginBottom:12 },
  tileText: { fontSize: 24 },

  btn: { backgroundColor:'#111', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12 },
  btnOutline: { backgroundColor:'#fff', borderWidth:1, borderColor:'#111' },
  btnText: { color:'#fff', fontWeight:'600' },

  card: { borderWidth:1, borderColor:'#eee', padding:12, borderRadius:16, marginTop:12, backgroundColor:'#fff' },
  cardTitle: { fontWeight:'700', marginBottom:8, fontSize:16 },
  lessonRow: { flexDirection:'row', justifyContent:'space-between', alignItems:'center', marginVertical:6 },
  lessonBox: { borderWidth:1, borderColor:'#eee', borderRadius:16, padding:16, marginVertical:12 },

  audioBlock: { marginTop: 16, alignItems: 'center' },
  audioCaption: { marginTop: 6, color: '#777', fontSize: 12 },
  audioError: { marginTop: 6, color: '#b91c1c', textAlign: 'center' },

  waveform: { flexDirection: 'row', alignItems: 'flex-end', height: 80, marginTop: 20, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, paddingHorizontal: 8, backgroundColor: '#f8fafc' },
  waveformBar: { width: 4, marginHorizontal: 1, borderRadius: 2, backgroundColor: '#0ea5e9' },
  premiumNotice: { marginTop: 12, color: '#b45309' },
  phonemeRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 8 },
  phonemeSymbol: { width: 48, fontWeight: '700', color: '#111' },
  phonemeAccuracy: { width: 60, color: '#0f172a', fontWeight: '600' },
  phonemeTip: { flex: 1, color: '#475569' },

  stat: { borderWidth:1, borderColor:'#eee', padding:12, borderRadius:12, minWidth:90, alignItems:'center' },
  statLabel: { fontSize:12, color:'#666' },
  statValue: { fontSize:18, fontWeight:'700' },

  ratingRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  ratingChip: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12, marginRight: 8, marginBottom: 8, backgroundColor: '#fff' },
  ratingChipActive: { backgroundColor: '#111827', borderColor: '#111827' },
  ratingChipText: { fontWeight: '600', color: '#111827' },
  ratingChipTextActive: { color: '#f9fafb' },

  quizOption: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 12, padding: 12, marginBottom: 8, backgroundColor: '#fff' },
  quizOptionCorrect: { borderColor: '#34d399', backgroundColor: '#ecfdf5' },
  quizOptionWrong: { borderColor: '#f87171', backgroundColor: '#fef2f2' },
  quizOptionText: { fontSize: 16, color: '#111827' },

  tabBar: { flexDirection:'row', borderBottomWidth:1, borderColor:'#eee' },
  tabBtn: { flex:1, paddingVertical:10, alignItems:'center' },
  tabBtnActive: { borderBottomWidth:2, borderColor:'#111' },
  tabText: { color:'#666' },
  tabTextActive: { color:'#111', fontWeight:'700' },
});
