import type { LeaderboardEntry, PlayerSaveData, WorldId } from './types';

const SAVE_KEY = 'beyond_school_quest_save_v1';
const memoryFallback = new Map<string, string>();

export function createDefaultSave(): PlayerSaveData {
  return {
    schemaVersion: 2,
    nickname: '',
    school: '',
    grade: '',
    introCompleted: false,
    muted: false,
    unlockedBadges: [],
    completedWorlds: [],
    bestScores: {},
    totalCorrect: 0,
    totalQuizzes: 0,
    leaderboard: [],
  };
}

function safeLocalGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memoryFallback.get(key) ?? null;
  }
}

function safeLocalSet(key: string, val: string): void {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    memoryFallback.set(key, val);
  }
}

function hydrateSave(raw: unknown): PlayerSaveData {
  const def = createDefaultSave();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Partial<PlayerSaveData>;
  const validWorlds: WorldId[] = ['maths', 'science', 'geography'];
  const completedWorlds = Array.isArray(obj.completedWorlds)
    ? obj.completedWorlds.filter((w): w is WorldId => validWorlds.includes(w as WorldId))
    : [];
  const unlockedBadges = Array.isArray(obj.unlockedBadges)
    ? obj.unlockedBadges.filter((b): b is string => typeof b === 'string')
    : [];
  // Only retain actual player-provided entries (filter out any legacy fictional seeded entries)
  const leaderboard = Array.isArray(obj.leaderboard)
    ? obj.leaderboard
        .filter(
          (e): e is LeaderboardEntry =>
            Boolean(
              e &&
                typeof e.nickname === 'string' &&
                e.nickname.trim().length > 0 &&
                Number.isFinite(e.score) &&
                !String(e.id ?? '').startsWith('seed_')
            )
        )
        .map((e) => ({
          ...e,
          nickname: e.nickname.trim().slice(0, 24),
          school: typeof e.school === 'string' && e.school.trim() ? e.school.trim().slice(0, 48) : undefined,
          grade: typeof e.grade === 'string' && e.grade.trim() ? e.grade.trim().slice(0, 20) : undefined,
        }))
    : [];
  const bestScores: Record<string, number> = {};
  if (obj.bestScores && typeof obj.bestScores === 'object') {
    for (const [k, v] of Object.entries(obj.bestScores)) {
      if (Number.isFinite(v)) bestScores[k] = Number(v);
    }
  }
  const savedNick =
    typeof obj.nickname === 'string' && obj.nickname.trim().length > 0 && obj.nickname.trim() !== 'StarExplorer'
      ? obj.nickname.trim().slice(0, 24)
      : '';
  return {
    ...def,
    nickname: savedNick,
    school: typeof obj.school === 'string' ? obj.school.trim().slice(0, 48) : '',
    grade: typeof obj.grade === 'string' ? obj.grade.trim().slice(0, 20) : '',
    introCompleted: Boolean(obj.introCompleted),
    muted: Boolean(obj.muted),
    unlockedBadges,
    completedWorlds,
    bestScores,
    totalCorrect: Number.isFinite(obj.totalCorrect) ? Number(obj.totalCorrect) : 0,
    totalQuizzes: Number.isFinite(obj.totalQuizzes) ? Number(obj.totalQuizzes) : 0,
    leaderboard,
  };
}

export class PlatformStorage {
  private data: PlayerSaveData = createDefaultSave();
  private unsubAutoSave: (() => void) | null = null;

  get snapshot(): PlayerSaveData {
    return this.data;
  }

  async hydrate(): Promise<PlayerSaveData> {
    try {
      const pfStorage = window.pillowfort?.storage;
      if (pfStorage) {
        const loaded = await Promise.race([
          pfStorage.get<PlayerSaveData>(SAVE_KEY, undefined),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 600)),
        ]);
        if (loaded) {
          this.data = hydrateSave(loaded);
        }
        if (pfStorage.onAutoSave && !this.unsubAutoSave) {
          this.unsubAutoSave = pfStorage.onAutoSave(() => ({ [SAVE_KEY]: this.data }), {
            intervalMs: 15000,
          });
        }
        return this.data;
      }
      const raw = safeLocalGet(SAVE_KEY);
      if (raw) {
        this.data = hydrateSave(JSON.parse(raw));
      }
    } catch {
      this.data = createDefaultSave();
    }
    return this.data;
  }

  async save(next?: Partial<PlayerSaveData>): Promise<void> {
    if (next) {
      this.data = { ...this.data, ...next };
    }
    try {
      const pfStorage = window.pillowfort?.storage;
      if (pfStorage) {
        await pfStorage.set(SAVE_KEY, this.data);
      } else {
        safeLocalSet(SAVE_KEY, JSON.stringify(this.data));
      }
    } catch {
      // Ignore storage errors in restricted environments
    }
  }

  addLeaderboardEntry(entry: Omit<LeaderboardEntry, 'id' | 'timestamp'>): LeaderboardEntry {
    const full: LeaderboardEntry = {
      ...entry,
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      isPlayer: true,
    };
    const merged = [...this.data.leaderboard, full]
      .sort((a, b) => b.score - a.score)
      .slice(0, 30);
    this.data = { ...this.data, leaderboard: merged };
    void this.save();
    return full;
  }

  dispose(): void {
    if (this.unsubAutoSave) {
      this.unsubAutoSave();
      this.unsubAutoSave = null;
    }
  }
}
