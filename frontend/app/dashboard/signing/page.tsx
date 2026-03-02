import { SigningStudio } from "@/components/signing-studio";

export default function DashboardSigningPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">Signing</p>
        <h1 className="font-display text-3xl text-brand-900">PDF Signing</h1>
        <p className="mt-2 text-brand-800">Apply visual and certificate-based digital signatures.</p>
      </section>
      <SigningStudio />
    </div>
  );
}
