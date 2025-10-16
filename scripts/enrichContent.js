const fs = require('fs');
const path = require('path');

const unitsDir = path.join(__dirname, '..', 'content', 'units');

const goalTagsByUnit = {
  'A1-Fidel-HA': ['alphabet', 'foundation'],
  'A1-Fidel-LA': ['alphabet', 'foundation'],
  'A1-Fidel-MA': ['alphabet', 'foundation'],
  'A1-Fidel-SA': ['alphabet', 'foundation'],
  'A1-Fidel-QA': ['alphabet', 'foundation'],
  'A1-Fidel-NA': ['alphabet', 'foundation'],
  'A1-Drills-Syllables': ['alphabet', 'practice'],
  'A1-Vocab-Greetings': ['conversation', 'travel'],
  'A1-Vocab-Food': ['travel', 'daily-life'],
  'A1-Grammar-Pronouns': ['grammar', 'fluency'],
  'A1-Story-Merkato': ['culture', 'listening'],
};

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

const parseAge = (value) => {
  if (!value) return { label: 'all', min: 0 };
  if (typeof value === 'number') return { label: `${value}+`, min: value };
  const match = String(value).match(/(\d+)/);
  if (!match) return { label: String(value), min: 0 };
  return { label: String(value).trim(), min: parseInt(match[1], 10) };
};

const buildLessonKidCopy = (unit, lesson) => {
  return lesson.scaffolding?.kidCopy || `Let's explore ${lesson.title} together! Say the words out loud and have fun.`;
};

const buildLessonAdultNotes = (unit, lesson) => {
  return lesson.scaffolding?.adultNotes || `Focus on the nuances in “${lesson.title}”. Pay attention to pronunciation and usage.`;
};

const buildItemScaffolding = (lesson, item) => {
  if (item.scaffolding) return item.scaffolding;
  const word = item.word || item.target || '';
  const meaning = item.meaning || item.prompt || '';
  switch (item.type) {
    case 'learn':
      return {
        kidCopy: word
          ? `Say “${word}” with a smile! It means ${meaning}. Try clapping the beats as you say it.`
          : `Listen and repeat after the coach.`,
        adultNotes: word
          ? `“${word}” translates to ${meaning}. Notice the tone and any polite endings as you practice.`
          : `Review the phrase carefully and pay attention to stress patterns.`,
      };
    case 'choice':
      return {
        kidCopy: `Tap the answer that best matches the clue. Trust your ears!`,
        adultNotes: `Evaluate each choice carefully and pick the response that fits the prompt.`,
      };
    case 'build':
      return {
        kidCopy: `Arrange the pieces to build the word. Say it aloud when you finish!`,
        adultNotes: `Assemble the characters in order. Think about syllable structure as you rebuild the word.`,
      };
    default:
      return {
        kidCopy: `Have a go and celebrate each step you get right!`,
        adultNotes: `Work through the prompt deliberately and reflect on any tricky parts.`,
      };
  }
};

fs.readdirSync(unitsDir).forEach((file) => {
  if (!file.endsWith('.json')) return;
  const fullPath = path.join(unitsDir, file);
  const data = readJson(fullPath);
  const unitId = data.id;
  const ageInfo = parseAge(data.metadata?.ageRange);
  const difficulty = data.metadata?.difficulty || 'beginner';
  data.recommended = data.recommended || {
    age: ageInfo,
    difficulty,
    goals: goalTagsByUnit[unitId] || ['general'],
  };
  data.metadata = {
    ...(data.metadata || {}),
    goals: data.metadata?.goals || goalTagsByUnit[unitId] || ['general'],
  };
  data.lessons = (data.lessons || []).map((lesson) => {
    const lessonAgeInfo = parseAge(lesson.metadata?.ageRange || ageInfo.label);
    const lessonDifficulty = lesson.metadata?.difficulty || difficulty;
    const recommended = {
      age: lesson.recommended?.age || lessonAgeInfo,
      difficulty: lesson.recommended?.difficulty || lessonDifficulty,
    };
    return {
      ...lesson,
      scaffolding: {
        kidCopy: buildLessonKidCopy(data, lesson),
        adultNotes: buildLessonAdultNotes(data, lesson),
      },
      recommended,
      items: (lesson.items || []).map((item) => ({
        ...item,
        recommended: item.recommended || {
          age: parseAge(item.metadata?.ageRange || lessonAgeInfo.label),
          difficulty: item.metadata?.difficulty || lessonDifficulty,
        },
        scaffolding: buildItemScaffolding(lesson, item),
      })),
    };
  });
  writeJson(fullPath, data);
});
