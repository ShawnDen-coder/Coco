import { createContext, useContext, useState } from "react";

export type AvatarUrlResolver = (account: string) => string | null | undefined;

/** Optional host-provided avatar resolver; defaults to initials-only with no external requests. */
export const AvatarUrlResolverContext = createContext<AvatarUrlResolver | undefined>(undefined);

interface PersonIdentity {
  name: string;
  login?: string;
}

function safeAvatarUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function accountOf(login: string | undefined) {
  if (typeof login !== "string") return undefined;
  const account = login.trim().split("@", 1)[0];
  return account && /^[a-zA-Z][a-zA-Z0-9._+-]{0,127}$/.test(account) ? account : undefined;
}

// Directory references can carry the account inside the display name instead of a login field.
function identity(name: string, login?: string): PersonIdentity {
  const label = typeof name === "string" ? name.trim() : "";
  const pair = /^([a-zA-Z][\w.+-]{0,127}?)(?:\s*-\s*|\s+)(\p{Script=Han}.*)$/u.exec(label);
  const account = accountOf(login ?? pair?.[1]);
  const display = pair && pair[1] === account ? pair[2] : label;
  return { name: display || account || "—", login: account };
}

export function PersonBadge({ name, login }: PersonIdentity) {
  const person = identity(name, login);
  const resolveAvatarUrl = useContext(AvatarUrlResolverContext);
  const [failedLogin, setFailedLogin] = useState<string>();
  const account = person.login;
  const avatarUrl =
    account && account !== failedLogin ? safeAvatarUrl(resolveAvatarUrl?.(account)) : undefined;
  return (
    <span className="inline-flex max-w-full items-center gap-2 align-middle">
      <span
        aria-hidden="true"
        className="relative inline-grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-caption font-medium text-muted-foreground outline -outline-offset-1 outline-black/10 dark:outline-white/10"
      >
        {Array.from(person.name)[0]?.toUpperCase()}
        {avatarUrl && (
          <img
            key={avatarUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="absolute inset-0 size-full object-cover"
            src={avatarUrl}
            onError={() => setFailedLogin(account)}
          />
        )}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="max-w-40 truncate font-medium" title={person.name}>
          {person.name}
        </span>
        {account && account !== person.name && (
          <span className="max-w-40 truncate text-caption text-muted-foreground" title={account}>
            {account}
          </span>
        )}
      </span>
    </span>
  );
}

function readPerson(value: unknown, declared: boolean): PersonIdentity | null {
  if (declared && typeof value === "string" && value.trim()) return { name: value };
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { type, name, login } = value as Record<string, unknown>;
  if (type !== "HumanUser" && type !== "Person" && !(declared && type == null)) return null;
  const display = typeof name === "string" ? name.trim() : "";
  const account = typeof login === "string" ? accountOf(login) : undefined;
  if (!display && !account) return null;
  return { name: display, login: account };
}

/** Leave unrelated and mixed arrays intact rather than silently dropping non-person entries. */
export function renderPeople(value: unknown, declared = false) {
  if (value == null || (!declared && typeof value !== "object")) return null;
  const values = Array.isArray(value) ? value : [value];
  if (!values.length) return "—";
  const people = [];
  const occurrences = new Map<string, number>();
  for (const item of values) {
    const person = readPerson(item, declared);
    if (!person) return null;
    const key = person.login || person.name;
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    people.push(<PersonBadge key={`${key}:${occurrence}`} {...person} />);
  }
  return (
    <span className="inline-flex min-w-28 flex-wrap items-center gap-x-4 gap-y-1.5">{people}</span>
  );
}
