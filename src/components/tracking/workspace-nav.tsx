"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "", label: "Dashboard" },
  { href: "/gantt", label: "Gantt" },
  { href: "/progress", label: "Progress" },
  { href: "/history", label: "History" },
  { href: "/changes", label: "Changes" },
  { href: "/exports", label: "Exports" },
  { href: "/team", label: "Team" },
] as const;

/** The project workspace's tabs. The current one is marked for assistive technology as well as by style. */
export function WorkspaceNav({ projectId }: { projectId: string }) {
  const path = usePathname();
  const base = `/projects/${projectId}`;
  return (
    <nav aria-label="Project" className="flex flex-wrap gap-1 border-b">
      {TABS.map((t) => {
        const href = `${base}${t.href}`;
        const current = t.href === "" ? path === base : path.startsWith(href);
        return (
          <Link
            key={t.label}
            href={href}
            aria-current={current ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              current
                ? "border-foreground font-semibold"
                : "text-muted-foreground border-transparent"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
