const TR = 'tr-TR';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fold(text) {
  return String(text ?? '')
    .toLocaleLowerCase(TR)
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const KEEP_UPPER = new Set([
  'ÖHO', 'ÖTA', 'EGO', 'AŞTİ', 'ODTÜ', 'TBMM', 'TCDD', 'ASKİ', 'SGK', 'PTT', 'MTA',
  'TOKİ', 'ATO', 'ASO', 'OSB', 'AVM', 'TRT', 'MEB', 'THY', 'KTÜ', 'TOBB', 'ETÜ', 'ASTİ',
  'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII',
]);
const KEEP_LOWER = new Set(['ve', 'ile', 'de', 'da']);

export function titleCase(text) {
  const s = String(text ?? '').trim();
  if (!s) return '';
  if (s !== s.toLocaleUpperCase(TR)) return s;
  return s.replace(/[\p{L}\p{N}]+/gu, (word, offset) => {
    if (KEEP_UPPER.has(word)) return word;
    if (/\d/.test(word) && word.length <= 3) return word;
    const lower = word.toLocaleLowerCase(TR);
    if (offset > 0 && KEEP_LOWER.has(lower)) return lower;
    return lower.charAt(0).toLocaleUpperCase(TR) + lower.slice(1);
  });
}

const CP1252_HIGH = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86,
  0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c,
  0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95,
  0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

const MOJIBAKE_HINT = /[ÃÄÅÂ][\u0080-ÿŒ-™]/;

export function fixMojibake(text) {
  if (typeof text !== 'string' || !MOJIBAKE_HINT.test(text)) return text;
  const bytes = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp < 0x100) bytes.push(cp);
    else if (CP1252_HIGH[cp] !== undefined) bytes.push(CP1252_HIGH[cp]);
    else return text;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return text;
  }
}

export function num(value) {
  if (value === null || value === undefined || value === '' || value === '-') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
