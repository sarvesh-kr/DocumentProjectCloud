"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";

import type { APIKeyDetails, AuthTokenResponse, ExpiryOption } from "@/lib/api";
import { api, getSafeErrorMessage } from "@/lib/api";
import { clearSession, getAccessToken, getSessionEmail } from "@/lib/auth";

const EXPIRY_OPTIONS: Array<{ value: ExpiryOption; label: string }> = [
  { value: "1h", label: "1 Hour" },
  { value: "3h", label: "3 Hours" },
  { value: "12h", label: "12 Hours" },
  { value: "1d", label: "1 Day" },
  { value: "1mo", label: "1 Month" },
  { value: "6mo", label: "6 Months" },
  { value: "1y", label: "1 Year" }
];

export default function TokensSettingsPage() {
  const router = useRouter();
  const [tokenValue, setTokenValue] = useState("");
  const [status, setStatus] = useState("");
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [isGeneratingToken, setIsGeneratingToken] = useState(false);
  const [isGeneratingApiKey, setIsGeneratingApiKey] = useState(false);
  const [isRevokingKeyId, setIsRevokingKeyId] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<ExpiryOption>("1h");
  const [generatedToken, setGeneratedToken] = useState<AuthTokenResponse | null>(null);

  const [apiKeyName, setApiKeyName] = useState("Primary API Key");
  const [newApiKey, setNewApiKey] = useState("");
  const [keys, setKeys] = useState<APIKeyDetails[]>([]);

  const userEmail = useMemo(() => getSessionEmail(), []);

  useEffect(() => {
    const accessToken = getAccessToken();
    if (!accessToken) {
      setStatus("Session is unavailable. Please sign in again.");
      setIsBootstrapping(false);
      return;
    }
    setTokenValue(accessToken);

    api.listApiKeys(accessToken)
      .then((rows) => setKeys(rows))
      .catch((err) => {
        setStatus(getSafeErrorMessage(err, "Unable to load API keys. Please refresh and try again."));
      })
      .finally(() => setIsBootstrapping(false));
  }, []);

  async function generateToken(event: FormEvent) {
    event.preventDefault();
    if (!tokenValue) {
      setStatus("Session is unavailable. Please sign in again.");
      return;
    }

    setStatus("Generating access token...");
    setIsGeneratingToken(true);
    try {
      const response = await api.createAccessToken(tokenValue, expiry);
      setGeneratedToken(response);
      setStatus("Access token generated successfully.");
    } catch (err) {
      setStatus(getSafeErrorMessage(err, "Unable to generate access token. Please try again."));
    } finally {
      setIsGeneratingToken(false);
    }
  }

  async function generateApiKey(event: FormEvent) {
    event.preventDefault();
    if (!tokenValue) {
      setStatus("Session is unavailable. Please sign in again.");
      return;
    }

    setStatus("Generating API key...");
    setIsGeneratingApiKey(true);
    try {
      const response = await api.createApiKey(apiKeyName, tokenValue);
      setNewApiKey(response.key);
      const list = await api.listApiKeys(tokenValue);
      setKeys(list);
      setStatus("API key generated. Copy it now because it is shown only once.");
    } catch (err) {
      setStatus(getSafeErrorMessage(err, "Unable to generate API key. Please try again."));
    } finally {
      setIsGeneratingApiKey(false);
    }
  }

  async function revokeKey(keyId: string) {
    if (!tokenValue) {
      setStatus("Session is unavailable. Please sign in again.");
      return;
    }

    setStatus("Revoking API key...");
    setIsRevokingKeyId(keyId);
    try {
      await api.revokeApiKey(tokenValue, keyId);
      const list = await api.listApiKeys(tokenValue);
      setKeys(list);
      setStatus("API key revoked successfully.");
    } catch (err) {
      setStatus(getSafeErrorMessage(err, "Unable to revoke API key. Please try again."));
    } finally {
      setIsRevokingKeyId(null);
    }
  }

  function logout() {
    clearSession();
    setStatus("Logged out. Redirecting to login...");
    setTokenValue("");
    setKeys([]);
    router.replace("/login");
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">Settings</p>
        <h1 className="font-display text-3xl text-brand-900">Token Settings</h1>
        <p className="mt-2 text-brand-800">Generate access tokens with configurable expiry and manage API keys.</p>
      </section>

      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-brand-700">
            Signed in as: <span className="font-semibold text-brand-900">{userEmail || "Unknown"}</span>
          </p>
          <button
            type="button"
            onClick={logout}
            className="rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs text-brand-800 hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
          >
            Logout session
          </button>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-2xl border border-brand-100 bg-brand-50 p-4" aria-busy={isGeneratingToken}>
          <h2 className="font-display text-xl text-brand-900">Access Tokens</h2>
          <p className="mt-1 text-sm text-brand-700">Each generated token can have its own expiry duration.</p>

          <form className="mt-3 space-y-3" onSubmit={generateToken}>
            <label className="block text-xs font-medium text-brand-700">
              Expiry
              <select
                value={expiry}
                onChange={(event) => setExpiry(event.target.value as ExpiryOption)}
                className="mt-1 w-full rounded-lg border border-brand-200 bg-white px-2 py-2 text-sm text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
              >
                {EXPIRY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={isGeneratingToken}
              className="w-full rounded-lg bg-brand-700 px-3 py-2 text-sm text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
            >
              {isGeneratingToken ? "Generating..." : "Generate Access Token"}
            </button>
          </form>

          <div className="mt-3">
            <p className="text-xs text-brand-700">Generated token (copy now):</p>
            <textarea
              readOnly
              value={generatedToken?.access_token || ""}
              className="mt-1 h-28 w-full break-all rounded-xl border border-brand-200 bg-white p-2 font-mono text-xs"
              placeholder="No token generated yet."
            />
            <p className="mt-1 text-xs text-brand-700">
              Expires: {generatedToken?.expires_at || "-"} ({generatedToken?.expires_in || "-"})
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-brand-100 bg-brand-50 p-4" aria-busy={isGeneratingApiKey || isBootstrapping || Boolean(isRevokingKeyId)}>
          <h2 className="font-display text-xl text-brand-900">API Keys</h2>
          <p className="mt-1 text-sm text-brand-700">Generated API keys do not expire automatically.</p>

          <form className="mt-3 space-y-3" onSubmit={generateApiKey}>
            <label className="block text-xs font-medium text-brand-700">
              Key name
              <input
                value={apiKeyName}
                onChange={(event) => setApiKeyName(event.target.value)}
                className="mt-1 w-full rounded-lg border border-brand-200 bg-white px-2 py-2 text-sm text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
                required
              />
            </label>
            <button
              type="submit"
              disabled={isGeneratingApiKey}
              className="w-full rounded-lg bg-brand-700 px-3 py-2 text-sm text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
            >
              {isGeneratingApiKey ? "Generating..." : "Generate API Key"}
            </button>
          </form>

          <div className="mt-3">
            <p className="text-xs text-brand-700">New API key (copy now):</p>
            <textarea
              readOnly
              value={newApiKey}
              className="mt-1 h-20 w-full break-all rounded-xl border border-brand-200 bg-white p-2 font-mono text-xs"
              placeholder="No API key generated yet."
            />
          </div>

          <div className="mt-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Existing keys</p>
            {isBootstrapping ? (
              <p className="text-xs text-brand-700">Loading API keys...</p>
            ) : keys.length ? (
              keys.map((key) => (
                <div key={key.id} className="rounded-lg border border-brand-200 bg-white p-2">
                  <p className="text-sm font-medium text-brand-900">{key.name}</p>
                  <p className="text-xs text-brand-700">Created: {new Date(key.created_at).toLocaleString()}</p>
                  <p className="text-xs text-brand-700">Last used: {key.last_used_at ? new Date(key.last_used_at).toLocaleString() : "-"}</p>
                  <p className="text-xs text-brand-700">Status: {key.revoked_at ? "Revoked" : "Active"}</p>
                  {!key.revoked_at ? (
                    <button
                      type="button"
                      onClick={() => revokeKey(key.id)}
                      disabled={isRevokingKeyId === key.id}
                      className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-xs text-rose-700 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
                    >
                      {isRevokingKeyId === key.id ? "Revoking..." : "Revoke"}
                    </button>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="text-xs text-brand-700">No keys yet.</p>
            )}
          </div>
        </div>
      </section>

      <p aria-live="polite" className="rounded-xl border border-brand-100 bg-white/70 px-3 py-2 text-sm text-brand-700">{status}</p>
    </div>
  );
}
