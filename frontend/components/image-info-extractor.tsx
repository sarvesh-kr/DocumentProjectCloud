"use client";

import { ChangeEvent, useMemo, useState } from "react";

import { api, type ImageMetadataResponse } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";

const ACCEPTED_IMAGE_TYPES = [
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".bmp",
  ".tif",
  ".tiff",
  ".ico",
  ".heic",
  ".heif",
  ".avif",
  ".svg",
  ".jfif",
  ".jp2",
  ".j2k",
  ".jpf",
  ".jpx",
  ".jpm",
  ".mj2",
  "image/*"
].join(",");

export function ImageInfoExtractor() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImageMetadataResponse | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const sortedEntries = useMemo(() => {
    if (!result) return [];
    return [...result.entries].sort((left, right) => {
      const sectionCompare = left.section.localeCompare(right.section);
      if (sectionCompare !== 0) return sectionCompare;
      return left.key.localeCompare(right.key);
    });
  }, [result]);

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const nextFile = event.target.files?.[0] || null;
    setFile(nextFile);
    setResult(null);
    setStatus(nextFile ? "Image selected. Click extract to analyze metadata." : "");
  }

  async function extractMetadata() {
    if (!file) {
      setStatus("Select an image file first.");
      return;
    }

    const token = getAccessToken();
    if (!token) {
      setStatus("Session expired. Please sign in again.");
      return;
    }

    setBusy(true);
    setStatus("Extracting metadata using multi-parser forensic pipeline...");
    setResult(null);

    try {
      const response = await api.extractImageMetadata(token, file);
      setResult(response);
      setStatus(`Extraction complete. ${response.entries.length} metadata entries found.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Image metadata extraction failed.";
      setStatus(message);
    } finally {
      setBusy(false);
    }
  }

  function downloadJsonReport() {
    if (!result) return;

    const report = {
      extracted_at: new Date().toISOString(),
      file_name: result.filename || file?.name || null,
      result,
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const baseName = (result.filename || file?.name || "image_metadata").replace(/\.[^.]+$/, "");
    anchor.href = url;
    anchor.download = `${baseName}_metadata.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function copyJsonReport() {
    if (!result) return;

    const report = {
      extracted_at: new Date().toISOString(),
      file_name: result.filename || file?.name || null,
      result,
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setStatus("JSON report copied to clipboard.");
    } catch {
      setStatus("Unable to copy JSON report. Please use Download JSON Report.");
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-4">
        <p className="text-sm text-brand-800">
          Upload an image to extract deep technical metadata including EXIF/XMP tags, structural markers,
          cryptographic hashes, and parser-level details.
        </p>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="file"
            accept={ACCEPTED_IMAGE_TYPES}
            onChange={onFileChange}
            className="block w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-700 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white"
          />
          <button
            type="button"
            onClick={extractMetadata}
            disabled={busy || !file}
            className="rounded-xl bg-brand-700 px-4 py-2 text-sm text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Extracting..." : "Extract Metadata"}
          </button>
        </div>
      </section>

      <p aria-live="polite" className="min-h-5 text-sm text-brand-700">
        {status}
      </p>

      {result ? (
        <section className="space-y-4">
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={copyJsonReport}
              className="rounded-xl border border-brand-300 bg-white px-3 py-2 text-sm text-brand-800 hover:bg-brand-50"
            >
              Copy JSON
            </button>
            <button
              type="button"
              onClick={downloadJsonReport}
              className="rounded-xl border border-brand-300 bg-white px-3 py-2 text-sm text-brand-800 hover:bg-brand-50"
            >
              Download JSON Report
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0 rounded-xl border border-brand-200 bg-white p-3">
              <p className="text-xs uppercase tracking-[0.12em] text-brand-600">File</p>
              <p className="mt-1 break-words text-sm text-brand-900">{result.filename || file?.name || "Unknown"}</p>
            </div>
            <div className="min-w-0 rounded-xl border border-brand-200 bg-white p-3">
              <p className="text-xs uppercase tracking-[0.12em] text-brand-600">Format</p>
              <p className="mt-1 break-words text-sm text-brand-900">{result.detected_format || "Unknown"}</p>
            </div>
            <div className="min-w-0 rounded-xl border border-brand-200 bg-white p-3">
              <p className="text-xs uppercase tracking-[0.12em] text-brand-600">MIME</p>
              <p className="mt-1 break-words text-sm text-brand-900">{result.detected_mime || "Unknown"}</p>
            </div>
            <div className="min-w-0 rounded-xl border border-brand-200 bg-white p-3">
              <p className="text-xs uppercase tracking-[0.12em] text-brand-600">Size</p>
              <p className="mt-1 break-words text-sm text-brand-900">{result.size_bytes.toLocaleString()} bytes</p>
            </div>
          </div>

          <div className="image-metadata-table overflow-x-auto rounded-2xl border border-brand-200 bg-white">
            <table className="min-w-full border-collapse text-left text-sm">
              <thead>
                <tr>
                  <th className="border-b border-brand-200 px-3 py-2 font-medium">Section</th>
                  <th className="border-b border-brand-200 px-3 py-2 font-medium">Key</th>
                  <th className="border-b border-brand-200 px-3 py-2 font-medium">Value</th>
                </tr>
              </thead>
              <tbody>
                {sortedEntries.map((entry, index) => (
                  <tr key={`${entry.section}:${entry.key}:${index}`} className="align-top">
                    <td className="border-b border-brand-100 px-3 py-2 break-all">{entry.section}</td>
                    <td className="border-b border-brand-100 px-3 py-2 break-all">{entry.key}</td>
                    <td className="border-b border-brand-100 px-3 py-2 break-all">{entry.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {result.warnings.length ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              <p className="font-medium">Parser warnings</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {result.warnings.map((warning, index) => (
                  <li key={`${warning}-${index}`}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
