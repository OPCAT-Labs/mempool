// Fold Latin accents for typed names (e.g. Español) without removing vowel
// signs or voicing marks from scripts where they change the word.
export function languageText(value: string): string {
  return value.normalize('NFKC').toLowerCase().normalize('NFD')
    .replace(/([a-z])[\u0300-\u036f]+/g, '$1').normalize('NFC').trim();
}

type Choice = { code: string; aliases: string };

export function matchingLanguages<T extends Choice>(options: T[], query: string): T[] {
  const key = languageText(query);
  if (!key) { return options; }

  // Match a valid language code before testing a substring such as "en"
  // in "French". Regional/script variants use the available base language.
  const tag = /^([a-z]{2})(?:[-_][a-z]{4})?(?:[-_](?:[a-z]{2}|\d{3}))?$/.exec(key);
  const match = tag && options.find(option => option.code === tag[1]);
  if (match) { return [match]; }
  return options.filter(option => option.aliases.includes(key));
}
