"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Route } from "next";

const routes: Array<{ href: Route; label: string }> = [
  { href: "/", label: "Dashboard" },
  { href: "/extraction", label: "Extraction Studio" },
  { href: "/forms", label: "Form Builder" },
  { href: "/signing", label: "Document Signing" },
  { href: "/login", label: "Auth" }
];

export function TopNav() {
  const pathname = usePathname();

  return (
    <nav className="sticky top-4 z-50 mx-auto flex w-[min(1100px,92vw)] flex-col items-start gap-3 rounded-2xl border border-white/40 bg-white/70 px-4 py-3 shadow-soft backdrop-blur sm:flex-row sm:items-center sm:justify-between">
      <img src="/logo.svg" alt="Document Forge Cloud" className="h-8 w-auto" />
      <div className="flex w-full flex-wrap gap-2 sm:w-auto">
        {routes.map((route) => {
          const active = pathname === route.href;
          return (
            <Link
              key={route.href}
              href={route.href}
              className={`rounded-xl px-3 py-2 text-sm transition ${
                active
                  ? "bg-brand-700 text-white"
                  : "bg-white/80 text-brand-900 hover:bg-brand-100"
              }`}
            >
              {route.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
