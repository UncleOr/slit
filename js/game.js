// SLIT game data: boxes, items, rarities and the random roll.

export const RARITIES = {
  common:    { name: 'רגיל',     color: '#9aa4b2' },
  uncommon:  { name: 'לא רגיל',  color: '#22c55e' },
  rare:      { name: 'נדיר',     color: '#3b82f6' },
  epic:      { name: 'אפי',      color: '#a855f7' },
  legendary: { name: 'אגדי',     color: '#f59e0b' },
};
export const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

export const ITEMS = {
  coin:   { name: 'מטבע זהב',    rarity: 'common',    img: 'img/item-coin.webp',   use: 'בשביל לקנות קישוטים ופריטים בחנות', soon: true },
  gem:    { name: 'יהלום',        rarity: 'uncommon',  img: 'img/item-gem.webp',    use: 'מטבע נדיר לפריטים מיוחדים בחנות', soon: true },
  sword:  { name: 'חרב קסומה',    rarity: 'rare',      img: 'img/item-sword.webp',  use: 'פותחת משימות אתגר מיוחדות', soon: true },
  crown:  { name: 'כתר מלכותי',   rarity: 'epic',      img: 'img/item-crown.webp',  use: 'עיצוב זהב מיוחד לפרופיל שלך' },
  dragon: { name: 'דרקון אגדי',   rarity: 'legendary', img: 'img/item-dragon.webp', use: 'חיית מחמד שמופיעה בפרופיל שלך' },
};
export const ITEM_ORDER = ['coin', 'gem', 'sword', 'crown', 'dragon'];
const ITEM_BY_RARITY = { common: 'coin', uncommon: 'gem', rare: 'sword', epic: 'crown', legendary: 'dragon' };

export const BOXES = {
  wood:    { name: 'תיבת עץ',     cost: 20,  taps: 3,  img: 'img/box-wood.webp',    glow: '#d97706', odds: [60, 25, 10, 4, 1] },
  diamond: { name: 'תיבת יהלום',  cost: 50,  taps: 5,  img: 'img/box-diamond.webp', glow: '#38bdf8', odds: [40, 30, 18, 9, 3] },
  gold:    { name: 'תיבת זהב',    cost: 100, taps: 7,  img: 'img/box-gold.webp',    glow: '#facc15', odds: [25, 30, 25, 14, 6] },
  legend:  { name: 'תיבה אגדית',  cost: 200, taps: 10, img: 'img/box-legend.webp',  glow: '#d946ef', odds: [10, 20, 30, 25, 15] },
};
export const BOX_ORDER = ['wood', 'diamond', 'gold', 'legend'];

export function rollItem(boxId) {
  const odds = BOXES[boxId].odds;
  const total = odds.reduce((a, b) => a + b, 0);
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  let r = (buf[0] / 2 ** 32) * total;
  for (let i = 0; i < odds.length; i++) {
    if (r < odds[i]) return ITEM_BY_RARITY[RARITY_ORDER[i]];
    r -= odds[i];
  }
  return 'coin';
}

export const LEVELS = {
  easy:   { name: 'משימות קלות',    icon: '🧹', points: 5 },
  medium: { name: 'משימות בינוניות', icon: '🧽', points: 10 },
  hard:   { name: 'משימות קשות',    icon: '🏆', points: 20 },
};
export const LEVEL_ORDER = ['easy', 'medium', 'hard'];

// The tasks from Hod's plan, added when the app is set up.
export const DEFAULT_TASKS = [
  { title: 'לסדר את המיטה', level: 'easy' },
  { title: 'לאסוף צעצועים', level: 'easy' },
  { title: 'לסדר את שולחן הלימודים', level: 'easy' },
  { title: 'לסדר את החדר', level: 'medium' },
  { title: 'לעזור לערוך שולחן', level: 'medium' },
  { title: 'לסדר את התיק לבית הספר', level: 'medium' },
  { title: 'לעזור בניקיון הבית', level: 'hard' },
  { title: 'לסדר ארון שלם', level: 'hard' },
  { title: 'לעזור להכין ארוחת ערב', level: 'hard' },
];

// A manager can cancel a finished task for 24 hours after it was marked.
export const CANCEL_MS = 24 * 60 * 60 * 1000;

// Today's date in Israel as "2026-12-18" without zero padding ("2026-12-8").
// A task can be marked once a day; the rules check this key against the server clock.
export function dayKey(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${+p.year}-${+p.month}-${+p.day}`;
}

export const ROLES = {
  head:    { name: 'מנהל ראשי' },
  teacher: { name: 'מורה' },
  parent:  { name: 'הורה' },
  kid:     { name: 'ילד' },
};
