// Motion tokens - docs/design/UI_UX_DESIGN_SPEC.md §8
export const ease = {
  out: [0.23, 1, 0.32, 1] as [number, number, number, number],
  inOut: [0.645, 0.045, 0.355, 1] as [number, number, number, number],
};
export const dur = { micro: 0.12, fast: 0.18, base: 0.24, slow: 0.32 };
export const spring = { type: "spring" as const, duration: 0.35, bounce: 0.15 };

export const fadeSwap = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { duration: dur.fast, ease: ease.out } },
  exit: { opacity: 0, y: -4, transition: { duration: dur.micro, ease: ease.out } },
};

export const pillSwap = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1, transition: { duration: dur.fast, ease: ease.out } },
  exit: { opacity: 0, scale: 0.96, transition: { duration: dur.micro, ease: ease.out } },
};

export const popover = {
  initial: { opacity: 0, scale: 0.96, y: -4 },
  animate: { opacity: 1, scale: 1, y: 0, transition: { duration: dur.fast, ease: ease.out } },
  exit: { opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.14, ease: ease.out } },
};

export const collapse = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1, transition: { height: { duration: dur.base, ease: ease.out }, opacity: { duration: dur.base, ease: ease.out } } },
  exit: { height: 0, opacity: 0, transition: { height: { duration: dur.fast, ease: ease.out }, opacity: { duration: 0.12 } } },
};
