import { ApiPlayground } from "@/components/api-playground";

export default function DashboardPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">API Testing</p>
        <h1 className="font-display text-3xl text-brand-900">Render API Console</h1>
      </section>
      <ApiPlayground />
    </div>
  );
}
