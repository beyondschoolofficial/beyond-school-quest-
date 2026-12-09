import { AudioManager } from './audio';
import {
  BADGES,
  DIFFICULTY_CONFIG,
  WORLDS,
} from './data/badges';
import { selectRoundQuestions } from './data/questions';
import { PlatformStorage } from './platform';
import { Scene3D } from './scene3d';
import type {
  Difficulty,
  GameStateSnapshot,
  Question,
  ScreenId,
  WorldId,
} from './types';

const QUESTIONS_PER_ROUND = 8;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeText(raw: string, maxLen: number): string {
  return raw
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export class QuizGameController {
  private root: HTMLElement;
  private navBar: HTMLElement;
  private scene3d: Scene3D;
  private audio: AudioManager;
  private storage: PlatformStorage;

  private uiScreen: ScreenId = 'welcome';
  private selectedWorld: WorldId | null = null;
  private selectedDifficulty: Difficulty | null = null;

  // Active quiz state
  private questions: Question[] = [];
  private questionIndex = 0;
  private score = 0;
  private speedBonusTotal = 0;
  private combo = 0;
  private maxCombo = 0;
  private correctCount = 0;
  private fastAnswerUnlocked = false;
  private timeLeft = 0;
  private maxTime = 20;
  private lastTickSecond = -1;
  private answered = false;
  private selectedOption: number | null = null;
  private lastPointsEarned = 0;
  private newlyUnlockedBadges: string[] = [];
  private lastEntryId: string | null = null;

  // Leaderboard UI filter
  private leaderboardTab: 'scores' | 'badges' = 'scores';
  private leaderboardWorldFilter: 'all' | WorldId = 'all';

  private paused = false;
  private timerRaf = 0;
  private lastFrameMs = 0;

  constructor(
    root: HTMLElement,
    navBar: HTMLElement,
    scene3d: Scene3D,
    audio: AudioManager,
    storage: PlatformStorage
  ) {
    this.root = root;
    this.navBar = navBar;
    this.scene3d = scene3d;
    this.audio = audio;
    this.storage = storage;

    window.addEventListener('keydown', this.handleKeyDown);
    this.lastFrameMs = performance.now();
    this.timerRaf = requestAnimationFrame(this.tickLoop);

    this.render();
  }

  getSnapshot(): GameStateSnapshot {
    const screenMap: Record<ScreenId, 'title' | 'playing' | 'gameover'> = {
      welcome: 'title',
      intro: 'playing',
      worlds: 'playing',
      difficulty: 'playing',
      playing: 'playing',
      results: 'gameover',
      leaderboard: 'title',
    };
    return {
      screen: screenMap[this.uiScreen],
      uiScreen: this.uiScreen,
      world: this.selectedWorld,
      difficulty: this.selectedDifficulty,
      score: this.score,
      lives: Math.max(0, 3 - (this.questionIndex + (this.answered ? 1 : 0) - this.correctCount)),
      combo: this.combo,
      maxCombo: this.maxCombo,
      questionIndex: this.questionIndex,
      totalQuestions: this.questions.length,
      timeLeft: Math.round(this.timeLeft * 10) / 10,
      correctCount: this.correctCount,
      player: this.scene3d.getCameraPosition(),
    };
  }

  stepLogic(dt: number): void {
    if (this.paused) return;
    if (this.uiScreen === 'playing' && !this.answered && this.questions.length > 0) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const sec = Math.ceil(this.timeLeft);
      if (sec <= 5 && sec > 0 && sec !== this.lastTickSecond) {
        this.lastTickSecond = sec;
        this.audio.play('tick');
      }
      this.updateTimerDom();
      if (this.timeLeft <= 0) {
        this.submitAnswer(-1); // Timeout
      }
    }
  }

  private tickLoop = (now: number): void => {
    this.timerRaf = requestAnimationFrame(this.tickLoop);
    const dt = Math.min((now - this.lastFrameMs) / 1000, 0.05);
    this.lastFrameMs = now;
    if (dt > 0) {
      this.stepLogic(dt);
    }
  };

  setPaused(p: boolean): void {
    this.paused = p;
    this.scene3d.setPaused(p);
  }

  startQuickPlay(world: WorldId = 'maths', difficulty: Difficulty = 'easy'): void {
    this.audio.unlock();
    this.selectedWorld = world;
    this.selectedDifficulty = difficulty;
    this.beginQuiz();
  }

  private goTo(screen: ScreenId): void {
    this.uiScreen = screen;
    if (
      screen === 'welcome' ||
      screen === 'intro' ||
      screen === 'worlds' ||
      screen === 'leaderboard'
    ) {
      this.scene3d.focusCamera('hub', 1.0);
    } else if (screen === 'difficulty' || screen === 'playing') {
      if (this.selectedWorld) {
        this.scene3d.focusCamera(this.selectedWorld, 1.05);
      }
    } else if (screen === 'results') {
      this.scene3d.focusCamera('victory', 1.25);
    }
    this.render();
  }

  private beginQuiz(): void {
    if (!this.selectedWorld || !this.selectedDifficulty) return;
    const cfg = DIFFICULTY_CONFIG[this.selectedDifficulty];
    this.questions = selectRoundQuestions(
      this.selectedWorld,
      this.selectedDifficulty,
      QUESTIONS_PER_ROUND
    );
    this.questionIndex = 0;
    this.score = 0;
    this.speedBonusTotal = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.correctCount = 0;
    this.fastAnswerUnlocked = false;
    this.newlyUnlockedBadges = [];
    this.lastEntryId = null;
    this.maxTime = cfg.timePerQuestion;
    this.timeLeft = this.maxTime;
    this.lastTickSecond = -1;
    this.answered = false;
    this.selectedOption = null;
    this.lastPointsEarned = 0;

    this.audio.play('whoosh');
    this.goTo('playing');
  }

  public submitAnswer(optionIndex: number): void {
    if (this.uiScreen !== 'playing' || this.answered) return;
    const q = this.questions[this.questionIndex];
    if (!q || !this.selectedWorld || !this.selectedDifficulty) return;

    this.answered = true;
    this.selectedOption = optionIndex;

    const isCorrect = optionIndex === q.correctIndex;
    const cfg = DIFFICULTY_CONFIG[this.selectedDifficulty];

    if (isCorrect) {
      this.correctCount++;
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);

      const multiplier = this.getComboMultiplier(this.combo);
      const speedBonus = Math.round((this.timeLeft / this.maxTime) * 100);
      this.speedBonusTotal += speedBonus;
      const earned = Math.round((cfg.basePoints + speedBonus) * multiplier);
      this.score += earned;
      this.lastPointsEarned = earned;

      if (this.timeLeft / this.maxTime >= 0.75) {
        this.fastAnswerUnlocked = true;
      }

      this.audio.play(this.combo >= 3 ? 'combo' : 'correct');
      this.scene3d.triggerAnswerFeedback(this.selectedWorld, true);
    } else {
      this.combo = 0;
      this.lastPointsEarned = 0;
      this.audio.play('wrong');
      this.scene3d.triggerAnswerFeedback(this.selectedWorld, false);
    }

    this.render();
  }

  public nextQuestion(): void {
    if (this.uiScreen !== 'playing' || !this.answered) return;
    this.audio.play('click');

    if (this.questionIndex + 1 >= this.questions.length) {
      this.finishQuiz();
      return;
    }

    this.questionIndex++;
    this.timeLeft = this.maxTime;
    this.lastTickSecond = -1;
    this.answered = false;
    this.selectedOption = null;
    this.lastPointsEarned = 0;
    this.render();
  }

  private finishQuiz(): void {
    if (!this.selectedWorld || !this.selectedDifficulty) return;
    const accuracy = Math.round((this.correctCount / Math.max(1, this.questions.length)) * 100);
    const save = this.storage.snapshot;

    const key = `${this.selectedWorld}_${this.selectedDifficulty}`;
    const prevBest = save.bestScores[key] ?? 0;
    const nextBestScores = {
      ...save.bestScores,
      [key]: Math.max(prevBest, this.score),
    };

    const nextCompletedWorlds = save.completedWorlds.includes(this.selectedWorld)
      ? save.completedWorlds
      : [...save.completedWorlds, this.selectedWorld];

    // Evaluate badges
    const existing = new Set(save.unlockedBadges);
    const fresh: string[] = [];
    const unlock = (id: string) => {
      if (!existing.has(id)) {
        existing.add(id);
        fresh.push(id);
      }
    };

    unlock('first_quest');
    if (this.selectedWorld === 'maths' && accuracy >= 75) unlock('maths_monarch');
    if (this.selectedWorld === 'science' && accuracy >= 75) unlock('lab_genius');
    if (this.selectedWorld === 'geography' && accuracy >= 75) unlock('globe_trotter');
    if (this.maxCombo >= 5) unlock('combo_spark');
    if (this.fastAnswerUnlocked) unlock('speed_scholar');
    if (accuracy === 100) unlock('flawless');
    if (nextCompletedWorlds.length >= 3) unlock('beyond_scholar');

    this.newlyUnlockedBadges = fresh;

    const displayName = save.nickname.trim() || 'Explorer';
    const entry = this.storage.addLeaderboardEntry({
      nickname: displayName,
      school: save.school.trim() || undefined,
      grade: save.grade.trim() || undefined,
      world: this.selectedWorld,
      difficulty: this.selectedDifficulty,
      score: this.score,
      accuracy,
    });
    this.lastEntryId = entry.id;

    void this.storage.save({
      bestScores: nextBestScores,
      completedWorlds: nextCompletedWorlds,
      unlockedBadges: Array.from(existing),
      totalCorrect: save.totalCorrect + this.correctCount,
      totalQuizzes: save.totalQuizzes + 1,
    });

    this.audio.play(fresh.length > 0 ? 'badge' : 'victory');
    this.scene3d.triggerConfetti(null, 75);
    this.goTo('results');
  }

  private getComboMultiplier(combo: number): number {
    if (combo >= 5) return 3.0;
    if (combo === 4) return 2.5;
    if (combo === 3) return 2.0;
    if (combo === 2) return 1.5;
    return 1.0;
  }

  private updateTimerDom(): void {
    const bar = document.getElementById('quiz-timer-fill');
    const txt = document.getElementById('quiz-timer-text');
    const wrap = document.getElementById('quiz-timer-wrap');
    if (!bar || !txt || !wrap) return;
    const pct = Math.max(0, Math.min(100, (this.timeLeft / this.maxTime) * 100));
    bar.style.width = `${pct}%`;
    txt.textContent = `${Math.ceil(this.timeLeft)}s`;
    if (this.timeLeft <= 5) {
      wrap.classList.add('urgent');
    } else {
      wrap.classList.remove('urgent');
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.paused) return;
    // Do not intercept typing in text inputs
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
      return;
    }
    if (e.key === 'm' || e.key === 'M') {
      const m = this.audio.toggleMute();
      void this.storage.save({ muted: m });
      this.renderNavBar();
      return;
    }
    if (this.uiScreen === 'playing') {
      if (!this.answered) {
        if (['1', '2', '3', '4'].includes(e.key)) {
          this.submitAnswer(Number(e.key) - 1);
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.nextQuestion();
      }
    }
  };

  private renderNavBar(): void {
    const muted = this.audio.isMuted;
    const save = this.storage.snapshot;
    const showBack = this.uiScreen !== 'welcome';
    const isIntro = this.uiScreen === 'intro';
    const showExplorerPill =
      !isIntro && this.uiScreen !== 'welcome' && save.nickname.trim().length > 0;

    this.navBar.innerHTML = `
      <div class="nav-left">
        ${
          showBack
            ? `<button class="pill-btn" id="nav-home-btn" aria-label="${isIntro ? 'Back' : 'Home'}">${
                isIntro ? '← Back' : '🏠 Worlds'
              }</button>`
            : `<span class="brand-pill">✨ BEYOND SCHOOL QUEST</span>`
        }
        ${
          showExplorerPill
            ? `<button class="pill-btn explorer-pill" id="nav-profile-btn" title="Update Explorer Details">🧑‍🚀 ${escapeHtml(save.nickname)}</button>`
            : ''
        }
      </div>
      <div class="nav-right">
        <button class="pill-btn" id="nav-board-btn" aria-label="Leaderboard & Badges">🏆 Ranks</button>
        <button class="pill-btn icon-only" id="nav-mute-btn" aria-label="${muted ? 'Unmute Sound' : 'Mute Sound'}">
          ${muted ? '🔇' : '🔊'}
        </button>
      </div>
    `;

    this.navBar.querySelector('#nav-home-btn')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.play('click');
      if (this.uiScreen === 'intro' || this.uiScreen === 'worlds') {
        this.goTo('welcome');
      } else {
        this.goTo('worlds');
      }
    });

    this.navBar.querySelector('#nav-profile-btn')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.play('click');
      this.goTo('intro');
    });

    this.navBar.querySelector('#nav-board-btn')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.play('click');
      this.leaderboardTab = 'scores';
      this.goTo('leaderboard');
    });

    this.navBar.querySelector('#nav-mute-btn')?.addEventListener('click', () => {
      const m = this.audio.toggleMute();
      void this.storage.save({ muted: m });
      this.renderNavBar();
    });
  }

  render(): void {
    this.renderNavBar();

    if (this.uiScreen === 'welcome') {
      this.renderWelcome();
    } else if (this.uiScreen === 'intro') {
      this.renderIntro();
    } else if (this.uiScreen === 'worlds') {
      this.renderWorlds();
    } else if (this.uiScreen === 'difficulty') {
      this.renderDifficulty();
    } else if (this.uiScreen === 'playing') {
      this.renderPlaying();
    } else if (this.uiScreen === 'results') {
      this.renderResults();
    } else if (this.uiScreen === 'leaderboard') {
      this.renderLeaderboard();
    }
  }

  private renderWelcome(): void {
    const save = this.storage.snapshot;
    this.root.innerHTML = `
      <section class="screen-wrap welcome-screen">
        <div class="hero-card">
          <div class="hero-kicker">✨ 3D EDUCATIONAL ADVENTURE</div>
          <h1 class="hero-title">Welcome to Beyond School Quiz Adventure!</h1>
          <p class="hero-tagline">BEYOND SCHOOL – LEARN. PLAY. DISCOVER. GO BEYOND.</p>
          <p class="hero-desc">
            Explore three magical 3D worlds — <strong>Maths Kingdom</strong>,
            <strong>Science Explorer</strong>, and <strong>Geography Explorer</strong>.
            Beat the clock, build blazing combos, and unlock scholar badges!
          </p>
          <div class="hero-actions">
            <button class="cta-btn primary-cta" id="btn-start-adventure">
              🚀 Start Adventure
            </button>
            <button class="cta-btn secondary-cta" id="btn-open-leaderboard">
              🏆 Leaderboard
            </button>
            <button class="cta-btn secondary-cta" id="btn-open-badges">
              🎖️ Badges (${save.unlockedBadges.length}/${BADGES.length})
            </button>
          </div>
        </div>
      </section>
    `;

    this.root.querySelector('#btn-start-adventure')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.play('whoosh');
      this.goTo('intro');
    });
    this.root.querySelector('#btn-open-leaderboard')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.play('click');
      this.leaderboardTab = 'scores';
      this.goTo('leaderboard');
    });
    this.root.querySelector('#btn-open-badges')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.play('click');
      this.leaderboardTab = 'badges';
      this.goTo('leaderboard');
    });
  }

  private renderIntro(): void {
    const save = this.storage.snapshot;
    this.root.innerHTML = `
      <section class="screen-wrap intro-screen">
        <div class="intro-card">
          <div class="intro-layout">
            <div class="intro-character-col">
              <div class="intro-explorer-halo" aria-hidden="true"></div>
              <img
                src="assets/images/student_explorer.png"
                alt="Friendly 3D animated student explorer waving hello"
                class="intro-explorer-img"
              />
              <div class="intro-speech-pill">Hi Explorer! Ready? ✨</div>
            </div>

            <div class="intro-form-col">
              <h1 class="intro-title">READY TO BEGIN YOUR ADVENTURE?</h1>
              <p class="intro-subtitle">Let's see which school will shine on our leaderboard!</p>

              <div class="intro-fields">
                <div class="intro-field">
                  <label class="intro-label" for="intro-name-input">
                    <span>What name would you like to play with?</span>
                  </label>
                  <input
                    id="intro-name-input"
                    class="intro-input"
                    type="text"
                    maxlength="24"
                    value="${escapeHtml(save.nickname)}"
                    placeholder="e.g. Alex, StarExplorer..."
                    autocomplete="off"
                  />
                </div>

                <div class="intro-field">
                  <label class="intro-label" for="intro-school-input">
                    <span>Which school are you representing?</span>
                    <span class="optional-tag">Optional</span>
                  </label>
                  <input
                    id="intro-school-input"
                    class="intro-input"
                    type="text"
                    maxlength="48"
                    value="${escapeHtml(save.school)}"
                    placeholder="e.g. St. Xavier's High School"
                    autocomplete="off"
                  />
                </div>

                <div class="intro-field">
                  <label class="intro-label" for="intro-grade-input">
                    <span>Which grade are you in?</span>
                    <span class="optional-tag">Optional</span>
                  </label>
                  <input
                    id="intro-grade-input"
                    class="intro-input"
                    type="text"
                    maxlength="20"
                    value="${escapeHtml(save.grade)}"
                    placeholder="e.g. Grade 7"
                    autocomplete="off"
                  />
                </div>
              </div>

              <p class="intro-note">
                Your chosen display name, school (if provided) and game achievements may appear on the leaderboard.
              </p>

              <div class="intro-cta-wrap">
                <button class="cta-btn primary-cta intro-cta-btn" id="btn-lets-play">
                  🚀 LET'S PLAY!
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    `;

    const submitIntro = () => {
      const nameInput = this.root.querySelector<HTMLInputElement>('#intro-name-input');
      const schoolInput = this.root.querySelector<HTMLInputElement>('#intro-school-input');
      const gradeInput = this.root.querySelector<HTMLInputElement>('#intro-grade-input');

      const rawName = sanitizeText(nameInput?.value ?? '', 24);
      const nickname = rawName.length > 0 ? rawName : 'Explorer';
      const school = sanitizeText(schoolInput?.value ?? '', 48);
      const grade = sanitizeText(gradeInput?.value ?? '', 20);

      void this.storage.save({
        nickname,
        school,
        grade,
        introCompleted: true,
      });

      this.audio.unlock();
      this.audio.play('whoosh');
      this.goTo('worlds');
    };

    this.root.querySelector('#btn-lets-play')?.addEventListener('click', submitIntro);
    this.root.querySelectorAll<HTMLInputElement>('.intro-input').forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitIntro();
        }
      });
    });
  }

  private renderWorlds(): void {
    const save = this.storage.snapshot;
    const cardsHtml = WORLDS.map((w) => {
      const done = save.completedWorlds.includes(w.id);
      const best = Math.max(
        save.bestScores[`${w.id}_easy`] ?? 0,
        save.bestScores[`${w.id}_medium`] ?? 0,
        save.bestScores[`${w.id}_hard`] ?? 0
      );
      return `
        <article class="world-card" data-world="${w.id}" style="--world-accent:${w.accentHex}">
          <div class="world-card-img-wrap">
            <img src="${w.cardImage}" alt="${w.name}" class="world-card-img" />
            <span class="world-icon-badge">${w.icon}</span>
            ${done ? `<span class="world-done-badge">✓ Explored</span>` : ''}
          </div>
          <div class="world-card-body">
            <h2 class="world-card-title">${w.name}</h2>
            <p class="world-card-sub">${w.subtitle}</p>
            <div class="topic-chips">
              ${w.topics.map((t) => `<span class="topic-chip">${t}</span>`).join('')}
            </div>
            <div class="world-card-footer">
              <span class="world-best">${best > 0 ? `Best: ${best} pts` : 'Ready to explore!'}</span>
              <span class="world-enter-btn">Enter World →</span>
            </div>
          </div>
        </article>
      `;
    }).join('');

    this.root.innerHTML = `
      <section class="screen-wrap worlds-screen">
        <div class="section-header">
          <h2 class="section-title">Choose Your Adventure World</h2>
          <p class="section-sub">Select a 3D realm to begin your educational quest</p>
        </div>
        <div class="worlds-grid">
          ${cardsHtml}
        </div>
      </section>
    `;

    this.root.querySelectorAll<HTMLElement>('.world-card').forEach((card) => {
      const worldId = card.dataset.world as WorldId;
      card.addEventListener('pointerenter', () => {
        this.scene3d.focusCamera(worldId, 0.9);
      });
      card.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.play('whoosh');
        this.selectedWorld = worldId;
        this.goTo('difficulty');
      });
    });
  }

  private renderDifficulty(): void {
    const world = WORLDS.find((w) => w.id === this.selectedWorld) ?? WORLDS[0];
    const save = this.storage.snapshot;

    const diffCards = (['easy', 'medium', 'hard'] as Difficulty[])
      .map((d) => {
        const cfg = DIFFICULTY_CONFIG[d];
        const best = save.bestScores[`${world.id}_${d}`] ?? 0;
        return `
          <button class="diff-card" data-diff="${d}" style="--diff-color:${cfg.color}">
            <div class="diff-stars">${cfg.stars}</div>
            <div class="diff-label">${cfg.label}</div>
            <div class="diff-meta">${cfg.tagline}</div>
            <div class="diff-points">+${cfg.basePoints} base pts</div>
            <div class="diff-best">${best > 0 ? `Best: ${best}` : 'Not attempted'}</div>
          </button>
        `;
      })
      .join('');

    this.root.innerHTML = `
      <section class="screen-wrap difficulty-screen">
        <div class="panel-card diff-panel" style="--world-accent:${world.accentHex}">
          <div class="diff-world-header">
            <span class="diff-world-icon">${world.icon}</span>
            <div>
              <h2 class="panel-title">${world.name}</h2>
              <p class="panel-sub">${world.subtitle}</p>
            </div>
          </div>
          <p class="diff-prompt">Select your challenge level (${QUESTIONS_PER_ROUND} questions):</p>
          <div class="diff-grid">
            ${diffCards}
          </div>
          <div class="panel-footer">
            <button class="cta-btn ghost-cta" id="btn-back-worlds">← Change World</button>
          </div>
        </div>
      </section>
    `;

    this.root.querySelectorAll<HTMLElement>('.diff-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.play('click');
        this.selectedDifficulty = btn.dataset.diff as Difficulty;
        this.beginQuiz();
      });
    });

    this.root.querySelector('#btn-back-worlds')?.addEventListener('click', () => {
      this.audio.play('click');
      this.goTo('worlds');
    });
  }

  private renderPlaying(): void {
    const q = this.questions[this.questionIndex];
    const world = WORLDS.find((w) => w.id === this.selectedWorld) ?? WORLDS[0];
    if (!q) return;

    const progressPct = ((this.questionIndex + (this.answered ? 1 : 0)) / this.questions.length) * 100;
    const timerPct = Math.max(0, Math.min(100, (this.timeLeft / this.maxTime) * 100));
    const letters = ['A', 'B', 'C', 'D'];
    const mult = this.getComboMultiplier(this.combo);

    const optionsHtml = q.options
      .map((opt, idx) => {
        let cls = 'answer-btn';
        if (this.answered) {
          if (idx === q.correctIndex) cls += ' is-correct';
          else if (idx === this.selectedOption) cls += ' is-wrong';
          else cls += ' is-dimmed';
        }
        return `
          <button class="${cls}" data-idx="${idx}" ${this.answered ? 'disabled' : ''}>
            <span class="answer-letter">${letters[idx]}</span>
            <span class="answer-text">${opt}</span>
          </button>
        `;
      })
      .join('');

    let feedbackHtml = '';
    if (this.answered) {
      const isRight = this.selectedOption === q.correctIndex;
      const isTimeout = this.selectedOption === -1;
      feedbackHtml = `
        <div class="explanation-box ${isRight ? 'correct' : 'wrong'}">
          <div class="exp-header">
            <span class="exp-status">
              ${
                isRight
                  ? `🎉 Brilliant! +${this.lastPointsEarned} pts ${this.combo >= 2 ? `(${mult}x Combo!)` : ''}`
                  : isTimeout
                    ? `⏰ Time's up! The right answer was ${letters[q.correctIndex]}.`
                    : `💡 Almost! The right answer is ${letters[q.correctIndex]}.`
              }
            </span>
          </div>
          <p class="exp-text">${q.explanation}</p>
          <button class="cta-btn primary-cta next-q-btn" id="btn-next-q">
            ${this.questionIndex + 1 >= this.questions.length ? '🏆 See Results →' : 'Next Question →'}
          </button>
        </div>
      `;
    }

    this.root.innerHTML = `
      <section class="screen-wrap quiz-screen">
        <div class="quiz-hud">
          <div class="hud-chip world-chip" style="--world-accent:${world.accentHex}">
            ${world.icon} ${world.name}
          </div>
          <div class="hud-progress-wrap">
            <div class="hud-progress-label">Question ${this.questionIndex + 1} / ${this.questions.length}</div>
            <div class="hud-progress-bar">
              <div class="hud-progress-fill" style="width:${progressPct}%"></div>
            </div>
          </div>
          <div class="hud-stats">
            <div class="hud-chip score-chip">⭐ ${this.score}</div>
            ${
              this.combo >= 2
                ? `<div class="hud-chip combo-chip">🔥 ${this.combo} Streak (${mult}x)</div>`
                : ''
            }
            <div class="hud-chip timer-chip ${this.timeLeft <= 5 ? 'urgent' : ''}" id="quiz-timer-wrap">
              ⏱ <span id="quiz-timer-text">${Math.ceil(this.timeLeft)}s</span>
              <div class="timer-mini-bar">
                <div class="timer-mini-fill" id="quiz-timer-fill" style="width:${timerPct}%"></div>
              </div>
            </div>
          </div>
        </div>

        <div class="quiz-card">
          <div class="quiz-topic-row">
            <span class="quiz-topic-pill">${q.topic}</span>
            <span class="quiz-diff-pill">${DIFFICULTY_CONFIG[q.difficulty].label}</span>
          </div>
          <h2 class="quiz-question">${q.question}</h2>
          <div class="answers-grid">
            ${optionsHtml}
          </div>
          ${feedbackHtml}
        </div>
      </section>
    `;

    this.root.querySelectorAll<HTMLButtonElement>('.answer-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        this.submitAnswer(idx);
      });
    });

    this.root.querySelector('#btn-next-q')?.addEventListener('click', () => {
      this.nextQuestion();
    });
  }

  private renderResults(): void {
    const world = WORLDS.find((w) => w.id === this.selectedWorld) ?? WORLDS[0];
    const diff = this.selectedDifficulty ?? 'easy';
    const accuracy = Math.round((this.correctCount / Math.max(1, this.questions.length)) * 100);
    const stars = accuracy >= 88 ? 3 : accuracy >= 60 ? 2 : accuracy >= 25 ? 1 : 0;
    const starStr = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    const save = this.storage.snapshot;

    const displayName = save.nickname.trim() || 'Explorer';
    const school = save.school.trim();
    const grade = save.grade.trim();
    const rankIndex = this.lastEntryId
      ? save.leaderboard.findIndex((e) => e.id === this.lastEntryId)
      : -1;
    const rankText = rankIndex >= 0 ? `🏅 Ranked #${rankIndex + 1} on Leaderboard` : '✅ Saved to Leaderboard';

    const unlockedHtml =
      this.newlyUnlockedBadges.length > 0
        ? `
          <div class="new-badges-banner">
            <div class="new-badges-title">🎖️ New Achievement${this.newlyUnlockedBadges.length > 1 ? 's' : ''} Unlocked!</div>
            <div class="new-badges-list">
              ${this.newlyUnlockedBadges
                .map((id) => BADGES.find((b) => b.id === id))
                .filter(Boolean)
                .map(
                  (b) =>
                    `<span class="mini-badge" style="--badge-color:${b!.color}">${b!.icon} ${b!.name}</span>`
                )
                .join('')}
            </div>
          </div>
        `
        : '';

    this.root.innerHTML = `
      <section class="screen-wrap results-screen">
        <div class="panel-card results-card">
          <div class="results-stars">${starStr}</div>
          <h2 class="results-title">
            ${accuracy >= 88 ? 'Phenomenal Explorer!' : accuracy >= 60 ? 'Great Adventure!' : 'Keep Discovering!'}
          </h2>
          <p class="results-sub">${world.icon} ${world.name} • ${DIFFICULTY_CONFIG[diff].label} Mode</p>

          <div class="player-identity-banner">
            <span class="id-name">🧑‍🚀 ${escapeHtml(displayName)}</span>
            ${school ? `<span class="id-chip">🏫 ${escapeHtml(school)}</span>` : ''}
            ${grade ? `<span class="id-chip">📚 ${escapeHtml(grade)}</span>` : ''}
            <span class="id-chip id-rank-chip">${rankText}</span>
          </div>

          <div class="results-stats-grid">
            <div class="stat-tile">
              <div class="stat-val">${this.score}</div>
              <div class="stat-lbl">Final Score</div>
            </div>
            <div class="stat-tile">
              <div class="stat-val">${this.correctCount}/${this.questions.length}</div>
              <div class="stat-lbl">Correct (${accuracy}%)</div>
            </div>
            <div class="stat-tile">
              <div class="stat-val">${this.maxCombo}x</div>
              <div class="stat-lbl">Best Streak</div>
            </div>
            <div class="stat-tile">
              <div class="stat-val">+${this.speedBonusTotal}</div>
              <div class="stat-lbl">Speed Bonus</div>
            </div>
          </div>

          ${unlockedHtml}

          <div class="results-actions">
            <button class="cta-btn primary-cta" id="btn-replay">🔄 Replay Level</button>
            <button class="cta-btn secondary-cta" id="btn-other-subject">🌍 Play Another Subject</button>
            <button class="cta-btn ghost-cta" id="btn-view-board">🏆 Leaderboard</button>
          </div>
        </div>
      </section>
    `;

    this.root.querySelector('#btn-replay')?.addEventListener('click', () => {
      this.audio.play('whoosh');
      this.beginQuiz();
    });

    this.root.querySelector('#btn-other-subject')?.addEventListener('click', () => {
      this.audio.play('whoosh');
      this.goTo('worlds');
    });

    this.root.querySelector('#btn-view-board')?.addEventListener('click', () => {
      this.audio.play('click');
      this.leaderboardTab = 'scores';
      this.goTo('leaderboard');
    });
  }

  private renderLeaderboard(): void {
    const save = this.storage.snapshot;
    const filtered = save.leaderboard.filter(
      (e) => this.leaderboardWorldFilter === 'all' || e.world === this.leaderboardWorldFilter
    );

    const rowsHtml =
      filtered.length > 0
        ? filtered
            .slice(0, 15)
            .map((e, i) => {
              const w = WORLDS.find((x) => x.id === e.world);
              const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`;
              const hasMeta = Boolean(e.school || e.grade);
              return `
                <div class="lb-row ${e.isPlayer ? 'is-player' : ''}">
                  <span class="lb-rank">${medal}</span>
                  <div class="lb-player-col">
                    <div class="lb-name">
                      ${escapeHtml(e.nickname)}${e.isPlayer ? '<span class="lb-you-tag">You</span>' : ''}
                    </div>
                    ${
                      hasMeta
                        ? `<div class="lb-meta-row">
                            ${e.school ? `<span class="lb-school-tag">🏫 ${escapeHtml(e.school)}</span>` : ''}
                            ${e.grade ? `<span class="lb-grade-tag">📚 ${escapeHtml(e.grade)}</span>` : ''}
                          </div>`
                        : ''
                    }
                  </div>
                  <span class="lb-world">${w ? `${w.icon} ${w.name.split(' ')[0]}` : e.world} • ${DIFFICULTY_CONFIG[e.difficulty].label}</span>
                  <span class="lb-score">${e.score} pts</span>
                </div>
              `;
            })
            .join('')
        : `<p class="empty-msg">No scores on the leaderboard yet — complete a quiz to put your school on the board!</p>`;

    const badgesHtml = BADGES.map((b) => {
      const unlocked = save.unlockedBadges.includes(b.id);
      return `
        <div class="badge-card ${unlocked ? 'unlocked' : 'locked'}" style="--badge-color:${b.color}">
          <div class="badge-icon">${b.icon}</div>
          <div class="badge-info">
            <div class="badge-name">${b.name}</div>
            <div class="badge-desc">${b.description}</div>
          </div>
          <span class="badge-state">${unlocked ? '✓' : '🔒'}</span>
        </div>
      `;
    }).join('');

    const playerBannerHtml = save.nickname.trim()
      ? `
        <div class="player-identity-banner">
          <span class="id-name">🧑‍🚀 ${escapeHtml(save.nickname)}</span>
          ${save.school.trim() ? `<span class="id-chip">🏫 ${escapeHtml(save.school)}</span>` : ''}
          ${save.grade.trim() ? `<span class="id-chip">📚 ${escapeHtml(save.grade)}</span>` : ''}
        </div>
      `
      : '';

    this.root.innerHTML = `
      <section class="screen-wrap leaderboard-screen">
        <div class="panel-card lb-panel">
          <div class="lb-header">
            <h2 class="panel-title">Hall of Scholars</h2>
            <div class="lb-tabs">
              <button class="tab-btn ${this.leaderboardTab === 'scores' ? 'active' : ''}" id="tab-scores">🏆 Leaderboard</button>
              <button class="tab-btn ${this.leaderboardTab === 'badges' ? 'active' : ''}" id="tab-badges">🎖️ Badges (${save.unlockedBadges.length}/${BADGES.length})</button>
            </div>
          </div>

          ${playerBannerHtml}

          ${
            this.leaderboardTab === 'scores'
              ? `
                <div class="lb-filters">
                  ${(['all', 'maths', 'science', 'geography'] as const)
                    .map(
                      (f) =>
                        `<button class="filter-chip ${this.leaderboardWorldFilter === f ? 'active' : ''}" data-filter="${f}">
                          ${f === 'all' ? 'All Worlds' : f === 'maths' ? '📐 Maths' : f === 'science' ? '🔬 Science' : '🌍 Geography'}
                        </button>`
                    )
                    .join('')}
                </div>
                <div class="lb-list">${rowsHtml}</div>
              `
              : `<div class="badges-grid">${badgesHtml}</div>`
          }

          <div class="panel-footer">
            <button class="cta-btn primary-cta" id="btn-lb-play">🚀 Explore Worlds</button>
          </div>
        </div>
      </section>
    `;

    this.root.querySelector('#tab-scores')?.addEventListener('click', () => {
      this.audio.play('click');
      this.leaderboardTab = 'scores';
      this.render();
    });
    this.root.querySelector('#tab-badges')?.addEventListener('click', () => {
      this.audio.play('click');
      this.leaderboardTab = 'badges';
      this.render();
    });
    this.root.querySelectorAll<HTMLElement>('.filter-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.play('click');
        this.leaderboardWorldFilter = btn.dataset.filter as 'all' | WorldId;
        this.render();
      });
    });
    this.root.querySelector('#btn-lb-play')?.addEventListener('click', () => {
      this.audio.play('whoosh');
      this.goTo(save.introCompleted ? 'worlds' : 'intro');
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.timerRaf);
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
