import type { AuthUser } from "../access/context.js";

declare global {
  namespace Express {
    interface Request {
      /** Correlation id: taken from a valid incoming x-request-id header or generated. */
      requestId: string;
      /** Exact bytes of a JSON body (needed to verify webhook signatures). */
      rawBody?: Buffer;
      /** Set by `authenticate`. */
      user?: AuthUser;
    }
  }
}

export {};
