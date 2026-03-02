import { WebpageMediaExtractor } from "@/components/webpage-media-extractor";

export default function DashboardWebpageMediaPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">Web Media</p>
        <h1 className="font-display text-3xl text-brand-900">Webpage Media Extraction</h1>
        <p className="mt-2 text-brand-800">
          Extract publicly accessible image, audio, and video references from webpage DOM and network activity in a forensic-friendly report.
        </p>
      </section>
      <WebpageMediaExtractor />
    </div>
  );
}
