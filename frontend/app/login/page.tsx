"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";

import { api, getSafeErrorMessage } from "@/lib/api";
import { hasSession, setSession } from "@/lib/auth";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (hasSession()) {
      router.replace("/dashboard");
    }
  }, [router]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setStatus("Signing in...");
    try {
      const response = await api.login(email, password);
      const profile = await api.me(response.access_token);
      setSession(response.access_token, profile.email, profile.full_name);
      setStatus("Authenticated. Redirecting...");
      router.replace("/dashboard");
    } catch (err) {
      setStatus(getSafeErrorMessage(err, "Sign-in failed. Please verify your credentials and try again."));
    }
  }

  return (
    <section className="mx-auto flex min-h-screen w-[min(1100px,92vw)] items-center justify-center">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-white/50 bg-white/80 shadow-soft backdrop-blur md:grid-cols-2">
        <div className="hidden bg-brand-700 p-8 text-white md:block">
          <img src="/logo.svg" alt="Document Forge Cloud" className="h-10 w-auto" />
          <h2 className="mt-3 font-display text-3xl">Document Workspace</h2>
          <p className="mt-3 text-sm text-brand-100">Securely manage extraction, forms, signing, and tokens from one dashboard.</p>
        </div>

        <div className="p-7">
          <p className="text-sm uppercase tracking-[0.15em] text-brand-700">Welcome Back</p>
          <h1 className="font-display text-3xl text-brand-900">Sign in</h1>
          <p className="mt-1 text-sm text-brand-700">Access your dashboard and document tools.</p>

          <form className="mt-5 space-y-3" onSubmit={login}>
            <label htmlFor="login-email" className="sr-only">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
            <label htmlFor="login-password" className="sr-only">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
            <button type="submit" className="w-full rounded-xl bg-brand-700 px-4 py-2 text-sm text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300">
              Sign in
            </button>
          </form>

          <p aria-live="polite" className="mt-3 min-h-5 text-sm text-brand-700">{status}</p>
          <p className="mt-4 text-sm text-brand-700">
            New here? <Link href="/signup" className="font-medium text-brand-900 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300">Create account</Link>
          </p>
        </div>
      </div>
    </section>
  );
}

