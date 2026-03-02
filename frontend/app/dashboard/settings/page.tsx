import Link from "next/link";

export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">Settings</p>
        <h1 className="font-display text-3xl text-brand-900">Workspace Settings</h1>
        <p className="mt-2 text-brand-800">Manage authentication tokens and API access keys.</p>
      </section>

      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <h2 className="font-display text-xl text-brand-900">Tokens</h2>
        <p className="mt-1 text-sm text-brand-700">Generate access tokens, manage API keys, and revoke keys.</p>
        <Link
          href="/dashboard/settings/tokens"
          className="mt-4 inline-flex rounded-xl bg-brand-700 px-4 py-2 text-sm text-white hover:bg-brand-800"
        >
          Open Token Settings
        </Link>
      </section>
    </div>
  );
}
