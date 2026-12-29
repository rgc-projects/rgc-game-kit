import type { AdFailureReason } from './types.js';

export interface AdLoadingOverlayOptions {
  /** Mount container (defaults to `document.body`). */
  container?: HTMLElement | null;
  /** Primary loading title text. */
  title?: string;
  /** Secondary hint text. */
  subtitle?: string;
  /** z-index of the blocking mask (default 9999). */
  zIndex?: number;
}

export interface AdLoadingOverlayHandle {
  setVisible: (visible: boolean) => void;
  isVisible: () => boolean;
  destroy: () => void;
}

/**
 * Creates a lightweight, zero-`backdrop-filter` full-screen input-blocking loading mask
 * for rewarded-ad `onLoadingChange` hooks. Prevents stray taps (e.g., entering the next wave
 * or leaving the shop) during the 0.8–3s network window before native video playback opens.
 * Safe no-op in non-DOM / Node / MiniGame-canvas environments.
 */
export function createAdLoadingOverlay(options: AdLoadingOverlayOptions = {}): AdLoadingOverlayHandle {
  let visible = false;
  if (typeof document === 'undefined') {
    return {
      setVisible: (v) => {
        visible = Boolean(v);
      },
      isVisible: () => visible,
      destroy: () => {
        visible = false;
      },
    };
  }

  const mountTarget = options.container ?? document.body;
  if (!mountTarget) {
    return {
      setVisible: (v) => {
        visible = Boolean(v);
      },
      isVisible: () => visible,
      destroy: () => {
        visible = false;
      },
    };
  }

  const styleId = 'rgc-ad-loading-overlay-style';
  if (!document.getElementById(styleId) && document.head) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent =
      '@keyframes rgc-ad-spin{to{transform:rotate(360deg)}}' +
      '.rgc-ad-loading-mask{position:fixed;top:0;right:0;bottom:0;left:0;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(6,10,22,0.74);pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;}' +
      '.rgc-ad-loading-mask.is-visible{display:flex;}' +
      '.rgc-ad-loading-card{min-width:210px;max-width:280px;padding:18px 22px;border-radius:12px;background:rgba(12,18,36,0.96);border:1px solid rgba(56,189,248,0.42);box-shadow:0 12px 32px rgba(0,0,0,0.55);display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;font-family:system-ui,-apple-system,sans-serif;}' +
      '.rgc-ad-loading-spinner{width:30px;height:30px;border-radius:50%;border:3px solid rgba(56,189,248,0.22);border-top-color:#38bdf8;animation:rgc-ad-spin 0.8s linear infinite;}' +
      '.rgc-ad-loading-title{font-size:14px;font-weight:800;color:#f8fafc;letter-spacing:0.4px;}' +
      '.rgc-ad-loading-sub{font-size:11.5px;color:#94a3b8;line-height:1.4;}';
    document.head.appendChild(style);
  }

  const mask = document.createElement('div');
  mask.className = 'rgc-ad-loading-mask';
  mask.style.zIndex = String(options.zIndex ?? 9999);
  mask.setAttribute('role', 'status');
  mask.setAttribute('aria-live', 'polite');
  mask.setAttribute('aria-busy', 'true');

  const card = document.createElement('div');
  card.className = 'rgc-ad-loading-card';

  const spinner = document.createElement('div');
  spinner.className = 'rgc-ad-loading-spinner';
  spinner.setAttribute('aria-hidden', 'true');

  const titleEl = document.createElement('div');
  titleEl.className = 'rgc-ad-loading-title';
  titleEl.textContent = options.title ?? '正在加载激励视频…';

  const subEl = document.createElement('div');
  subEl.className = 'rgc-ad-loading-sub';
  subEl.textContent = options.subtitle ?? '加载期间暂不可操作，请稍候';

  card.appendChild(spinner);
  card.appendChild(titleEl);
  card.appendChild(subEl);
  mask.appendChild(card);
  mountTarget.appendChild(mask);

  return {
    setVisible: (v: boolean) => {
      visible = Boolean(v);
      mask.classList.toggle('is-visible', visible);
    },
    isVisible: () => visible,
    destroy: () => {
      visible = false;
      mask.remove();
    },
  };
}

/**
 * Maps an `AdFailureReason` to a player-facing Chinese toast message.
 * Returns `null` for silent reasons (`none`, `busy`, `cooldown`) that should not spam toasts.
 */
export function formatAdFailureMessage(reason: AdFailureReason): string | null {
  switch (reason) {
    case 'none':
    case 'busy':
    case 'cooldown':
      return null;
    case 'incomplete':
      return '完整观看后可领取奖励';
    case 'timeout':
      return '广告响应超时，请稍后再试';
    case 'disabled_by_config':
    case 'unsupported':
    case 'not_configured':
    case 'error':
    default:
      return '广告暂未就绪，请稍后再试';
  }
}
