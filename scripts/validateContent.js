const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const contentDir = path.join(ROOT, 'content');
const manifestPath = path.join(contentDir, 'manifest.json');

function loadJSON(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function ensureMetadata(node, label, errors) {
  if (!node || typeof node !== 'object') {
    errors.push(`${label} is not an object.`);
    return;
  }
  const meta = node.metadata;
  if (!meta) {
    errors.push(`${label} missing metadata.`);
    return;
  }
  ['difficulty', 'ageRange', 'cefr'].forEach((key) => {
    if (!meta[key]) {
      errors.push(`${label} metadata missing ${key}.`);
    }
  });
}

function validateItem(item, label, errors) {
  ensureMetadata(item, label, errors);
  if (!item.prompt || typeof item.prompt !== 'string') {
    errors.push(`${label} missing prompt.`);
  }
  if (!item.localizations || typeof item.localizations !== 'object') {
    errors.push(`${label} missing localizations.`);
  } else {
    ['en', 'am'].forEach((locale) => {
      if (!item.localizations[locale]) {
        errors.push(`${label} missing ${locale} localization.`);
      }
    });
  }
  if (!Array.isArray(item.distractors)) {
    errors.push(`${label} missing distractors array.`);
  }
  switch (item.type) {
    case 'learn': {
      const hasContent = item.char || item.word || item.text;
      if (!hasContent) {
        errors.push(`${label} learn item missing char/word/text.`);
      }
      if (!item.latin) {
        errors.push(`${label} learn item missing latin transcription.`);
      }
      if (!item.audio || typeof item.audio !== 'object' || !item.audio.uri) {
        errors.push(`${label} learn item missing audio.uri.`);
      }
      break;
    }
    case 'choice': {
      if (!Array.isArray(item.choices) || item.choices.length < 2) {
        errors.push(`${label} choice item needs at least two choices.`);
      }
      if (!item.answer || !item.choices || !item.choices.includes(item.answer)) {
        errors.push(`${label} choice item answer must be one of the choices.`);
      }
      if (!item.distractors || item.distractors.length === 0) {
        errors.push(`${label} choice item requires distractors.`);
      }
      break;
    }
    case 'build': {
      if (!item.target) {
        errors.push(`${label} build item missing target.`);
      }
      if (!Array.isArray(item.pieces) || item.pieces.length === 0) {
        errors.push(`${label} build item missing pieces.`);
      }
      break;
    }
    default:
      errors.push(`${label} has unknown type ${item.type}.`);
  }
}

function validate() {
  const errors = [];
  if (!fs.existsSync(manifestPath)) {
    throw new Error('Missing manifest.json in content directory.');
  }
  const manifest = loadJSON(manifestPath);
  if (!manifest.units || !Array.isArray(manifest.units)) {
    throw new Error('manifest.units must be an array.');
  }

  manifest.units.forEach((entry) => {
    const modulePath = path.join(contentDir, entry.module);
    if (!fs.existsSync(modulePath)) {
      errors.push(`Module ${entry.module} not found for unit ${entry.id}.`);
      return;
    }
    const unit = loadJSON(modulePath);
    ensureMetadata(entry, `manifest entry ${entry.id}`, errors);
    ensureMetadata(unit, `unit ${unit.id}`, errors);

    if (!unit.lessons || !Array.isArray(unit.lessons) || unit.lessons.length === 0) {
      errors.push(`unit ${unit.id} missing lessons.`);
      return;
    }

    unit.lessons.forEach((lesson) => {
      ensureMetadata(lesson, `lesson ${unit.id}/${lesson.id}`, errors);
      if (!Array.isArray(lesson.items) || lesson.items.length === 0) {
        errors.push(`lesson ${unit.id}/${lesson.id} has no items.`);
        return;
      }
      lesson.items.forEach((item, idx) => {
        validateItem(item, `item ${unit.id}/${lesson.id}#${idx}`, errors);
      });
    });
  });

  if (errors.length) {
    console.error('Content validation failed:');
    errors.forEach((err) => console.error(` - ${err}`));
    process.exitCode = 1;
    return;
  }

  console.log(`Validated ${manifest.units.length} units successfully.`);
}

validate();
