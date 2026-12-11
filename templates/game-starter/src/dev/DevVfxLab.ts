/**
 * Development-only VFX & Combat Gym entry point.
 * MUST only be dynamically imported inside `if (import.meta.env.DEV)`.
 */
export function mountDevVfxLab(): void {
  console.info('[DevVfxLab] 实机特效图书馆 ready (DEV only — 0 bytes in production).');
}
