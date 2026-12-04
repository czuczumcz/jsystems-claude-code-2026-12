import "server-only";
import type { ApiError } from "@/shared";

/** A failure with an HTTP status and the shared error body (ADR-000 §6). */
export class ApiException extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: Record<string, string>;
  constructor(status: number, code: string, message: string, fieldErrors?: Record<string, string>) {
    super(message);
    this.name = "ApiException";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export function errorBody(e: ApiException): ApiError {
  return { error: { code: e.code, message: e.message, ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}) } };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Runs a handler body; maps `ApiException` to the shared error body and anything else to a generic 500. */
export async function respond(run: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApiException) return jsonResponse(errorBody(err), err.status);
    console.error("[api] unexpected error", err);
    return jsonResponse(
      errorBody(new ApiException(500, "INTERNAL", "Wystąpił nieoczekiwany błąd serwera. Spróbuj ponownie.")),
      500,
    );
  }
}
