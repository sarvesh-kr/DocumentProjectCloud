"use client";

import { FormEvent, PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";

import { API_BASE_URL, getSafeErrorMessage, parseApiError } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";
import type { ExtractionRegion } from "@/lib/types";

pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

type DrawState = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type PageMetrics = {
  pdfWidth: number;
  pdfHeight: number;
  renderWidth: number;
  renderHeight: number;
};

function normalizeRect(rect: DrawState): DrawState {
  const x = rect.width < 0 ? rect.x + rect.width : rect.x;
  const y = rect.height < 0 ? rect.y + rect.height : rect.y;
  return {
    x,
    y,
    width: Math.abs(rect.width),
    height: Math.abs(rect.height)
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function ExtractionStudio() {
  const [file, setFile] = useState<File | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [regions, setRegions] = useState<ExtractionRegion[]>([]);
  const [selection, setSelection] = useState<DrawState | null>(null);
  const [label, setLabel] = useState("");
  const [templateName, setTemplateName] = useState("Invoice Core Template");
  const [status, setStatus] = useState("");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageLayerRef = useRef<HTMLDivElement | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [pageRenderWidth, setPageRenderWidth] = useState(760);
  const [pageMetrics, setPageMetrics] = useState<PageMetrics>({
    pdfWidth: 0,
    pdfHeight: 0,
    renderWidth: 0,
    renderHeight: 0
  });

  const objectUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => {
    return () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [objectUrl]);

  useEffect(() => {
    setSelection(null);
  }, [pageNumber, objectUrl]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }

    const updateWidth = () => {
      const available = Math.max(260, Math.floor(container.clientWidth - 24));
      const nextWidth = Math.min(760, available);
      setPageRenderWidth((current) => (current !== nextWidth ? nextWidth : current));
    };

    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  function syncRenderedMetrics() {
    const canvas = pageLayerRef.current?.querySelector("canvas");
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    setPageMetrics((prev) => ({
      ...prev,
      renderWidth: rect.width,
      renderHeight: rect.height
    }));
  }

  function onPageLoadSuccess(page: { view: number[] }) {
    if (page.view.length < 4) {
      return;
    }
    const [x1, y1, x2, y2] = page.view;
    const pdfWidth = Math.abs(x2 - x1);
    const pdfHeight = Math.abs(y2 - y1);
    setPageMetrics((prev) => ({ ...prev, pdfWidth, pdfHeight }));
  }

  function onPageRenderSuccess() {
    requestAnimationFrame(syncRenderedMetrics);
  }

  function toPdfCoords(r: DrawState): ExtractionRegion {
    const normalized = normalizeRect(r);
    const scaleX =
      pageMetrics.renderWidth > 0 && pageMetrics.pdfWidth > 0
        ? pageMetrics.pdfWidth / pageMetrics.renderWidth
        : 1;
    const scaleY =
      pageMetrics.renderHeight > 0 && pageMetrics.pdfHeight > 0
        ? pageMetrics.pdfHeight / pageMetrics.renderHeight
        : 1;
    return {
      label: label || `field_${regions.length + 1}`,
      page_number: pageNumber,
      x: Math.round(normalized.x * scaleX),
      y: Math.round(normalized.y * scaleY),
      width: Math.round(normalized.width * scaleX),
      height: Math.round(normalized.height * scaleY),
      kind: "text",
      render_width: Math.round(pageMetrics.renderWidth),
      render_height: Math.round(pageMetrics.renderHeight),
      pdf_width: Math.round(pageMetrics.pdfWidth),
      pdf_height: Math.round(pageMetrics.pdfHeight)
    };
  }

  function getLocalPoint(event: PointerEvent<HTMLDivElement>) {
    const rect = pageLayerRef.current?.getBoundingClientRect();
    if (!rect) return;
    return {
      x: clamp(event.clientX - rect.left, 0, rect.width),
      y: clamp(event.clientY - rect.top, 0, rect.height)
    };
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const point = getLocalPoint(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = point;
    setSelection({ x: point.x, y: point.y, width: 0, height: 0 });
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragStart.current) return;
    const point = getLocalPoint(event);
    if (!point) return;
    setSelection({
      x: dragStart.current.x,
      y: dragStart.current.y,
      width: point.x - dragStart.current.x,
      height: point.y - dragStart.current.y
    });
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragStart.current = null;
  }

  function saveRegion() {
    if (!selection) return;
    const region = toPdfCoords(selection);
    setRegions((prev) => [...prev, region]);
    setSelection(null);
    setLabel("");
  }

  async function saveTemplate(event: FormEvent) {
    event.preventDefault();
    setStatus("Saving template...");
    const sessionToken = getAccessToken();
    if (!sessionToken) {
      setStatus("Session is unavailable. Please sign in again.");
      return;
    }
    try {
      const response = await fetch(
        `${API_BASE_URL}/templates`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${sessionToken}`
          },
          body: JSON.stringify({
            name: templateName,
            regions
          })
        }
      );
      if (!response.ok) {
        throw new Error(await parseApiError(response));
      }
      setStatus("Template saved successfully.");
    } catch (err) {
      setStatus(getSafeErrorMessage(err, "Unable to save template. Please try again."));
    }
  }

  return (
    <section className="grid gap-6 lg:grid-cols-[1.8fr_1fr]">
      <div className="rounded-3xl border border-white/40 bg-white/75 p-5 shadow-soft backdrop-blur">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept="application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="rounded-xl border border-brand-200 bg-white p-2 text-sm"
          />
          <button
            className="rounded-xl bg-brand-700 px-3 py-2 text-sm text-white hover:bg-brand-800"
            onClick={saveRegion}
            type="button"
          >
            Save Region
          </button>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
            placeholder="Region label"
          />
        </div>
        <div
          className="relative max-h-[70vh] overflow-auto rounded-2xl border border-brand-100 bg-brand-50 p-3"
          ref={scrollContainerRef}
        >
          {objectUrl ? (
            <Document file={objectUrl} onLoadSuccess={(doc) => setNumPages(doc.numPages)}>
              <div className="relative inline-block" ref={pageLayerRef}>
                <Page
                  pageNumber={pageNumber}
                  width={pageRenderWidth}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                  onLoadSuccess={onPageLoadSuccess}
                  onRenderSuccess={onPageRenderSuccess}
                />
                <div
                  className="absolute inset-0 cursor-crosshair"
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                />
                {selection ? (
                  <div
                    className="pointer-events-none absolute border-2 border-dashed border-accent-500 bg-accent-200/30"
                    style={{
                      left: normalizeRect(selection).x,
                      top: normalizeRect(selection).y,
                      width: normalizeRect(selection).width,
                      height: normalizeRect(selection).height
                    }}
                  />
                ) : null}
              </div>
            </Document>
          ) : (
            <p className="p-8 text-sm text-brand-700">Upload a PDF to start selecting regions.</p>
          )}
        </div>
        {numPages > 1 ? (
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="rounded-lg border border-brand-200 px-3 py-1 text-sm"
              disabled={pageNumber <= 1}
              onClick={() => setPageNumber((prev) => Math.max(1, prev - 1))}
            >
              Prev
            </button>
            <button
              type="button"
              className="rounded-lg border border-brand-200 px-3 py-1 text-sm"
              disabled={pageNumber >= numPages}
              onClick={() => setPageNumber((prev) => Math.min(numPages, prev + 1))}
            >
              Next
            </button>
            <span className="self-center text-sm text-brand-700">
              Page {pageNumber} / {numPages}
            </span>
          </div>
        ) : null}
      </div>

      <aside className="rounded-3xl border border-white/40 bg-white/75 p-5 shadow-soft backdrop-blur">
        <h3 className="font-display text-xl text-brand-900">Template Builder</h3>
        <form onSubmit={saveTemplate} className="mt-4 space-y-3">
          <input
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
            className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
            placeholder="Template name"
          />
          <button className="rounded-xl bg-accent-500 px-3 py-2 text-sm text-white hover:bg-accent-600">
            Save Template
          </button>
        </form>
        <p className="mt-2 text-xs text-brand-700">{status}</p>
        <div className="mt-4 max-h-72 overflow-auto rounded-xl border border-brand-100 bg-brand-50 p-3">
          <p className="mb-2 text-sm font-medium text-brand-900">Regions ({regions.length})</p>
          <pre className="text-xs text-brand-800">{JSON.stringify(regions, null, 2)}</pre>
        </div>
      </aside>
    </section>
  );
}
