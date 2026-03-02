"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";

import { api } from "@/lib/api";
import { clearSession, getAccessToken, getSessionEmail, getSessionFullName, setSession } from "@/lib/auth";

const MENU_ITEMS = [
  { href: "/dashboard", label: "Render API Console" },
  { href: "/dashboard/extraction", label: "Template Based Extraction" },
  { href: "/dashboard/image-info", label: "Image Information Extraction" },
  { href: "/dashboard/webpage-media", label: "Webpage Media Extraction" },
  { href: "/dashboard/forms", label: "Form Builder" },
  { href: "/dashboard/signing", label: "Document Signing" },
  { href: "/dashboard/settings", label: "Settings" },
  { href: "/dashboard/settings/tokens", label: "Tokens", isChild: true }
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [authLoading, setAuthLoading] = useState(true);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const profileButtonRef = useRef<HTMLButtonElement | null>(null);

  function closeMenu(returnFocus = false) {
    setMenuOpen(false);
    if (returnFocus) {
      requestAnimationFrame(() => profileButtonRef.current?.focus());
    }
  }

  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      router.replace("/login");
      setAuthLoading(false);
      return;
    }

    const cachedEmail = getSessionEmail();
    const cachedFullName = getSessionFullName();
    if (cachedEmail && cachedFullName) {
      setFullName(cachedFullName);
      setEmail(cachedEmail);
      setAuthLoading(false);
      return;
    }

    api.me(token)
      .then((profile) => {
        setSession(token, profile.email, profile.full_name);
        setFullName(profile.full_name);
        setEmail(profile.email);
        setAuthLoading(false);
      })
      .catch(() => {
        clearSession();
        router.replace("/login");
        setAuthLoading(false);
      });
  }, [router]);

  useEffect(() => {
    closeMenu(false);
  }, [pathname]);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (!menuRef.current) return;
      const target = event.target as Node;
      if (!menuRef.current.contains(target)) {
        closeMenu(false);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

  useEffect(() => {
    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeMenu(true);
      }
    }
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const firstItem = menuRef.current?.querySelector<HTMLElement>("[role='menuitem']");
    firstItem?.focus();
  }, [menuOpen]);

  useEffect(() => {
    const currentTheme = document.documentElement.classList.contains("dark") ? "dark" : "light";
    setTheme(currentTheme);
  }, []);

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }

    const menuItems = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[role='menuitem']"));
    if (!menuItems.length) return;

    const currentIndex = menuItems.findIndex((item) => item === document.activeElement);
    const current = currentIndex >= 0 ? currentIndex : 0;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      menuItems[(current + 1) % menuItems.length].focus();
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      menuItems[(current - 1 + menuItems.length) % menuItems.length].focus();
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      menuItems[0].focus();
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      menuItems[menuItems.length - 1].focus();
      return;
    }

    if (event.key === " ") {
      const active = document.activeElement as HTMLElement | null;
      if (active?.tagName === "A") {
        event.preventDefault();
        active.click();
      }
    }
  }

  const profileLabel = useMemo(() => {
    const normalizedFullName = fullName.trim();
    if (normalizedFullName) {
      return normalizedFullName;
    }
    const normalizedEmail = email.trim();
    if (normalizedEmail) {
      return normalizedEmail;
    }
    return "Loading...";
  }, [fullName, email]);

  const initials = useMemo(() => {
    const source = profileLabel.trim();
    if (!source || source === "Loading...") {
      return "U";
    }
    return source.slice(0, 1).toUpperCase();
  }, [profileLabel]);

  function logout() {
    clearSession();
    router.replace("/login");
  }

  function toggleTheme() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    document.documentElement.classList.toggle("dark", nextTheme === "dark");
    localStorage.setItem("documentforge-theme", nextTheme);
    setTheme(nextTheme);
  }

  const sectionTitle = useMemo(() => {
    if (pathname === "/dashboard") {
      return "Render API Console";
    }
    const active = MENU_ITEMS.find((item) => item.href === pathname);
    return active?.label || "Dashboard";
  }, [pathname]);

  if (authLoading) {
    return (
      <div className="mx-auto flex min-h-screen w-[min(1220px,95vw)] items-center justify-center py-4">
        <div className="w-full max-w-lg rounded-3xl border border-white/50 bg-white/80 p-6 text-center shadow-soft backdrop-blur">
          <p className="text-xs uppercase tracking-[0.16em] text-brand-700">Loading</p>
          <h2 className="mt-1 font-display text-2xl text-brand-900">Checking your session...</h2>
          <p className="mt-2 text-sm text-brand-700">One moment while we prepare the workspace shell.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen w-[min(1220px,95vw)] flex-col gap-4 py-4 lg:flex-row">
      <aside className="w-full shrink-0 rounded-3xl border border-white/50 bg-white/75 p-4 shadow-soft backdrop-blur lg:w-64">
        <div className="workspace-badge mb-4 rounded-2xl border border-brand-600 px-3 py-3">
          <img src="/logo.svg" alt="Document Forge Cloud" className="h-8 w-auto" />
          <p className="mt-2 text-xs uppercase tracking-[0.15em] text-brand-700">Workspace</p>
        </div>
        <nav aria-label="Dashboard sections" className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-1">
          {MENU_ITEMS.map((item) => {
            if (item.isChild && !pathname.startsWith("/dashboard/settings")) {
              return null;
            }

            const active = item.href === "/dashboard/settings"
              ? pathname.startsWith("/dashboard/settings")
              : pathname === item.href;

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`block rounded-xl px-3 py-2 text-sm transition ${
                  active
                    ? "bg-brand-700 text-white"
                    : "text-brand-800 hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
                } ${item.isChild ? "ml-3 text-xs" : ""}`}
              >
                {item.isChild ? `↳ ${item.label}` : item.label}
              </Link>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <header className="relative z-40 flex flex-col items-start justify-between gap-3 rounded-3xl border border-white/50 bg-white/75 px-4 py-3 shadow-soft backdrop-blur sm:flex-row sm:items-center">
          <div>
            <p className="text-xs uppercase tracking-[0.15em] text-brand-700">Dashboard</p>
            <p className="font-display text-xl text-brand-900">{sectionTitle}</p>
          </div>

          <div ref={menuRef} className="relative z-50">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Open profile menu"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="profile-menu"
              ref={profileButtonRef}
              className="flex max-w-full items-center gap-2 rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm text-brand-800 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-brand-700 text-xs font-semibold text-white">
                {initials}
              </span>
              <span className="max-w-[38vw] truncate sm:max-w-44">{profileLabel}</span>
            </button>

            {menuOpen ? (
              <div
                id="profile-menu"
                role="menu"
                aria-label="Profile menu"
                onKeyDown={onMenuKeyDown}
                className="absolute right-0 z-[70] mt-2 w-52 max-w-[92vw] rounded-xl border border-brand-200 bg-white p-2 shadow-soft"
              >
                <Link
                  href="/dashboard/settings/tokens"
                  role="menuitem"
                  className="block rounded-lg px-3 py-2 text-sm text-brand-800 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
                >
                  Tokens
                </Link>
                <button
                  type="button"
                  onClick={toggleTheme}
                  role="menuitem"
                  className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm text-brand-800 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
                >
                  Switch to {theme === "dark" ? "Light" : "Dark"} mode
                </button>
                <button
                  type="button"
                  onClick={logout}
                  role="menuitem"
                  className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
                >
                  Logout
                </button>
              </div>
            ) : null}
          </div>
        </header>

        <main className="relative z-0 min-w-0 rounded-3xl border border-white/50 bg-white/70 p-5 shadow-soft backdrop-blur">
          {children}
        </main>
      </div>
    </div>
  );
}
