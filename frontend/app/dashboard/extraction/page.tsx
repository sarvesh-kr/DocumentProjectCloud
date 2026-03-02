import { ExtractionStudio } from "@/components/extraction-studio";

export default function DashboardExtractionPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">Extraction</p>
        <h1 className="font-display text-3xl text-brand-900">PDF Extraction Studio</h1>
        <p className="mt-2 text-brand-800">Upload PDF documents, define extraction regions, and manage templates.</p>
      </section>
      <ExtractionStudio />
    </div>
  );
}
