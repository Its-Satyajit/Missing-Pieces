
import { NextResponse } from 'next/server';
import type { NextApiResponse } from 'next';

/* ---------- Error & Result Types (your originals) ---------- */
export type AppError =
  | { type: 'NetworkError'; message: string }
  | { type: 'NotFound'; message: string }
  | { type: 'ValidationError'; message: string }
  | { type: 'Unauthorized'; message: string }
  | { type: 'Unknown'; message: string }
  | { type: 'DatabaseError'; message: string };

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

export const ok = <T>(data: T): Success<T> => ({
  status: 'success',
  data,
});

export const err = <E>(error: E): Failure<E> => ({
  status: 'failure',
  error,
});

export type DalReturn<T> = Promise<AppResult<T, AppError>>;
export type ActionReturn<T> = Promise<AppResult<T, AppError>>;
export type APIReturn<T> = Promise<AppResult<T, AppError>>;

/* ---------- HTTP mapping + helpers ---------- */

/**
 * Map application error types to sensible HTTP status codes.
 * Adjust mapping to your liking.
 */
export const mapErrorToStatus = (e: AppError): number => {
  switch (e.type) {
    case 'NetworkError':
      return 503;
    case 'NotFound':
      return 404;
    case 'ValidationError':
      return 400;
    case 'Unauthorized':
      return 401;
    case 'DatabaseError':
      return 500;
    case 'Unknown':
    default:
      return 500;
  }
};

/**
 * A small error class that carries an HTTP status and the AppResult body.
 * Throwing this from a server action or route makes it explicit what's happening.
 */
export class ApiError extends Error {
  public status: number;
  public body: AppResult<null, AppError>;

  constructor(result: Failure<AppError>) {
    super(result.error.message);
    this.status = mapErrorToStatus(result.error);
    this.body = result as Failure<AppError>;
    // maintain prototype chain for instanceof checks
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

/* ----------------- Conversion helpers ----------------- */

/**
 * Convert AppResult -> NextResponse (app router / edge).
 * Use this in Route Handlers or when returning from edge functions.
 *
 * Example:
 *   return toNextResponse(result);
 */
export const toNextResponse = <T>(result: AppResult<T, AppError>) => {
  if (result.status === 'success') {
    return NextResponse.json(result, { status: 200 });
  }
  const status = mapErrorToStatus(result.error);
  return NextResponse.json(result, { status });
};

/**
 * Send AppResult using the pages-api style NextApiResponse (pages/* API routes).
 *
 * Example:
 *   sendNextApiResponse(res, result);
 */
export const sendNextApiResponse = <T>(
  res: NextApiResponse,
  result: AppResult<T, AppError>
) => {
  if (result.status === 'success') {
    return res.status(200).json(result);
  }
  const status = mapErrorToStatus(result.error);
  return res.status(status).json(result);
};

/**
 * Throw an ApiError if the result is a failure.
 * Use in server actions to make caller observe a non-2xx status.
 *
 * Example in server action:
 *   const r = await userCreate(...);
 *   throwIfFailure(r); // will throw ApiError on failure
 *   return r.data;     // or return ok(r.data) depending on your flow
 */
export const throwIfFailure = <T>(result: AppResult<T, AppError>): asserts result is Success<T> => {
  if (result.status === 'failure') {
    throw new ApiError(result);
  }
};

/* ----------------- Small convenience helpers ----------------- */

/**
 * If you want the raw HTTP status that an AppResult would produce:
 */
export const httpStatusFromResult = <T>(result: AppResult<T, AppError>): number =>
  result.status === 'success' ? 200 : mapErrorToStatus(result.error);
