# Content Authoring Guidelines

Use this checklist whenever you add or update learning content:

1. **Register the unit** in `manifest.json`. Give it a unique `id`, point to the JSON file, and include baseline metadata (`difficulty`, `ageRange`, `cefr`).
2. **Provide metadata everywhere.** Units, lessons, and each individual item must define a `metadata` object with the three required keys.
3. **Author localized copy.** Every item needs a `prompt` plus `localizations` with at least `en` and `am` keys. Use clear learner-friendly language.
4. **Add distractors intentionally.** For `choice` interactions list all incorrect options in `distractors`. For `build` interactions include any misleading pieces there. `learn` items may use an empty array.
5. **Guarantee completeness.** Items must supply the fields that the UI expects:
   - `learn`: `word`/`char`/`text` as appropriate, `latin`, optional `meaning`, **and an `audio` object**. The audio payload should contain at least a `uri` (HTTPS or Expo asset) and can include a descriptive `label` for attribution. Every character/word shown in a learn card needs native audio so Lesson playback can surface it automatically.
   - `choice`: `choices` array with the correct `answer` also present in the list.
   - `build`: `target` string and `pieces` array that contains each character needed.
6. **Run `npm test`.** The automated validator will block publishing when metadata, prompts, distractors, or localization strings are missing.

Following these rules keeps lessons discoverable in `Learn` and playable in `Lesson` without extra code changes.
