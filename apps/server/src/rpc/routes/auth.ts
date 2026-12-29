import { z } from "zod";
import { AppError } from "../../errors.js";
import { base } from "./shared.js";

const LOGIN_WINDOW_MS = 60_000;
const LOGIN_MAX_FAILURES = 10;
const failedLogins = new Map<string, number[]>();

function pruneFailures(key: string, nowMs: number): number[] {
  const cutoff = nowMs - LOGIN_WINDOW_MS;
  const recent = (failedLogins.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length === 0) failedLogins.delete(key);
  else failedLogins.set(key, recent);
  return recent;
}

export const authRouter = {
  status: base.handler(({ context }) => ({
    authenticated: Boolean(context.principal),
    authRequired: context.authPort.authRequired,
    authMode: context.authPort.mode,
    principal: context.principal
      ? {
          actorId: context.principal.actorId,
          displayName: context.principal.displayName,
          roles: context.principal.roles,
          authMode: context.principal.authMode,
        }
      : null,
  })),
  login: base
    .input(z.object({ token: z.string().min(1).max(512) }))
    .handler(({ input, context }) => {
      if (context.authPort.mode === "team") {
        throw new AppError("BAD_REQUEST", "Token login is disabled in team SSO mode");
      }
      if (!context.authPort.authRequired) {
        return { authenticated: true };
      }
      const key = context.clientKey || "local";
      const nowMs = Date.now();
      const recentFailures = pruneFailures(key, nowMs);
      if (recentFailures.length >= LOGIN_MAX_FAILURES) {
        context.audit?.record({
          actorId: "anonymous",
          action: "auth.login",
          outcome: "denied",
          detail: { reason: "rate_limited" },
        });
        throw new AppError("TOO_MANY_REQUESTS", "Too many failed login attempts. Try again later.");
      }
      const token = input.token.trim();
      const verified = context.authPort.verifyLoginToken(token);
      if (!verified) {
        recentFailures.push(nowMs);
        failedLogins.set(key, recentFailures);
        context.audit?.record({
          actorId: "anonymous",
          action: "auth.login",
          outcome: "denied",
          detail: { reason: "invalid_token" },
        });
        throw new AppError("UNAUTHORIZED", "Invalid access token");
      }
      failedLogins.delete(key);
      context.setAuthCookie(token);
      context.audit?.record({
        actorId: verified.actorId,
        action: "auth.login",
        outcome: "ok",
      });
      return { authenticated: true };
    }),
  logout: base.handler(({ context }) => {
    context.clearAuthCookie();
    if (context.principal) {
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "auth.logout",
        outcome: "ok",
      });
    }
    return { authenticated: !context.authPort.authRequired };
  }),
};
