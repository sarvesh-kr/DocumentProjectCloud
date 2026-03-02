import { ImageInfoExtractor } from "@/components/image-info-extractor";

export default function DashboardImageInfoPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-5">
        <p className="text-sm uppercase tracking-[0.16em] text-brand-700">Image Intelligence</p>
        <h1 className="font-display text-3xl text-brand-900">Image Information Extraction</h1>
        <p className="mt-2 text-brand-800">
          Analyze image files with a deep metadata pipeline across EXIF/XMP, structural markers, and cryptographic fingerprints.
        </p>
      </section>
      <ImageInfoExtractor />
    </div>
  );
}
