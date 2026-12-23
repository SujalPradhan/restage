export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}
export const invalid = (message, details) => new ApiError(422, 'INVALID', message, details);
export const missing = (what) => new ApiError(404, 'NOT_FOUND', `${what} not found`);
