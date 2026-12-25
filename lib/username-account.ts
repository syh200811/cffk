// Buyer accounts are username + password. Better Auth still needs an email
// column internally, so username accounts get a placeholder address on a
// non-deliverable local domain. It is never shown to users and no mail is
// ever sent to it (see server/better-auth.ts guards).
export const USERNAME_PLACEHOLDER_DOMAIN = "account.local";

export const USERNAME_MIN_LENGTH = 4;
export const USERNAME_MAX_LENGTH = 20;

// Letters, digits and underscores only; must not start with a digit or
// underscore so it can never be confused with an email address.
export const USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

export function isValidUsername(username: string): boolean {
  return (
    username.length >= USERNAME_MIN_LENGTH &&
    username.length <= USERNAME_MAX_LENGTH &&
    USERNAME_PATTERN.test(username)
  );
}

export function usernamePlaceholderEmail(username: string): string {
  return `${username.toLowerCase()}@${USERNAME_PLACEHOLDER_DOMAIN}`;
}

export function isUsernamePlaceholderEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(`@${USERNAME_PLACEHOLDER_DOMAIN}`);
}

/**
 * Anti-squatting guard for sign-up: a placeholder email is only legitimate
 * when it is exactly the placeholder derived from a valid username supplied
 * in the same request. Without this, anyone could register
 * `victim@account.local` with no (or a different) username and permanently
 * block the real `victim` username account, since the placeholder email is
 * unique. Real (non-placeholder) emails always pass this check.
 */
export function placeholderSignUpAllowed(email: unknown, username: unknown): boolean {
  if (typeof email !== "string" || !isUsernamePlaceholderEmail(email)) return true;
  if (typeof username !== "string" || !isValidUsername(username)) return false;
  return email.trim().toLowerCase() === usernamePlaceholderEmail(username);
}

/** Username embedded in a placeholder email, or null for real emails. */
export function placeholderUsername(email: string | null | undefined): string | null {
  const normalized = email?.trim().toLowerCase() ?? "";
  if (!normalized.endsWith(`@${USERNAME_PLACEHOLDER_DOMAIN}`)) return null;
  return normalized.slice(0, -USERNAME_PLACEHOLDER_DOMAIN.length - 1) || null;
}

/**
 * Human-facing label for an account/contact email: placeholder addresses
 * become "@username" so the internal account.local domain never shows.
 */
export function displayContactValue(value: string | null | undefined): string | null {
  const trimmed = value?.trim() || null;
  if (!trimmed) return null;
  const username = placeholderUsername(trimmed);
  return username ? `@${username}` : trimmed;
}
