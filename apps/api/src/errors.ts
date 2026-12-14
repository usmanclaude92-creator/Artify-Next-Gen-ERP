/** An error the API reports to the caller as RFC 9457 `application/problem+json`. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly title: string,
    detail?: string,
    public readonly extra?: Record<string, unknown>
  ) {
    super(detail ?? title);
  }
}

export const badRequest = (code: string, title: string, detail?: string) => new AppError(400, code, title, detail);
export const unauthorized = (code: string, title: string, detail?: string) => new AppError(401, code, title, detail);
export const forbidden = (code: string, title: string, detail?: string) => new AppError(403, code, title, detail);
export const notFound = (what: string) => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (code: string, title: string, detail?: string) => new AppError(409, code, title, detail);
