import type { NextFunction, Request, Response } from "express";

/**
 * Express 4 does not forward rejected promises from async handlers to error
 * middleware — an uncaught rejection there just hangs the request forever.
 * Every async route handler must be wrapped in this so unexpected failures
 * still produce a response instead of a silent timeout.
 */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}
