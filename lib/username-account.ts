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
