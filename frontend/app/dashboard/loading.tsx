export default function DashboardLoading() {
  return (
    <div className="mx-auto flex min-h-screen w-[min(1220px,95vw)] items-center justify-center py-4">
      <div className="w-full max-w-lg rounded-3xl border border-white/50 bg-white/80 p-6 text-center shadow-soft backdrop-blur">
        <p className="text-xs uppercase tracking-[0.16em] text-brand-700">Loading</p>
        <h2 className="mt-1 font-display text-2xl text-brand-900">Preparing your dashboard...</h2>
        <p className="mt-2 text-sm text-brand-700">Please wait while we initialize your workspace.</p>
      </div>
    </div>
  );
}
