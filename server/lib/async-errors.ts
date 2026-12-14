/**
 * Express 4 does not catch errors thrown (or promises rejected) inside async route handlers:
 * the request hangs until the client times out and the error only reaches 'unhandledRejection'.
 * This wraps every route handler so a rejected promise is passed to next(err), i.e. to the
 * app's error handler, which answers 4xx for rule errors and 500 otherwise.
 *
 * Import once, before any router is created (server/index.ts).
 */
import express from 'express'
import type { NextFunction, Request, Response } from 'express'

type Handler = (req: Request, res: Response, next: NextFunction) => unknown

const wrap = (fn: unknown) => {
  // Error handlers (4 args) and non-functions are left alone
  if (typeof fn !== 'function' || fn.length === 4) return fn
  const handler = fn as Handler
  return function wrapped(req: Request, res: Response, next: NextFunction) {
    try {
      const out = handler(req, res, next)
      if (out && typeof (out as Promise<unknown>).catch === 'function') (out as Promise<unknown>).catch(next)
    } catch (err) { next(err) }
  }
}

// router.use(asyncMiddleware) — e.g. a module's "installed?" or permission check that queries
// the database. Routers passed to use() are functions too; wrapping them is harmless.
const routerProto = Object.getPrototypeOf(express.Router()) as { use: (...a: unknown[]) => unknown }
const originalUse = routerProto.use
routerProto.use = function (this: unknown, ...args: unknown[]) {
  return originalUse.apply(this, args.map(a => (Array.isArray(a) ? a.flat(Infinity).map(wrap) : wrap(a))))
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'all'] as const
const proto = (express as unknown as { Route: { prototype: Record<string, (...h: unknown[]) => unknown> } }).Route.prototype
for (const m of METHODS) {
  const original = proto[m]
  proto[m] = function (this: unknown, ...handlers: unknown[]) {
    return original.apply(this, handlers.flat(Infinity).map(wrap))
  }
}
