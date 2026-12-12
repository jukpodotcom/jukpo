// Pure formatting and validation helpers shared across onboarding and auth screens.

export const PASSWORD_HINT = "At least 10 characters.";

export function newPasswordProblems(
  password: string,
  confirmation: string,
): { password?: string; confirmation?: string } {
  const problems: { password?: string; confirmation?: string } = {};
  if (password.length < 10) problems.password = "Use at least 10 characters.";
  if (confirmation !== password) problems.confirmation = "The passwords don't match.";
  return problems;
}

export function waitWords(seconds: number): string {
  const rounded = Math.max(1, Math.ceil(seconds));
  return `Too many wrong tries. Try again in ${rounded} ${rounded === 1 ? "second" : "seconds"}.`;
}

export function normalizeUsernameInput(text: string): string {
  return text.trim().replace(/^@+/, "").toLowerCase();
}

export function normalizeSetupCode(text: string): string {
  return text.replace(/[\s-]+/g, "").toUpperCase();
}

export function isSetupCodeShape(text: string): boolean {
  return /^[A-Z0-9]{8}$/.test(normalizeSetupCode(text));
}

export function formatHeldDate(epochMs: number): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(new Date(epochMs));
}

/** Picks `count` distinct sorted 1-based word positions from `1..total`. */
export function pickConfirmationPositions(count = 3, total = 12): number[] {
  const pool = Array.from({ length: total }, (_, index) => index + 1);
  const picked: number[] = [];
  const random = new Uint32Array(count);
  crypto.getRandomValues(random);
  for (let i = 0; i < count && pool.length > 0; i++) {
    const pick = random[i] ?? 0;
    const [position] = pool.splice(pick % pool.length, 1);
    if (position !== undefined) picked.push(position);
  }
  return picked.sort((a, b) => a - b);
}
