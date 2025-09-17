
import { NextResponse } from 'next/server';
import type { NextApiResponse } from 'next';
import { ZodError } from 'zod';

/* --------------------- App Error Types --------------------- */

export type AppErrorBase = {
  message: string;
  meta?: Record<string, unknown> | null;
};

export type AppError =
  | ({ type: 'NetworkError' } & AppErrorBase)
  | ({ type: 'NotFound' } & AppErrorBase)
  | ({ type: 'ValidationError' } & AppErrorBase & { issues?: unknown })
  | ({ type: 'Unauthorized' } & AppErrorBase)
  | ({ type: 'Forbidden' } & AppErrorBase)
  | ({ type: 'BadRequest' } & AppErrorBase)
  | ({ type: 'Conflict' } & AppErrorBase)
  | ({ type: 'Timeout' } & AppErrorBase)
  | ({ type: 'RateLimited' } & AppErrorBase)
  | ({ type: 'ExternalService' } & AppErrorBase & { status?: number })
  | ({ type: 'ParseError' } & AppErrorBase)
  | ({ type: 'Abort' } & AppErrorBase)
  | ({ type: 'DatabaseError' } & AppErrorBase)
  | ({ type: 'Unknown' } & AppErrorBase);

/* --------------------- Result Types --------------------- */

export type Success<T> = {
  status: 'success';
  data: T;
  error?: never;
};

export type Failure<E> = {
  status: 'failure';
  error: E;
  data?: never;
};

export type AppResult<T, E> = Success<T> | Failure<E>;

export const ok = <T>(data: T): Success<T> => ({ status: 'success', data });
export const err = <E>(error: E): Failure<E> => ({ status: 'failure', error });

export type DalReturn<T> = Promise<AppResult<T, AppError>>;
export type ActionReturn<T> = Promise<AppResult<T, AppError>>;
export type APIReturn<T> = Promise<AppResult<T, AppError>>;

/* --------------------- Normalization --------------------- */

const toMessage = (v: unknown): string =>
  typeof v === 'string' ? v : v instanceof Error ? v.message : JSON.stringify(v);

export const normalizeError = (error: unknown): AppError => {
  if (error instanceof ZodError) {
    return {
      type: 'ValidationError',
      message: 'Validation failed',
      issues: error.issues,
      meta: { formatted: error.format ? error.format() : undefined },
    };
  }

  if (error && typeof error === 'object' && 'type' in (error as any) && 'message' in (error as any)) {
    return error as AppError;
  }

  if (error instanceof Error) {
    const name = error.name || '';
    const message = error.message || toMessage(error);
    const anyErr = error as any;

    if (name === 'AbortError' || message.toLowerCase().includes('aborted')) {
      return { type: 'Abort', message, meta: { name, stack: anyErr.stack } };
    }
    if (message.match(/timed out|timeout|ETIMEDOUT/i) || anyErr.code === 'ETIMEDOUT') {
      return { type: 'Timeout', message, meta: { name, code: anyErr.code } };
    }
    if (anyErr.code === 'ECONNREFUSED' || anyErr.code === 'ENOTFOUND' || message.match(/connect (refused|failed)/i)) {
      return { type: 'NetworkError', message, meta: { name, code: anyErr.code } };
    }
    if (/unauthor/i.test(message) || anyErr.code === 401) {
      return { type: 'Unauthorized', message, meta: { name, code: anyErr.code } };
    }
    if (/forbid|forbidden/i.test(message) || anyErr.code === 403) {
      return { type: 'Forbidden', message, meta: { name, code: anyErr.code } };
    }
    if (/rate limit|too many requests|429/i.test(message) || anyErr.code === 'EAI_AGAIN') {
      return { type: 'RateLimited', message, meta: { name, code: anyErr.code } };
    }
    if (error instanceof SyntaxError || /unexpected token/i.test(message) || /failed to parse/i.test(message)) {
      return { type: 'ParseError', message, meta: { name } };
    }
    if (anyErr.code === '23505' || /duplicate key|unique constraint|duplicate entry/i.test(message) || anyErr.code === 'ER_DUP_ENTRY') {
      return { type: 'Conflict', message, meta: { code: anyErr.code, detail: anyErr.detail || anyErr.sqlMessage || message } };
    }
    if (/syntax error at|query failed|database|SQL|ECONNRESET/i.test(message) || anyErr.code === 'ECONNRESET') {
      return { type: 'DatabaseError', message, meta: { code: anyErr.code, stack: anyErr.stack } };
    }
    if (anyErr.response && typeof anyErr.response === 'object') {
      const status = anyErr.response.status;
      const respData = anyErr.response.data;
      if (status === 401) return { type: 'Unauthorized', message: toMessage(respData ?? message), meta: { status } };
      if (status === 403) return { type: 'Forbidden', message: toMessage(respData ?? message), meta: { status } };
      if (status === 404) return { type: 'NotFound', message: toMessage(respData ?? message), meta: { status } };
      if (status === 429) return { type: 'RateLimited', message: toMessage(respData ?? message), meta: { status } };
      if (status >= 400 && status < 500) return { type: 'BadRequest', message: toMessage(respData ?? message), meta: { status } };
      if (status >= 500) return { type: 'ExternalService', message: toMessage(respData ?? message), meta: { status } };
    }

    return { type: 'Unknown', message, meta: { name, stack: anyErr.stack } };
  }

  if (error && typeof error === 'object') {
    const anyErr = error as Record<string, unknown>;
    const message = (anyErr.message as string) ?? JSON.stringify(anyErr);
    if ('status' in anyErr && typeof anyErr.status === 'number') {
      const st = anyErr.status as number;
      if (st === 401) return { type: 'Unauthorized', message, meta: anyErr };
      if (st === 403) return { type: 'Forbidden', message, meta: anyErr };
      if (st === 404) return { type: 'NotFound', message, meta: anyErr };
      if (st === 409) return { type: 'Conflict', message, meta: anyErr };
      if (st >= 400 && st < 500) return { type: 'BadRequest', message, meta: anyErr };
      if (st >= 500) return { type: 'ExternalService', message, meta: anyErr };
    }
    return { type: 'Unknown', message, meta: anyErr };
  }

  return { type: 'Unknown', message: toMessage(error), meta: null };
};

