import { z } from "zod";
import { AppError } from "../../errors.js";
import { base } from "./shared.js";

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
  login: base.input(z.object({ token: z.string().min(1) })).handler(({ input, context }) => {
    if (context.authPort.mode === "team") {
      throw new AppError("BAD_REQUEST", "Token login is disabled in team SSO mode");
    }
    if (!context.authPort.authRequired) {
      return { authenticated: true };
    }
    const verified = context.authPort.verifyLoginToken(input.token);
    if (!verified) {
      context.audit?.record({
        actorId: "anonymous",
        action: "auth.login",
        outcome: "denied",
        detail: { reason: "invalid_token" },
      });
      throw new AppError("UNAUTHORIZED", "Invalid access token");
    }
    context.setAuthCookie(input.token);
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
