"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";

import { api, getSafeErrorMessage } from "@/lib/api";
import { hasSession, setSession } from "@/lib/auth";

export default function SignupPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [status, setStatus] = useState("");

  function validateSignupInput(): string | null {
    const normalizedName = fullName.trim();
    if (normalizedName.length < 2) {
      return "Please enter your full name.";
    }

    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      return "Please enter your email address.";
    }

    const passwordHasMinLength = password.length >= 8;
    const passwordHasLower = /[a-z]/.test(password);
    const passwordHasUpper = /[A-Z]/.test(password);
    const passwordHasNumber = /\d/.test(password);
    if (!(passwordHasMinLength && passwordHasLower && passwordHasUpper && passwordHasNumber)) {
      return "Password must be at least 8 characters and include uppercase, lowercase, and a number.";
    }

    if (!acceptTerms) {
      return "You must accept the Terms and Conditions to continue.";
    }

    return null;
  }

  useEffect(() => {
    if (hasSession()) {
      router.replace("/dashboard");
    }
  }, [router]);

  async function signup(event: FormEvent) {
    event.preventDefault();

    const validationError = validateSignupInput();
    if (validationError) {
      setStatus(validationError);
      return;
    }

    setStatus("Creating account...");
    try {
      const normalizedName = fullName.trim();
      const normalizedEmail = email.trim();
      const registerResponse = await api.register(normalizedName, normalizedEmail, password, acceptTerms);
      const response = await api.login(normalizedEmail, password);
      setSession(response.access_token, normalizedEmail, registerResponse.full_name);
      setStatus("Account created. Redirecting...");
      router.replace("/dashboard");
    } catch (err) {
      setStatus(getSafeErrorMessage(err, "Account creation failed. Please review your details and try again."));
    }
  }

  return (
    <section className="mx-auto flex min-h-screen w-[min(1100px,92vw)] items-center justify-center">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-white/50 bg-white/80 shadow-soft backdrop-blur md:grid-cols-2">
        <div className="hidden bg-brand-700 p-8 text-white md:block">
          <img src="/logo.svg" alt="Document Forge Cloud" className="h-10 w-auto" />
          <h2 className="mt-3 font-display text-3xl">Create Your Workspace</h2>
          <p className="mt-3 text-sm text-brand-100">Sign up once and manage document operations from a single dashboard.</p>
        </div>

        <div className="p-7">
          <p className="text-sm uppercase tracking-[0.15em] text-brand-700">Get Started</p>
          <h1 className="font-display text-3xl text-brand-900">Create account</h1>
          <p className="mt-1 text-sm text-brand-700">Sign up to access your dashboard workspace.</p>

          <form className="mt-5 space-y-3" onSubmit={signup}>
            <label htmlFor="signup-full-name" className="sr-only">
              Full Name
            </label>
            <input
              id="signup-full-name"
              type="text"
              className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
              placeholder="Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              minLength={2}
              maxLength={120}
              autoComplete="name"
            />
            <label htmlFor="signup-email" className="sr-only">
              Email
            </label>
            <input
              id="signup-email"
              type="email"
              className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
            <label htmlFor="signup-password" className="sr-only">
              Password
            </label>
            <input
              id="signup-password"
              type="password"
              className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
              placeholder="Password (min 8 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
            <label className="flex items-start gap-2 rounded-xl border border-brand-200 px-3 py-2 text-sm text-brand-800">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                required
              />
              <span>I accept the Terms and Conditions.</span>
            </label>
            <button type="submit" className="w-full rounded-xl bg-brand-700 px-4 py-2 text-sm text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300">
              Create account
            </button>
          </form>

          <p aria-live="polite" className="mt-3 min-h-5 text-sm text-brand-700">{status}</p>
          <p className="mt-4 text-sm text-brand-700">
            Already have an account? <Link href="/login" className="font-medium text-brand-900 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300">Sign in</Link>
          </p>
        </div>
      </div>
    </section>
  );
}
