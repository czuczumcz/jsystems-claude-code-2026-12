import Link from "next/link";
import { getConfig } from "@/server/config";
import { NavLinks, type NavItem } from "./nav-links";

export function Header() {
  const { businessDate, enableAnalytics } = getConfig();
  const items: NavItem[] = [
    { href: "/cases/new", label: "Nowa sprawa" },
    { href: "/cases", label: "Sprawy" },
    ...(enableAnalytics ? [{ href: "/analytics", label: "Analityka" }] : []),
  ];
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex h-[72px] w-full max-w-[1280px] items-center justify-between gap-8 px-6">
        <Link href="/cases/new" aria-label="Decision Copilot — strona główna">
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG wrapper around a raster image; no optimisation needed */}
          <img src="/logo.svg" alt="Logo" width={213} height={51} className="h-[51px] w-[213px]" />
        </Link>
        <div className="flex items-center gap-8">
          <NavLinks items={items} />
          <span className="rounded-full bg-background-mint px-4 py-1 text-sm font-semibold text-dark">
            Data biznesowa: {businessDate}
          </span>
        </div>
      </div>
    </header>
  );
}
