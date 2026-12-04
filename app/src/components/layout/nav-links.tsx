"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

export interface NavItem {
  href: string;
  label: string;
}

export function NavLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  // "/cases" is active for the list and case screens, but not for "/cases/new".
  const isActive = (href: string) => {
    if (href === "/cases") {
      return pathname === "/cases" || (pathname.startsWith("/cases/") && !pathname.startsWith("/cases/new"));
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  };
  return (
    <nav aria-label="Nawigacja główna" className="flex items-center gap-6">
      {items.map((item) => {
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "text-base leading-[22px] font-semibold transition-colors hover:text-primary",
              active ? "text-primary" : "text-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
