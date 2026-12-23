export const hoverScale = {
  scale: 1.02,
  transition: { duration: 0.2, ease: "easeOut" },
};

export const hoverScaleStrong = {
  scale: 1.05,
  transition: { duration: 0.15, ease: "easeOut" },
};

export const hoverLift = {
  y: -2,
  boxShadow: "0 10px 40px -10px rgba(0,0,0,0.25)",
  transition: { duration: 0.2, ease: "easeOut" },
};

export const hoverElevated = {
  scale: 1.02,
  y: -3,
  boxShadow: "0 20px 60px -15px rgba(0,0,0,0.3)",
  transition: { duration: 0.2, ease: "easeOut" },
};

export const cardHover = {
  scale: 1.015,
  y: -4,
  boxShadow: "0 25px 50px -12px rgba(0,0,0,0.18)",
  borderColor: "rgba(20, 184, 166, 0.3)",
  transition: { duration: 0.25, ease: [0.25, 0.1, 0.25, 1] },
};

export const buttonHover = {
  scale: 1.03,
  boxShadow: "0 8px 25px -8px rgba(0,0,0,0.3)",
};

export const buttonTap = {
  scale: 0.97,
  boxShadow: "0 2px 10px -5px rgba(0,0,0,0.2)",
};

export const navItemHover = {
  backgroundColor: "rgba(20, 184, 166, 0.15)",
  x: 2,
};

export const fadeInUp = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.35, ease: [0.25, 0.1, 0.25, 1] },
};

export const fadeIn = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  transition: { duration: 0.3, ease: "easeOut" },
};

export const staggerContainer = {
  animate: { transition: { staggerChildren: 0.06 } },
};

export const staggerItem = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.3, ease: "easeOut" },
};

export const pulseSubtle = {
  scale: [1, 1.02, 1],
  transition: { duration: 2, repeat: Infinity, ease: "easeInOut" },
};

export const MotionConfigDefaults = {
  transition: {
    type: "spring",
    stiffness: 350,
    damping: 25,
  },
};
