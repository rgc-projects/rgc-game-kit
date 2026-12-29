import type { AdFailureReason, HapticLevel, RewardedAdPlayCallbacks, SafeInsets } from '../sdk/types.js';

export interface MiniRectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface MiniWindowInfoLike {
  platform?: string;
  language?: string;
  pixelRatio?: number;
  screenWidth?: number;
  screenHeight?: number;
  windowWidth?: number;
  windowHeight?: number;
  statusBarHeight?: number;
  safeArea?: MiniRectLike;
}

export interface MiniRewardedAdLike {
  load(): Promise<void>;
  show(): Promise<void>;
  onClose(cb: (res?: { isEnded?: boolean }) => void): void;
  offClose?(cb: (res?: { isEnded?: boolean }) => void): void;
  onError(cb: (err: unknown) => void): void;
  offError?(cb: (err: unknown) => void): void;
}

export interface MiniInterstitialAdLike {
  load?(): Promise<void>;
  show(): Promise<void>;
  onError?(cb: (err: unknown) => void): void;
  offError?(cb: (err: unknown) => void): void;
}

export interface MiniRuntimeLike {
  login?(opts: { success?: (res: { code?: string }) => void; fail?: () => void }): void;
  getWindowInfo?(): MiniWindowInfoLike;
  getSystemInfoSync?(): MiniWindowInfoLike;
  getMenuButtonBoundingClientRect?(): MiniRectLike;
  onHide?(cb: () => void): void;
  offHide?(cb: () => void): void;
  onShow?(cb: () => void): void;
  offShow?(cb: () => void): void;
  showToast?(opts: { title: string; icon?: string; duration?: number }): void;
  vibrateShort?(opts: { type?: HapticLevel; success?: () => void; fail?: () => void }): void;
  shareAppMessage?(opts: { title: string; imageUrl?: string; query?: string }): void;
  exitMiniProgram?(): void;
  createRewardedVideoAd?(opts: { adUnitId: string; multiton?: boolean }): MiniRewardedAdLike;
  createInterstitialAd?(opts: { adUnitId: string }): MiniInterstitialAdLike;
}

export const ZERO_SAFE_INSETS: SafeInsets = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  capsuleRight: 0,
  capsuleTop: 0,
  capsuleBottom: 0,
  hasCapsule: false,
};

/**
 * Computes normalized CSS-pixel safe insets and menu capsule bounds for
 * TapTap / WeChat mini-game containers with dirty-data circuit breakers:
 * - Handles 2x/3x Retina containers returning physical pixels instead of CSS px
 * - Rejects corrupted safeArea rects covering < 72% of viewport (iPad bug fix)
 * - Enforces physical upper bounds and zero side notches in portrait mode
 */
