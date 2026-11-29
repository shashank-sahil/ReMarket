export class ApiError extends Error {
  constructor(status, code, message, options = {}) {
    super(message);
    Object.assign(this, { status, code, ...options });
  }
}

export function invalid(field, message) {
  return new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', {
    fields: { [field]: message },
  });
}
