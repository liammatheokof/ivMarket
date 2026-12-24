// Presets Framer Motion (motion/react) — surélévation, ombres prononcées et interactions fluides
// pour l'interface webmaster BabiSource.

export const hoverScale = {
  scale: 1.025,
  transition: { duration: 0.18, ease: 'easeOut' as const },
};

export const hoverScaleStrong = {
  scale: 1.06,
  boxShadow: '0 20px 40px -10px rgba(15, 23, 42, 0.28)',
  transition: { duration: 0.16, ease: 'easeOut' as const },
};

export const hoverLift = {
  y: -4,
  boxShadow: '0 22px 45px -12px rgba(15, 23, 42, 0.26), 0 8px 18px -8px rgba(15, 118, 110, 0.18)',
  transition: { duration: 0.2, ease: 'easeOut' as const },
};

export const hoverElevated = {
  scale: 1.03,
  y: -6,
  boxShadow:
    '0 30px 65px -15px rgba(15, 23, 42, 0.34), 0 12px 24px -10px rgba(15, 118, 110, 0.24)',
  transition: { type: 'spring' as const, stiffness: 360, damping: 24 },
};

export const cardHover = {
  scale: 1.02,
  y: -6,
  boxShadow:
    '0 28px 60px -14px rgba(15, 23, 42, 0.28), 0 10px 24px -8px rgba(15, 118, 110, 0.22)',
  borderColor: 'rgba(15, 118, 110, 0.55)',
  transition: { type: 'spring' as const, stiffness: 340, damping: 24 },
};

export const dashboardCard = {
  scale: 1.025,
  y: -5,
  boxShadow:
    '0 26px 55px -14px rgba(15, 23, 42, 0.26), 0 0 0 1px rgba(15, 118, 110, 0.35)',
  borderColor: 'rgba(13, 148, 136, 0.65)',
  transition: { type: 'spring' as const, stiffness: 360, damping: 22 },
};

export const tableRowHover = {
  backgroundColor: 'rgba(240, 253, 250, 0.72)',
  boxShadow: 'inset 3px 0 0 0 rgba(15, 118, 110, 0.85), 0 6px 18px -8px rgba(15, 23, 42, 0.14)',
  transition: { duration: 0.16, ease: 'easeOut' as const },
};

export const buttonHover = {
  scale: 1.04,
  y: -1,
  boxShadow: '0 14px 30px -8px rgba(15, 23, 42, 0.36), 0 4px 12px -4px rgba(15, 118, 110, 0.28)',
  transition: { duration: 0.16, ease: 'easeOut' as const },
};

export const buttonTap = {
  scale: 0.96,
  y: 0,
  boxShadow: '0 4px 12px -6px rgba(15, 23, 42, 0.28)',
  transition: { duration: 0.1, ease: 'easeOut' as const },
};

export const navItemHover = {
  backgroundColor: 'rgba(20, 184, 166, 0.18)',
  x: 4,
  boxShadow: '0 8px 20px -8px rgba(20, 184, 166, 0.4)',
  transition: { duration: 0.16, ease: 'easeOut' as const },
};

export const fadeInUp = {
  initial: { opacity: 0, y: 18 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const },
};

export const fadeInDelay = (delay = 0) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.3, delay, ease: [0.22, 1, 0.36, 1] as const },
});

export const fadeIn = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  transition: { duration: 0.28, ease: 'easeOut' as const },
};

export const scaleIn = {
  initial: { opacity: 0, scale: 0.94 },
  animate: { opacity: 1, scale: 1 },
  transition: { type: 'spring' as const, stiffness: 320, damping: 24 },
};

export const slideUp = {
  initial: { opacity: 0, y: 22 },
  animate: { opacity: 1, y: 0 },
  transition: { type: 'spring' as const, stiffness: 300, damping: 26 },
};

export const staggerContainer = {
  initial: {},
  animate: { transition: { staggerChildren: 0.055 } },
};

export const staggerItem = {
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.28, ease: 'easeOut' as const },
};

export const cardShine = {
  whileHover: {
    boxShadow:
      '0 30px 60px -15px rgba(15, 23, 42, 0.3), 0 0 0 1px rgba(20, 184, 166, 0.45)',
    y: -5,
    scale: 1.02,
  },
  transition: { type: 'spring' as const, stiffness: 340, damping: 24 },
};

export const borderPulse = {
  borderColor: [
    'rgba(220, 38, 38, 0.45)',
    'rgba(220, 38, 38, 0.9)',
    'rgba(220, 38, 38, 0.45)',
  ],
  boxShadow: [
    '0 10px 28px -10px rgba(220, 38, 38, 0.22)',
    '0 18px 40px -10px rgba(220, 38, 38, 0.42)',
    '0 10px 28px -10px rgba(220, 38, 38, 0.22)',
  ],
  transition: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' as const },
};

export const pulseSubtle = {
  scale: [1, 1.03, 1],
  transition: { duration: 2, repeat: Infinity, ease: 'easeInOut' as const },
};

export const MotionConfigDefaults = {
  transition: {
    type: 'spring' as const,
    stiffness: 350,
    damping: 25,
  },
};

// Classes Tailwind partagées pour surélévation et bordures marquées au repos / au survol
export const ELEVATED_SURFACE =
  'bg-white border border-slate-300/80 shadow-[0_8px_28px_-10px_rgba(15,23,42,0.16),0_2px_8px_-2px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.24),0_8px_20px_-8px_rgba(15,118,110,0.16)] hover:border-teal-400/70 transition-all duration-200';

export const ELEVATED_TABLE_CARD =
  'bg-white border border-slate-300/80 rounded-xl overflow-hidden shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] transition-shadow duration-200 hover:shadow-[0_22px_52px_-16px_rgba(15,23,42,0.26)]';