/* --------------------- HTTP Mapping --------------------- */

export const mapErrorToStatus = (e: AppError): number => {
  switch (e.type) {
    case 'NetworkError': return 503;
    case 'ExternalService': return e.meta?.['status'] as number ?? 502;
    case 'NotFound': return 404;
    case 'ValidationError': case 'ParseError': case 'BadRequest': return 400;
    case 'Unauthorized': return 401;
    case 'Forbidden': return 403;
    case 'Conflict': return 409;
    case 'RateLimited': return 429;
    case 'Timeout': return 504;
    case 'Abort': return 499;
    case 'DatabaseError': return 500;
    case 'Unknown': default: return 500;
  }
};

/* --------------------- ApiError & Serialization --------------------- */

export class ApiError extends Error {
  public status: number;
  public body: Failure<AppError>;

  constructor(input: unknown) {
    const appErr = normalizeError(input);
    super(appErr.message);
    this.status = mapErrorToStatus(appErr);
    this.body = err<AppError>(appErr);
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export const safeSerializeError = (e: AppError, { includeStack = false } = {}) => {
  const { message, meta } = e;
  const out: Record<string, unknown> = { type: e.type, message };
  if (meta) {
    try {
      out.meta = JSON.parse(JSON.stringify(meta));
    } catch {
      out.meta = { ...meta };
    }
  }
  if (e.type === 'ValidationError' && (e as any).issues) {
    out.issues = (e as any).issues;
  }
  if (includeStack && meta && meta.stack) {
    out.stack = meta.stack;
  }
  return out;
};

/* --------------------- Converters & helpers --------------------- */

export const toNextResponse = <T>(result: AppResult<T, AppError>) => {
  if (result.status === 'success') return NextResponse.json(result, { status: 200 });
  const status = mapErrorToStatus(result.error);
  return NextResponse.json(result, { status });
};

export const sendNextApiResponse = <T>(res: NextApiResponse, result: AppResult<T, AppError>) => {
  if (result.status === 'success') return res.status(200).json(result);
  const status = mapErrorToStatus(result.error);
  return res.status(status).json(result);
};

export const throwIfFailure = <T>(result: AppResult<T, AppError>): asserts result is Success<T> => {
  if (result.status === 'failure') {
    throw new ApiError(result.error);
  }
};

export const wrapAsync = async <T>(fn: () => Promise<T>): Promise<AppResult<T, AppError>> => {
  try {
    const data = await fn();
    return ok(data);
  } catch (e) {
    return err(normalizeError(e));
  }
};

export const httpStatusFromResult = <T>(result: AppResult<T, AppError>): number =>
  result.status === 'success' ? 200 : mapErrorToStatus(result.error);

export default {
  ok,
  err,
  normalizeError,
  mapErrorToStatus,
  toNextResponse,
  sendNextApiResponse,
  throwIfFailure,
  ApiError,
  wrapAsync,
  safeSerializeError,
  httpStatusFromResult,
};