export function computeMiniGameSafeInsets(rt: MiniRuntimeLike | null): SafeInsets {
  if (!rt) return { ...ZERO_SAFE_INSETS };
  try {
    const info = rt.getWindowInfo?.() ?? rt.getSystemInfoSync?.();
    const cssW = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 0;
    const cssH = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 0;
    const rawWinW = info?.windowWidth ?? info?.screenWidth ?? cssW;
    const rawWinH = info?.windowHeight ?? info?.screenHeight ?? cssH;
    const winW = rawWinW > 0 ? rawWinW : cssW;
    const winH = rawWinH > 0 ? rawWinH : cssH;
    if (winW <= 0 || winH <= 0) return { ...ZERO_SAFE_INSETS };

    const scaleX = cssW > 0 && winW > cssW * 1.25 ? cssW / winW : 1;
    const scaleY = cssH > 0 && winH > cssH * 1.25 ? cssH / winH : 1;
    const isPortrait = (cssH || winH) >= (cssW || winW);
    const clamp = (v: number, max: number): number => Math.max(0, Math.min(max, Math.round(v)));

    const sa = info?.safeArea;
    const saValid = Boolean(
      sa &&
        typeof sa.left === 'number' &&
        typeof sa.right === 'number' &&
        typeof sa.top === 'number' &&
        typeof sa.bottom === 'number' &&
        sa.right > sa.left &&
        sa.bottom > sa.top &&
        sa.right <= winW + 4 &&
        sa.bottom <= winH + 4 &&
        sa.right - sa.left >= winW * 0.72 &&
        sa.bottom - sa.top >= winH * 0.72,
    );

    const rawTop =
      saValid && sa ? Math.max(0, sa.top) * scaleY : Math.max(0, info?.statusBarHeight ?? 0) * scaleY;
    const rawBottom = saValid && sa ? Math.max(0, winH - sa.bottom) * scaleY : 0;
    const rawLeft = saValid && sa ? Math.max(0, sa.left) * scaleX : 0;
    const rawRight = saValid && sa ? Math.max(0, winW - sa.right) * scaleX : 0;

    const top = clamp(rawTop, 68);
    const bottom = clamp(rawBottom, 44);
    const left = isPortrait ? 0 : clamp(rawLeft, 64);
    const right = isPortrait ? 0 : clamp(rawRight, 64);

    let capsuleRight = right;
    let capsuleTop = top;
    let capsuleBottom = top;
    let hasCapsule = false;

    const cap = rt.getMenuButtonBoundingClientRect?.();
    if (
      cap &&
      cap.width > 0 &&
      cap.height > 0 &&
      cap.left > winW * 0.5 &&
      cap.left < winW &&
      cap.bottom > 0 &&
      cap.bottom * scaleY <= 116
    ) {
      hasCapsule = true;
      capsuleRight = clamp(Math.max(right, (winW - cap.left) * scaleX + 8), 128);
      capsuleTop = clamp(Math.max(top, cap.top * scaleY), 68);
      capsuleBottom = clamp(Math.max(top + 42, cap.bottom * scaleY + 8), 112);
    }

    return { top, right, bottom, left, capsuleRight, capsuleTop, capsuleBottom, hasCapsule };
  } catch {
    return { ...ZERO_SAFE_INSETS };
  }
}

export function applySafeInsetsToDocument(insets: SafeInsets): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  root.classList.toggle('has-capsule', insets.hasCapsule);
  root.style.setProperty('--rgc-safe-top', `${insets.top}px`);
  root.style.setProperty('--rgc-safe-right', `${insets.right}px`);
  root.style.setProperty('--rgc-safe-bottom', `${insets.bottom}px`);
  root.style.setProperty('--rgc-safe-left', `${insets.left}px`);
  root.style.setProperty('--rgc-capsule-right', `${insets.capsuleRight}px`);
  root.style.setProperty('--rgc-capsule-top', `${insets.capsuleTop}px`);
  root.style.setProperty('--rgc-capsule-bottom', `${insets.capsuleBottom}px`);
}

export function detectTouchDevice(isMiniGameHost: boolean): boolean {
  if (typeof window !== 'undefined') {
    const coarse =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const touchPoints = typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
    if (coarse || touchPoints) return true;
    // Desktop PC TapTap/WeChat portrait windows have fine mouse pointer and 0 touch points
    const fine =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
    if (fine) return false;
  }
  return isMiniGameHost;
}

interface RewardedAdCloseEvent {
  isEnded?: boolean;
  is_ended?: boolean;
}

interface ActiveRewardedSession {
  phase: 'initial_show' | 'reloading' | 'retry_show' | 'playing';
  onClose: (res?: RewardedAdCloseEvent) => void;
  onError: (err: unknown) => void;
}

interface BoundRewardedSlot {
  ad: MiniRewardedAdLike;
  active: ActiveRewardedSession | null;
}

/**
 * Official singleton rewarded video player for wx/tap mini-game runtimes:
 * - Reuses ad instance per (runtime, adUnitId)
 * - Binds `onClose` and `onError` ONCE per singleton ad instance (official WeChat/TapTap best practice)
 *   and routes callbacks to the active session slot, preventing listener stacking or broken `offClose` drops
 * - Safely retries `load() -> show()` when cold `show()` rejects and ignores background auto-preload
 *   `onError` events emitted while an ad is already actively playing
 */
export class MiniGameRewardedDriver {
  private readonly cache = new WeakMap<MiniRuntimeLike, Map<string, BoundRewardedSlot>>();
  private readonly preloading = new WeakMap<MiniRuntimeLike, Set<string>>();

