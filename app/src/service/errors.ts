import type { AppError, ErrorCode } from '@tidemark/contracts';
import type { ZodError } from 'zod';

/** Expected failures thrown by services; the resolver wrapper turns them into AppError results. */
export class ServiceError extends Error {
  constructor(
    readonly code: Exclude<ErrorCode, 'INTERNAL'>,
    message: string,
    readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
  }
}

export const notFound=(what: string) => new ServiceError('NOT_FOUND', `${what} was not found. It may have been removed, or the demo data has not been loaded yet.`);

export function fieldErrorsOf(err: ZodError): Record<string, string[]> {
  const out: Record<string, string[]>={};
  for(const issue of err.issues) {
    const key=issue.path.length ? issue.path.join('.') : '(root)';
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

export function toAppError(e: unknown, correlationId: string): AppError {
  if(e instanceof ServiceError) return { code: e.code, message: e.message, correlationId, ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}) };
  return { code: 'INTERNAL', message: `Something went wrong on our side. Please try again; if it keeps happening, quote reference ${correlationId}.`, correlationId };
}
