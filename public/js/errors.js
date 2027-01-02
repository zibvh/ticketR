// Turns technical errors into plain language. Anything unrecognised gets the fallback.
const FIREBASE = {
  'email-already-in-use': 'That email already has an account. Sign in instead.',
  'invalid-email': 'That email address doesn’t look right.',
  'invalid-credential': 'Wrong email or password.',
  'invalid-login-credentials': 'Wrong email or password.',
  'wrong-password': 'Wrong email or password.',
  'user-not-found': 'Wrong email or password.',
  'user-disabled': 'This account has been disabled. Email useticketr@gmail.com.',
  'weak-password': 'Choose a stronger password, at least 6 characters.',
  'password-does-not-meet-requirements': 'Choose a stronger password.',
  'too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'network-request-failed': 'No connection. Check your internet and try again.',
  'popup-closed-by-user': 'Google sign-in was closed before it finished.',
  'cancelled-popup-request': 'Google sign-in was closed before it finished.',
  'popup-blocked': 'Your browser blocked the Google window. Allow pop-ups and try again.',
  'account-exists-with-different-credential': 'You signed up a different way. Use your email and password.',
  'requires-recent-login': 'Please sign out, sign in again, then retry.',
  'user-token-expired': 'Your session expired. Sign in again.'
};
const TECHNICAL = /firebase|auth\/|paystack|mongo|E11000|ECONN|ETIMEDOUT|fetch|JSON|undefined|null|Cannot read|is not a|_KEY|configured|secret/i;

export function friendly(error, fallback = 'Something went wrong. Please try again.') {
  const code = String(error?.code || '').replace(/^auth\//, '');
  if (code === 'unverified') return error.message; // already written for people
  if (FIREBASE[code]) return FIREBASE[code];
  const message = String(error?.message || '');
  if (error?.code || !message || (error?.name && error.name !== 'Error') || TECHNICAL.test(message)) return fallback;
  return message;
}
