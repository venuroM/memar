export type ErrorCode =
  | "USAGE"
  | "NOT_FOUND"
  | "TEMPLATE_PARSE"
  | "TEMPLATE_INVALID"
  | "RENDER_ERROR"
  | "MISSING_VAR"
  | "INVALID_VAR"
  | "TARGET_NOT_EMPTY"
  | "TARGET_NOT_DIRECTORY"
  | "CONFLICT"
  | "IO_ERROR"
  | "AGENT_NOT_FOUND"
  | "AGENT_LAUNCH_FAILED"
  | "NOT_COMPILED"
  | "UNSUPPORTED"
  | "BAD_REQUEST"
  | "INTERNAL";

export interface MemarErrorOptions {
  hint?: string;
  field?: string;
  cause?: unknown;
}

/** Every expected failure in Memar is a MemarError with a stable code. */
export class MemarError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly field?: string;

  constructor(code: ErrorCode, message: string, options: MemarErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "MemarError";
    this.code = code;
    this.hint = options.hint;
    this.field = options.field;
  }
}

export function isMemarError(error: unknown): error is MemarError {
  return error instanceof MemarError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export const HTTP_STATUS_BY_CODE: Record<ErrorCode, number> = {
  USAGE: 400,
  NOT_FOUND: 404,
  TEMPLATE_PARSE: 422,
  TEMPLATE_INVALID: 422,
  RENDER_ERROR: 422,
  MISSING_VAR: 422,
  INVALID_VAR: 422,
  TARGET_NOT_EMPTY: 409,
  TARGET_NOT_DIRECTORY: 409,
  CONFLICT: 409,
  IO_ERROR: 500,
  AGENT_NOT_FOUND: 404,
  AGENT_LAUNCH_FAILED: 500,
  NOT_COMPILED: 409,
  UNSUPPORTED: 422,
  BAD_REQUEST: 400,
  INTERNAL: 500,
};
