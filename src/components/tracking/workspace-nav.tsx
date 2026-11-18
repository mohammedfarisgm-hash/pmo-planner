"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

const TABS = [
  { href: "", key: "dashboard" },
  { href: "/gantt", key: "gantt" },
  { href: "/progress", key: "progress" },
  { href: "/history", key: "history" },
  { href: "/changes", key: "changes" },
  { href: "/exports", key: "exports" },
  { href: "/team", key: "team" },
] as const;

/** The project workspace's tabs. The current one is marked for assistive technology as well as by style. */
export function WorkspaceNav({ projectId }: { projectId: string }) {
  const path = usePathname();
  const words = useTranslations("workspace");
  const base = `/projects/${projectId}`;
  return (
    <nav aria-label={words("navLabel")} className="flex flex-wrap gap-1 border-b">
      {TABS.map((t) => {
        const href = `${base}${t.href}`;
        const current = t.href === "" ? path === base : path.startsWith(href);
        return (
          <Link
            key={t.key}
            href={href}
            aria-current={current ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              current
                ? "border-foreground font-semibold"
                : "text-muted-foreground border-transparent"
            }`}
          >
            {words(`tabs.${t.key}`)}
          </Link>
        );
      })}
    </nav>
  );
}
