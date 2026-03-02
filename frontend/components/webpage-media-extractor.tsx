"use client";

import { useMemo, useState } from "react";

import { api, type AsyncJobResponse, type WebpageMediaExtractResponse } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";

export function WebpageMediaExtractor() {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WebpageMediaExtractResponse | null>(null);

  function isAsyncJobResponse(payload: unknown): payload is AsyncJobResponse {
    if (!payload || typeof payload !== "object") return false;
    const candidate = payload as Record<string, unknown>;
    return (
      typeof candidate.task_id === "string" &&
      typeof candidate.status_endpoint === "string" &&
      typeof candidate.result_endpoint === "string"
    );
  }

  const sortedItems = useMemo(() => {
    const items = Array.isArray(result?.items) ? result.items : [];
    return [...items].sort((left, right) => {
      const mediaTypeCompare = left.media_type.localeCompare(right.media_type);
      if (mediaTypeCompare !== 0) return mediaTypeCompare;
      const deliveryCompare = left.delivery_type.localeCompare(right.delivery_type);
      if (deliveryCompare !== 0) return deliveryCompare;
      return left.source.localeCompare(right.source);
    });
  }, [result]);

  async function runExtraction() {
    const normalized = url.trim();
    if (!normalized) {
      setStatus("Enter a webpage URL.");
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      setStatus("Provide a valid absolute URL (including http:// or https://).");
      return;
    }

    if (!(parsed.protocol === "http:" || parsed.protocol === "https:")) {
      setStatus("Only http:// and https:// URLs are supported.");
      return;
    }

    const token = getAccessToken();
    if (!token) {
      setStatus("Session expired. Please sign in again.");
      return;
    }

    setBusy(true);
    setResult(null);
    setStatus("Extracting media references from webpage...");

    try {
      const extracted = await api.extractWebpageMedia(token, {
        url: normalized,
        wait_for_network_idle: true,
        timeout_ms: 90000,
        additional_wait_ms: 1500,
      }, {
        async: false,
      });

      if (isAsyncJobResponse(extracted)) {
        setStatus("Request queued. Use the Render API Console to poll the provided job endpoints.");
        return;
      }

      setResult(extracted);
      setStatus(`Extraction complete. ${extracted.total_items} media items found.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Webpage media extraction failed.");
    } finally {
      setBusy(false);
    }
  }

  function downloadJson() {
    if (!result) return;
    const report = {
      extracted_at: new Date().toISOString(),
      query_url: url.trim(),
      result,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "webpage_media_extraction.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }

  async function copyJson() {
    if (!result) return;
    const report = {
      extracted_at: new Date().toISOString(),
      query_url: url.trim(),
      result,
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setStatus("JSON report copied to clipboard.");
    } catch {
      setStatus("Unable to copy JSON report. Please use download instead.");
    }
  }

  function previewText(value: string, maxLength = 88) {
    if (value.length <= maxLength) return value;
    return `${value.slice(0, maxLength)}…`;
  }

  function renderReferenceLink(value: string, truncated: boolean) {
    const isDataUri = value.startsWith("data:");
    const label = previewText(value);

    if (isDataUri && truncated) {
      return (
        <span className="block max-w-[18rem] truncate" title="Embedded data was truncated by backend and cannot be opened directly.">
          {label}
        </span>
      );
    }

    return (
      <a
        href={value}
        target="_blank"
        rel="noopener noreferrer"
        className="block max-w-[18rem] truncate text-brand-700 underline decoration-brand-400 underline-offset-2 hover:text-brand-800"
        title={value}
      >
        {label}
      </a>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-brand-100 bg-brand-50 p-4">
        <p className="text-sm text-brand-800">
          Extract publicly accessible image/audio/video references from webpage DOM and network activity without altering original discovered references.
        </p>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com"
            className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900"
          />
          <button
            type="button"
            onClick={runExtraction}
            disabled={busy}
            className="rounded-xl bg-brand-700 px-4 py-2 text-sm text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Extracting..." : "Extract Media"}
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
              onClick={copyJson}
              className="rounded-xl border border-brand-300 bg-white px-3 py-2 text-sm text-brand-800 hover:bg-brand-50"
            >
              Copy JSON
            </button>
            <button
              type="button"
              onClick={downloadJson}
              className="rounded-xl border border-brand-300 bg-white px-3 py-2 text-sm text-brand-800 hover:bg-brand-50"
            >
              Download JSON
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0 rounded-xl border border-brand-200 bg-white p-3">
              <p className="text-xs uppercase tracking-[0.12em] text-brand-600">Page URL</p>
              <p className="mt-1 break-all text-sm text-brand-900">{result.page_url}</p>
            </div>
            <div className="min-w-0 rounded-xl border border-brand-200 bg-white p-3">
              <p className="text-xs uppercase tracking-[0.12em] text-brand-600">Items</p>
              <p className="mt-1 break-words text-sm text-brand-900">{result.total_items}</p>
            </div>
            <div className="min-w-0 rounded-xl border border-brand-200 bg-white p-3">
              <p className="text-xs uppercase tracking-[0.12em] text-brand-600">Warnings</p>
              <p className="mt-1 break-words text-sm text-brand-900">{result.warnings.length}</p>
            </div>
          </div>

          <div className="image-metadata-table overflow-x-auto rounded-2xl border border-brand-200 bg-white">
            <table className="min-w-full table-fixed border-collapse text-left text-sm">
              <thead>
                <tr>
                  <th className="w-20 border-b border-brand-200 px-3 py-2 font-medium">Thumbnail</th>
                  <th className="w-20 border-b border-brand-200 px-3 py-2 font-medium">Media Type</th>
                  <th className="w-24 border-b border-brand-200 px-3 py-2 font-medium">Delivery</th>
                  <th className="w-32 border-b border-brand-200 px-3 py-2 font-medium">Source</th>
                  <th className="w-[18rem] border-b border-brand-200 px-3 py-2 font-medium">Reference</th>
                  <th className="w-[18rem] border-b border-brand-200 px-3 py-2 font-medium">Resolved URL</th>
                  <th className="w-40 border-b border-brand-200 px-3 py-2 font-medium">Content Type</th>
                  <th className="w-16 border-b border-brand-200 px-3 py-2 font-medium">Status</th>
                  <th className="w-20 border-b border-brand-200 px-3 py-2 font-medium">Bytes</th>
                  <th className="w-48 border-b border-brand-200 px-3 py-2 font-medium">SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {sortedItems.map((item, index) => (
                  <tr key={`${item.source}:${item.original_reference}:${index}`} className="align-top">
                    <td className="border-b border-brand-100 px-3 py-2">
                      {item.media_type === "image" ? (
                        item.delivery_type === "embedded_data" ? (
                          item.reference_truncated ? (
                            <span className="text-xs text-brand-600">Embedded (truncated)</span>
                          ) : (
                            <img
                              src={item.original_reference}
                              alt="Extracted media thumbnail"
                              className="h-14 w-14 rounded-md border border-brand-200 object-cover"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          )
                        ) : item.resolved_url ? (
                          <img
                            src={item.resolved_url}
                            alt="Extracted media thumbnail"
                            className="h-14 w-14 rounded-md border border-brand-200 object-cover"
                            loading="lazy"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="text-xs text-brand-600">No preview</span>
                        )
                      ) : (
                        <span className="text-xs text-brand-600">Not image</span>
                      )}
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      <span className="block truncate" title={item.media_type}>{item.media_type}</span>
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      <span className="block truncate" title={item.delivery_type}>{item.delivery_type}</span>
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      <span className="block truncate" title={item.source}>{item.source}</span>
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      {renderReferenceLink(item.original_reference, item.reference_truncated)}
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      {item.resolved_url
                        ? renderReferenceLink(
                            item.resolved_url,
                            item.reference_truncated && item.resolved_url === item.original_reference
                          )
                        : ""}
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      <span className="block truncate" title={item.content_type || ""}>{item.content_type || ""}</span>
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      <span className="block truncate">{item.status_code ?? ""}</span>
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      <span className="block truncate">{item.size_bytes ?? ""}</span>
                    </td>
                    <td className="border-b border-brand-100 px-3 py-2">
                      <span className="block truncate" title={item.sha256 || ""}>{item.sha256 || ""}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {result.warnings.length ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              <p className="font-medium">Warnings</p>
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
