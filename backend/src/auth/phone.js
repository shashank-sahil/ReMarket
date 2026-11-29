/**
 * Phone verification challenges for sign-in and account phone changes. The
 * current delivery mode uses a fixed code restricted to loopback development.
 */
import { randomUUID } from 'node:crypto';
import { ApiError, invalid } from './errors.js';

const MAX_ATTEMPTS = 5;
const COOLDOWN = 60_000;
const LIFETIME = 600_000;

/**
 * Create challenge handlers using the shared MongoDB collection and local OTP settings.
 */
export function phoneChallenges(db, config) {
  const collection = db.collection('phoneChallenges');

  /**
   * Return a provider-unavailable error when local OTP mode is disabled.
   */
  function requireDelivery() {
    if (!config.localOtp) {
      throw new ApiError(503, 'PROVIDER_UNAVAILABLE', 'SMS verification is unavailable.');
    }
  }

  /**
   * Validate the phone number and create or replace its challenge after the cooldown.
   * The phone and purpose form a unique record key so concurrent requests cannot
   * create multiple active challenges for the same operation.
   */
  async function start(phone, purpose, accountId = null) {
    if (typeof phone !== 'string' || !/^\+[1-9]\d{7,14}$/.test(phone)) {
      throw invalid('phone', 'Use an international phone number such as +919876543210.');
    }
    requireDelivery();
    const now = Date.now();
    const id = randomUUID();
    const expiresAt = new Date(now + LIFETIME);
    const resendAvailableAt = new Date(now + COOLDOWN);
    try {
      await collection.updateOne(
        { _id: purpose + ':' + phone, resendAvailableAt: { $lte: new Date(now) } },
        { $set: {
          id, phone, purpose, accountId, expiresAt, resendAvailableAt,
          cleanupAt: new Date(now + 86_400_000),
          attempts: 0, consumed: false,
        } },
        { upsert: true },
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      throw new ApiError(429, 'RATE_LIMITED', 'Wait before requesting another code.', {
        retryAfter: COOLDOWN / 1000,
      });
    }
    return { id, expiresAt, resendAvailableAt };
  }

  /**
   * Check the challenge scope, expiry, and attempt limit in the atomic MongoDB update.
   * A wrong code increments the counter. A correct code consumes the challenge
   * so concurrent requests cannot redeem it twice.
   */
  async function verify(id, code, purpose, accountId = null) {
    if (typeof code !== 'string' || !/^\d{4,6}$/.test(code)) {
      throw invalid('code', 'Enter the verification code.');
    }
    requireDelivery();
    const key = { id, purpose, accountId };
    const correct = code === '0000';
    const challenge = await collection.findOneAndUpdate(
      { ...key, consumed: false, expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_ATTEMPTS } },
      correct ? { $set: { consumed: true } } : { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );

    if (correct && challenge) return challenge.phone;
    const current = challenge ?? await collection.findOne(key);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Verification challenge unavailable.');
    if (current.expiresAt.getTime() <= Date.now()) {
      throw new ApiError(410, 'CHALLENGE_EXPIRED', 'Request a new verification code.');
    }
    if (current.consumed) throw new ApiError(409, 'CHALLENGE_USED', 'This code has already been used.');
    if (current.attempts >= MAX_ATTEMPTS) {
      const retryAfter = Math.max(1, Math.ceil((current.resendAvailableAt.getTime() - Date.now()) / 1000));
      throw new ApiError(429, 'ATTEMPTS_EXHAUSTED', 'Request a new verification code.', { retryAfter });
    }
    throw new ApiError(400, 'INVALID_CODE', 'The verification code is incorrect.');
  }

  return { start, verify };
}
