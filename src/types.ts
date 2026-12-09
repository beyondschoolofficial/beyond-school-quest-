export type WorldId = 'maths' | 'science' | 'geography';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type ScreenId =
  | 'welcome'
  | 'intro'
  | 'worlds'
  | 'difficulty'
  | 'playing'
  | 'results'
  | 'leaderboard';

export interface Question {
  id: string;
  world: WorldId;
  difficulty: Difficulty;
  topic: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  explanation: string;
}

export interface WorldInfo {
  id: WorldId;
  name: string;
  subtitle: string;
  topics: string[];
  accentHex: string;
  cardImage: string;
  icon: string;
}

export interface BadgeDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
}

export interface LeaderboardEntry {
  id: string;
  nickname: string;
  school?: string;
  grade?: string;
  world: WorldId;
  difficulty: Difficulty;
  score: number;
  accuracy: number;
  isPlayer?: boolean;
  timestamp: number;
}

export interface PlayerSaveData {
  schemaVersion: number;
  nickname: string;
  school: string;
  grade: string;
  introCompleted: boolean;
  muted: boolean;
  unlockedBadges: string[];
  completedWorlds: WorldId[];
  bestScores: Record<string, number>; // `${world}_${difficulty}` -> best score
  totalCorrect: number;
  totalQuizzes: number;
  leaderboard: LeaderboardEntry[];
}

export interface GameStateSnapshot {
  screen: 'title' | 'playing' | 'gameover';
  uiScreen: ScreenId;
  world: WorldId | null;
  difficulty: Difficulty | null;
  score: number;
  lives: number;
  combo: number;
  maxCombo: number;
  questionIndex: number;
  totalQuestions: number;
  timeLeft: number;
  correctCount: number;
  player: { x: number; y: number; z: number };
}

export interface GameHandle {
  state: GameStateSnapshot;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  startQuickPlay?: (world?: WorldId, difficulty?: Difficulty) => void;
  answerCurrent?: (optionIndex: number) => void;
  nextQuestion?: () => void;
}

declare global {
  interface Window {
    game?: GameHandle;
    pillowfort?: {
      storage?: {
        get<T = unknown>(key: string, defaultValue?: T): Promise<T | null>;
        set<T>(key: string, value: T): Promise<T>;
        delete(key: string): Promise<void>;
        clear(): Promise<void>;
        keys(): Promise<string[]>;
        onAutoSave(
          callback: (reason: string) => Record<string, unknown> | unknown | void,
          options?: { intervalMs?: number; key?: string }
        ): () => void;
      };
      gamepad?: {
        setControls?: (config: unknown) => void;
      };
    };
  }
}
