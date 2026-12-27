import { timingSafeEqual } from "node:crypto";

export const AUTH_COOKIE_NAME = "coco_token";

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function isRequestAuthenticated(
  authHeader: string | undefined,
  cookieToken: string | undefined,
  expectedToken: string | null,
): boolean {
  if (!expectedToken) return true;
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && safeEqual(token, expectedToken)) return true;
  }
  if (cookieToken && safeEqual(cookieToken, expectedToken)) return true;
  return false;
}