  private getOrCreateSlot(rt: MiniRuntimeLike, adUnitId: string): BoundRewardedSlot | null {
    if (!rt.createRewardedVideoAd) return null;
    let byUnit = this.cache.get(rt);
    if (!byUnit) {
      byUnit = new Map();
      this.cache.set(rt, byUnit);
    }
    let slot = byUnit.get(adUnitId);
    if (!slot) {
      const ad = rt.createRewardedVideoAd({ adUnitId });
      slot = { ad, active: null };
      const boundSlot = slot;
      ad.onClose((res) => {
        boundSlot.active?.onClose(res as RewardedAdCloseEvent | undefined);
      });
      ad.onError((err) => {
        boundSlot.active?.onError(err);
      });
      byUnit.set(adUnitId, slot);
    }
    return slot;
  }

  getOrCreate(rt: MiniRuntimeLike, adUnitId: string): MiniRewardedAdLike | null {
    return this.getOrCreateSlot(rt, adUnitId)?.ad ?? null;
  }

  async preload(rt: MiniRuntimeLike | null, adUnitId: string): Promise<void> {
    if (!rt?.createRewardedVideoAd || !adUnitId) return;
    let active = this.preloading.get(rt);
    if (!active) {
      active = new Set();
      this.preloading.set(rt, active);
    }
    if (active.has(adUnitId)) return;
    const slot = this.getOrCreateSlot(rt, adUnitId);
    if (!slot || slot.active !== null) return;

    active.add(adUnitId);
    try {
      await Promise.resolve(slot.ad.load());
    } catch {
      // Ignore silent preload errors; singleton onError is already attached once
    } finally {
      active.delete(adUnitId);
    }
  }

  async play(
    rt: MiniRuntimeLike | null,
    adUnitId: string,
    callbacks?: RewardedAdPlayCallbacks,
  ): Promise<{ rewarded: boolean; reason: AdFailureReason }> {
    if (!rt?.createRewardedVideoAd) {
      return { rewarded: false, reason: 'unsupported' };
    }
    const slot = this.getOrCreateSlot(rt, adUnitId);
    if (!slot) {
      return { rewarded: false, reason: 'error' };
    }
    const { ad } = slot;

    return new Promise((resolve) => {
      let settled = false;

      const finish = (rewarded: boolean, reason: AdFailureReason) => {
        if (settled) return;
        settled = true;
        if (slot.active === session) {
          slot.active = null;
        }
        resolve({ rewarded, reason });
      };

      const session: ActiveRewardedSession = {
        phase: 'initial_show',
        onClose: (res?: RewardedAdCloseEvent) => {
          if (callbacks?.isAborted?.()) {
            finish(false, 'timeout');
            return;
          }
          const ended = res === undefined || Boolean(res.isEnded ?? res.is_ended);
          finish(ended, ended ? 'none' : 'incomplete');
        },
        onError: () => {
          // 1. Cold initial show() often emits onError(1004) right before rejecting into load()->show()
          // 2. While playing, host SDKs may auto-preload the next ad and emit onError(1004) on no-fill;
          //    never abort an in-progress ad on background onError (only onClose or watchdog ends playback)
          if (session.phase === 'initial_show' || session.phase === 'playing') return;
          if (callbacks?.isAborted?.()) {
            finish(false, 'timeout');
            return;
          }
          finish(false, 'error');
        },
      };

      slot.active = session;
      callbacks?.onAbort?.(() => finish(false, 'timeout'));

      let initialShow: Promise<void>;
      try {
        initialShow = Promise.resolve(ad.show());
      } catch (err) {
        initialShow = Promise.reject(err);
      }
      void initialShow
        .then(() => {
          if (settled || callbacks?.isAborted?.()) {
            finish(false, 'timeout');
            return;
          }
          session.phase = 'playing';
          callbacks?.onShowing?.();
        })
        .catch(() => {
          if (settled || callbacks?.isAborted?.()) {
            finish(false, 'timeout');
            return;
          }
          session.phase = 'reloading';
          let loadPromise: Promise<void>;
          try {
            loadPromise = Promise.resolve(ad.load());
          } catch (err) {
            loadPromise = Promise.reject(err);
          }
          void loadPromise
            .then(() => {
              if (settled || callbacks?.isAborted?.()) {
                finish(false, 'timeout');
                return;
              }
              session.phase = 'retry_show';
              return ad.show();
            })
            .then(() => {
              if (settled || callbacks?.isAborted?.()) return;
              session.phase = 'playing';
              callbacks?.onShowing?.();
            })
            .catch(() => {
              finish(false, 'error');
            });
        });
    });
  }
}
