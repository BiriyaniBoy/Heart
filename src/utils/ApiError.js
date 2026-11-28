/**
 * A thrown error carrying an HTTP status code. Handled centrally by errorHandler.
 * `code` is an optional machine-readable reason (e.g. "SESSION_REPLACED")
 * that clients can branch on without parsing the human-readable message.
 */
export class ApiError extends Error {
  constructor(statusCode, message, code) {
    super(message);
    this.statusCode = statusCode;
    this.name = "ApiError";
    if (code) this.code = code;
  }
}
