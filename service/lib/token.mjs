// Dependency-free: credential token format, generation, hashing and constant-time comparison.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const TOKEN_PREFIX = 'kordrun-ak1';
export const TOKEN_PATTERN = /^kordrun-ak1\.([0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;
export const KEY_ID_PATTERN = /^[0-9a-f]{16}$/;
export const CREDENTIAL_KIND = 'kordrun-audit-credential';

/** sha256 hex of the secret part (UTF-8 of the base64url text). */
export const hashSecret = secret => createHash('sha256').update(String(secret), 'utf8').digest('hex');

/** A new token from 8 random bytes (key ID) and 32 random bytes (secret, 43 base64url characters). */
export function generateToken() {
  const keyId = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  return { token: TOKEN_PREFIX + '.' + keyId + '.' + secret, keyId, secretSha256: hashSecret(secret) };
}

/** {keyId, secret} for a well-formed token, otherwise null. */
export function parseToken(token) {
  const match = typeof token === 'string' ? TOKEN_PATTERN.exec(token) : null;
  return match ? { keyId: match[1], secret: match[2] } : null;
}

/** {keyId, secret} from an Authorization header value "Bearer <token>", otherwise null. */
export function parseAuthorization(header) {
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([^\s]+)$/.exec(header.trim());
  return match ? parseToken(match[1]) : null;
}

const DUMMY = hashSecret('kordrun-audit-no-such-credential');
/** Constant-time comparison of sha256(secret) with a stored hex hash; a missing hash still spends the same work. */
export function compareSecret(secret, storedSha256) {
  const actual = Buffer.from(hashSecret(secret), 'hex');
  const valid = typeof storedSha256 === 'string' && /^[0-9a-f]{64}$/.test(storedSha256);
  const expected = Buffer.from(valid ? storedSha256 : DUMMY, 'hex');
  return timingSafeEqual(actual, expected) && valid;
}

/** The credential file content written only to the --out file. */
export const credentialFileContent = (project, token) =>
  JSON.stringify({ schema_version: 1, kind: CREDENTIAL_KIND, project, credential: token }) + '\n';
