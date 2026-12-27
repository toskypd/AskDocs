const STOPWORDS = new Set(
  (
    'a an and are as at be but by can do does for from has have how i if in is it its me my of on or our ' +
    'so that the their them then there these they this to was we what when where which who why will with you your'
  ).split(' '),
);

/** Lower-case word tokens with stopwords removed. Codes like `err-4012` are kept whole and also split. */
export function contentWords(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().match(/[\p{L}\p{N}]+(?:[-_.][\p{L}\p{N}]+)*/gu) ?? []) {
    if (raw.length > 1 && !STOPWORDS.has(raw)) out.push(stem(raw));
    if (/[-_.]/.test(raw)) {
      for (const part of raw.split(/[-_.]/))
        if (part.length > 1 && !STOPWORDS.has(part)) out.push(stem(part));
    }
  }
  return out;
}

function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}
