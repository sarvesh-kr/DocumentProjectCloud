import { FormBuilder } from "@/components/form-builder";

export default function DashboardFormsPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">Forms</p>
        <h1 className="font-display text-3xl text-brand-900">PDF Form Builder</h1>
        <p className="mt-2 text-brand-800">Build and export production-grade fillable forms.</p>
      </section>
      <FormBuilder />
    </div>
  );
}
