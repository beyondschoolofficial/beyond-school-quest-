import { AudioManager } from './audio';
import { PlatformStorage } from './platform';
import { Scene3D } from './scene3d';
import { QuizGameController } from './ui';
import type { Difficulty, WorldId } from './types';

function syncBannerOffset(): void {
  const header = document.getElementById('official-banner-header');
  if (!header) return;
  const apply = () => {
    const h = Math.ceil(header.getBoundingClientRect().height);
    if (h > 0) {
      document.documentElement.style.setProperty('--header-height', `${h}px`);
    }
  };
  apply();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(apply);
    ro.observe(header);
  }
  window.addEventListener('resize', apply);
  const img = header.querySelector('img');
  img?.addEventListener('load', apply);
}

async function bootstrap(): Promise<void> {
  syncBannerOffset();

  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  const navBar = document.getElementById('top-nav-bar');

  if (!canvas || !uiRoot || !navBar) {
    throw new Error('Missing required DOM mount elements');
  }

  const storage = new PlatformStorage();
  const audio = new AudioManager(false);
  const scene3d = new Scene3D(canvas);
  const controller = new QuizGameController(uiRoot, navBar, scene3d, audio, storage);

  // Preload world card illustrations and student explorer character so they appear instantaneously
  [
    'assets/images/student_explorer.png',
    'assets/images/card_maths.jpg',
    'assets/images/card_science.jpg',
    'assets/images/card_geography.jpg',
  ].forEach((src) => {
    const img = new Image();
    img.src = src;
  });

  // Hydrate persistent save asynchronously without blocking initial render
  storage.hydrate().then((saved) => {
    audio.setMuted(saved.muted);
    controller.render();
  });

  // Unlock audio on first pointer or key gesture
  const unlockOnce = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  // Expose typed window.game handle for deterministic testing & debugging
  window.game = {
    get state() {
      return controller.getSnapshot();
    },
    sim(seconds: number) {
      const steps = Math.max(1, Math.ceil(seconds * 60));
      const dt = seconds / steps;
      for (let i = 0; i < steps; i++) {
        scene3d.stepSimulation(dt);
        controller.stepLogic(dt);
      }
    },
    pause() {
      controller.setPaused(true);
    },
    resume() {
      controller.setPaused(false);
    },
    startQuickPlay(world?: WorldId, difficulty?: Difficulty) {
      controller.startQuickPlay(world, difficulty);
    },
    answerCurrent(optionIndex: number) {
      controller.submitAnswer(optionIndex);
    },
    nextQuestion() {
      controller.nextQuestion();
    },
  };
}

bootstrap();
