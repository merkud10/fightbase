"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { PushSubscribeButton } from "@/components/push-subscribe-button";
import { stripLocalePrefix } from "@/lib/locale-path";
import { isNavigationItemActive } from "@/lib/navigation";

type HeaderNavigationProps = {
  homeHref: string;
  navLabel: string;
  menuLabel: string;
  closeMenuLabel: string;
  subscribeLabel: string;
  locale: string;
  navItems: Array<{
    href: string;
    label: string;
  }>;
};

const dockIcons: Record<string, string> = {
  "/": "M3 10l9-8 9 8v11h-7v-7h-4v7H3z",
  "/events": "M3 5h18v16H3zM7 3v5m10-5v5M3 11h18",
  "/predictions": "M4 20v-7h3v7zm7 0V4h3v16zm7 0V9h3v11z",
  "/rankings": "M6 3h12v6a6 6 0 0 1-12 0zM6 5H2q0 7 5 7m11-7h4q0 7-5 7m-5 3v6m-5 0h10",
  "/fighters": "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0"
};

const navigationPanelId = "primary-navigation-panel";

export function HeaderNavigation({
  homeHref,
  navLabel,
  menuLabel,
  closeMenuLabel,
  subscribeLabel,
  locale,
  navItems
}: HeaderNavigationProps) {
  const pathname = usePathname();
  const search = navItems.find((item) => stripLocalePrefix(item.href).pathname === "/search");
  const news = navItems.find((item) => stripLocalePrefix(item.href).pathname === "/news");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      setMenuOpen(false);
      menuButtonRef.current?.focus();
    };

    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  return (
    <>
      <header className="site-header">
        <div className="container site-header-inner">
          <Link href={homeHref} className="brand">
            <Image className="brand-logo" src="/icon.png" alt="" width={48} height={48} priority />
            <span>Fight<span className="brand-accent">Base</span></span>
          </Link>

          <div className="mobile-shortcuts">
            {search && (
              <Link href={search.href} aria-label={search.label} onClick={() => setMenuOpen(false)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                  <circle cx="10" cy="10" r="8" />
                  <path d="M16 16l6 6" />
                </svg>
              </Link>
            )}
            {news && <Link href={news.href} onClick={() => setMenuOpen(false)}>{news.label}</Link>}
          </div>
          <button
            ref={menuButtonRef}
            type="button"
            className="header-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls={navigationPanelId}
            aria-label={menuOpen ? closeMenuLabel : menuLabel}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="header-menu-icon" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          </button>

          <div
            id={navigationPanelId}
            className="header-navigation-panel"
            data-open={menuOpen ? "true" : "false"}
          >
            <div className="header-nav-shell">
              <nav className="nav-links" aria-label={navLabel}>
                {navItems.map((item) => {
                  const active = isNavigationItemActive(pathname, item.href);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="nav-link"
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMenuOpen(false)}
                    >
                      {item.label}
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="header-actions">
              <PushSubscribeButton label={subscribeLabel} locale={locale} />
            </div>
          </div>
        </div>
      </header>
      {!stripLocalePrefix(pathname).pathname.startsWith("/admin") && (
        <nav className="mobile-dock" aria-label={locale === "ru" ? "Быстрый доступ" : "Quick links"}>
          {navItems.map(({ href, label }) => {
            const icon = dockIcons[stripLocalePrefix(href).pathname];
            return icon ? (
              <Link key={href} href={href} aria-current={isNavigationItemActive(pathname, href) ? "page" : undefined}
                onClick={() => setMenuOpen(false)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={icon} />
                </svg>
                {label}
              </Link>
            ) : null;
          })}
        </nav>
      )}
    </>
  );
}
