/**
 * Error types shared by the account feature and the Express error middleware.
 * These errors carry the HTTP status and stable codes defined by API v1.
 */
export class ApiError extends Error {
  /**
   * Attach a status, API code, and optional field errors or retry timing to a failure.
   */
  constructor(status, code, message, options = {}) {
    super(message);
    Object.assign(this, { status, code, ...options });
  }
}

/**
 * Create a validation error keyed by the field the frontend should highlight.
 */
export function invalid(field, message) {
  return new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', {
    fields: { [field]: message },
  });
}
