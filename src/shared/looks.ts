/** Wob customisation. Earned by playing; nothing is sold. */

export interface Look {
  color: string;
  hat: string;
  face: string;
}

export interface Progress {
  finishes: number;
  golds: number;
  bestStreak: number;
  /** Days finished as the top climber. */
  tops?: number;
}

interface Item {
  id: string;
  name: string;
  /** Plain words for how to earn it. Empty when it is free. */
  how: string;
  earned: (p: Progress) => boolean;
}

const free = () => true;

export const COLORS: (Item & { hex: string })[] = [
  { id: 'mint', name: 'Mint', hex: '#4fc3a1', how: '', earned: free },
  { id: 'sky', name: 'Sky', hex: '#5aa9ff', how: '', earned: free },
  { id: 'berry', name: 'Berry', hex: '#e8578c', how: '', earned: free },
  { id: 'lilac', name: 'Lilac', hex: '#b48cf2', how: '', earned: free },
  { id: 'lemon', name: 'Lemon', hex: '#f2d14b', how: '', earned: free },
  { id: 'peach', name: 'Peach', hex: '#ffb38a', how: '', earned: free },
  { id: 'grape', name: 'Grape', hex: '#6d4fc2', how: 'Reach a 3 day streak', earned: (p) => p.bestStreak >= 3 },
  { id: 'moss', name: 'Moss', hex: '#7aa64a', how: 'Reach a 7 day streak', earned: (p) => p.bestStreak >= 7 },
  { id: 'gold', name: 'Gold', hex: '#e9a915', how: 'Reach a 14 day streak', earned: (p) => p.bestStreak >= 14 },
  { id: 'snow', name: 'Snow', hex: '#f4f1ea', how: 'Reach a 30 day streak', earned: (p) => p.bestStreak >= 30 },
];

export const HATS: Item[] = [
  { id: 'none', name: 'No hat', how: '', earned: free },
  { id: 'beanie', name: 'Beanie', how: 'Reach the summit once', earned: (p) => p.finishes >= 1 },
  { id: 'party', name: 'Party hat', how: 'Reach a 3 day streak', earned: (p) => p.bestStreak >= 3 },
  { id: 'cone', name: 'Cone', how: 'Climb at gold pace', earned: (p) => p.golds >= 1 },
  { id: 'phones', name: 'Headphones', how: 'Reach a 7 day streak', earned: (p) => p.bestStreak >= 7 },
  { id: 'crown', name: 'Crown', how: 'Finish a day at the top, or climb at gold pace on 5 days', earned: (p) => p.golds >= 5 || (p.tops ?? 0) >= 1 },
];

export const FACES: Item[] = [
  { id: 'happy', name: 'Happy', how: '', earned: free },
  { id: 'brave', name: 'Brave', how: '', earned: free },
  { id: 'sleepy', name: 'Sleepy', how: '', earned: free },
];

export const DEFAULT_LOOK: Look = { color: 'mint', hat: 'none', face: 'happy' };

export const colorHex = (id: string): string => COLORS.find((c) => c.id === id)?.hex ?? COLORS[0]!.hex;

export function owned(p: Progress): string[] {
  return [...COLORS, ...HATS, ...FACES].filter((item) => item.earned(p)).map((item) => item.id);
}

/** A look the player is allowed to wear, falling back item by item. */
export function allowedLook(want: Partial<Look>, p: Progress): Look {
  const has = new Set(owned(p));
  const ok = (list: Item[], id: string | undefined, fallback: string) =>
    id && list.some((i) => i.id === id) && has.has(id) ? id : fallback;
  return {
    color: ok(COLORS, want.color, DEFAULT_LOOK.color),
    hat: ok(HATS, want.hat, DEFAULT_LOOK.hat),
    face: ok(FACES, want.face, DEFAULT_LOOK.face),
  };
}

export const packLook = (l: Look): string => `${l.color}|${l.hat}|${l.face}`;
export function readLook(text: string | undefined): Look {
  const [color, hat, face] = (text ?? '').split('|');
  return {
    color: COLORS.some((c) => c.id === color) ? color! : DEFAULT_LOOK.color,
    hat: HATS.some((h) => h.id === hat) ? hat! : DEFAULT_LOOK.hat,
    face: FACES.some((f) => f.id === face) ? face! : DEFAULT_LOOK.face,
  };
}

/** Items newly earned between two progress snapshots, for the finish screen. */
export function newlyEarned(before: Progress, after: Progress): string[] {
  const had = new Set(owned(before));
  return [...COLORS, ...HATS].filter((i) => i.earned(after) && !had.has(i.id)).map((i) => i.name);
}
