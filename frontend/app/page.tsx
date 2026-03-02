"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { hasSession } from "@/lib/auth";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    router.replace(hasSession() ? "/dashboard" : "/login");
  }, [router]);

  return <div className="flex min-h-screen items-center justify-center text-sm text-brand-700">Redirecting...</div>;
}

