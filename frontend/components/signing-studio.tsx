"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import SignatureCanvas from "react-signature-canvas";

import { API_BASE_URL, getSafeErrorMessage, parseApiError } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";
import type { SignPayload } from "@/lib/types";

const SIGNATURE_PAD_HEIGHT = 180;

function extractBase64(dataUrl: string): string {
  return dataUrl.split(",")[1] ?? dataUrl;
}

export function SigningStudio() {
  const signatureRef = useRef<SignatureCanvas | null>(null);
  const signaturePadSurfaceRef = useRef<HTMLDivElement | null>(null);

  const [settingsMode, setSettingsMode] = useState<"visual" | "digital">("visual");

  const [pdfFile, setPdfFile] = useState<File | null>(null);

  const [signerName, setSignerName] = useState("");
  const [pdfPassword, setPdfPassword] = useState("");
  const [typedSignature, setTypedSignature] = useState("");
  const [reason, setReason] = useState("");
  const [location, setLocation] = useState("");

  const [pageInput, setPageInput] = useState("1");
  const [posXInput, setPosXInput] = useState("70");
  const [posYInput, setPosYInput] = useState("120");
  const [posWidthInput, setPosWidthInput] = useState("240");
  const [posHeightInput, setPosHeightInput] = useState("80");

  const [showSignatureMessage, setShowSignatureMessage] = useState(true);
  const [certificateMode, setCertificateMode] = useState<"platform" | "upload" | "id">("platform");
  const [certificateId, setCertificateId] = useState("");
  const [pfxFile, setPfxFile] = useState<File | null>(null);
  const [pfxPass, setPfxPass] = useState("");

  const [status, setStatus] = useState("");
  const [payloadPreview, setPayloadPreview] = useState("");

  function onTypedSignatureChange(nextValue: string) {
    setTypedSignature(nextValue);
    if (nextValue.trim()) {
      signatureRef.current?.clear();
    }
  }

  function onDrawSignatureStart() {
    if (typedSignature.trim()) {
      setTypedSignature("");
    }
  }

  useEffect(() => {
    if (settingsMode !== "visual") {
      return;
    }

    const surface = signaturePadSurfaceRef.current;
    if (!surface) {
      return;
    }

    let frame = 0;

    const resizePad = () => {
      const signaturePad = signatureRef.current;
      if (!signaturePad) {
        return;
      }

      const canvas = signaturePad.getCanvas();
      const nextWidth = Math.max(280, Math.floor(surface.getBoundingClientRect().width));
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      const previousData = signaturePad.toData();

      canvas.width = Math.floor(nextWidth * ratio);
      canvas.height = Math.floor(SIGNATURE_PAD_HEIGHT * ratio);
      canvas.style.width = `${nextWidth}px`;
      canvas.style.height = `${SIGNATURE_PAD_HEIGHT}px`;

      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      }

      signaturePad.clear();
      if (previousData.length) {
        signaturePad.fromData(previousData);
      }
    };

    const scheduleResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resizePad);
    };

    scheduleResize();

    const observer = new ResizeObserver(scheduleResize);
    observer.observe(surface);
    window.addEventListener("orientationchange", scheduleResize);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("orientationchange", scheduleResize);
    };
  }, [settingsMode]);

  function parseIntOrFallback(raw: string, fallback: number): number {
    const parsed = Number.parseInt(raw, 10);
    return Number.isNaN(parsed) ? fallback : parsed;
  }

  function onIntInput(
    value: string,
    setValue: (next: string) => void,
    allowNegative: boolean
  ) {
    const pattern = allowNegative ? /^-?\d*$/ : /^\d*$/;
    if (pattern.test(value)) {
      setValue(value);
    }
  }

  const payload = useMemo<SignPayload>(
    () => ({
      signer_name: signerName,
      typed_signature: typedSignature,
      reason,
      location,
      cert_pfx_password: pfxPass || undefined,
      show_signature_message: showSignatureMessage,
      position: {
        page_number: Math.max(1, parseIntOrFallback(pageInput, 1)),
        x: parseIntOrFallback(posXInput, 70),
        y: parseIntOrFallback(posYInput, 120),
        width: Math.max(20, parseIntOrFallback(posWidthInput, 240)),
        height: Math.max(20, parseIntOrFallback(posHeightInput, 80))
      }
    }),
    [
      location,
      pageInput,
      pfxPass,
      posHeightInput,
      posWidthInput,
      posXInput,
      posYInput,
      reason,
      showSignatureMessage,
      signerName,
      typedSignature
    ]
  );

  const positionFields = (
    <div>
      <p className="text-xs font-medium text-brand-700">Signature Position</p>
      <div className="mt-2 grid gap-2 md:grid-cols-5">
        <label className="block text-xs text-brand-700">
          Page No.
          <input
            type="text"
            inputMode="numeric"
            value={pageInput}
            onChange={(e) => onIntInput(e.target.value, setPageInput, false)}
            placeholder="1"
            className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-xs text-brand-700">
          X Coordinate
          <input
            type="text"
            inputMode="numeric"
            value={posXInput}
            onChange={(e) => onIntInput(e.target.value, setPosXInput, true)}
            placeholder="70"
            className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-xs text-brand-700">
          Y Coordinate
          <input
            type="text"
            inputMode="numeric"
            value={posYInput}
            onChange={(e) => onIntInput(e.target.value, setPosYInput, true)}
            placeholder="120"
            className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-xs text-brand-700">
          Width
          <input
            type="text"
            inputMode="numeric"
            value={posWidthInput}
            onChange={(e) => onIntInput(e.target.value, setPosWidthInput, false)}
            placeholder="240"
            className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-xs text-brand-700">
          Height
          <input
            type="text"
            inputMode="numeric"
            value={posHeightInput}
            onChange={(e) => onIntInput(e.target.value, setPosHeightInput, false)}
            placeholder="80"
            className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
          />
        </label>
      </div>
    </div>
  );

  async function signPdf() {
    const sessionToken = getAccessToken().trim();
    if (!sessionToken) {
      setStatus("Session is unavailable. Please sign in again.");
      return;
    }

    if (!pdfFile) {
      setStatus("Upload a PDF document to continue.");
      return;
    }
    if (!signerName.trim()) {
      setStatus("Enter the signer name to continue.");
      return;
    }

    const hasDrawnSignature = Boolean(signatureRef.current && !signatureRef.current.isEmpty());
    const hasTypedSignature = Boolean(typedSignature.trim());
    if (settingsMode === "visual" && hasDrawnSignature && hasTypedSignature) {
      setStatus("Use only one signature input: typed or drawn.");
      return;
    }
    if (settingsMode === "visual" && !hasDrawnSignature && !hasTypedSignature) {
      setStatus("In Type/Draw mode, enter a typed signature or draw one.");
      return;
    }

    try {
      setStatus("Submitting signature request...");
      const formData = new FormData();
      formData.append("file", pdfFile);
      if (pdfPassword.trim()) {
        formData.append("password", pdfPassword);
      }
      if (settingsMode === "digital" && certificateMode === "upload" && pfxFile) {
        formData.append("cert_file", pfxFile);
      }

      const signatureDataUrl =
        signatureRef.current && !signatureRef.current.isEmpty()
          ? signatureRef.current.toDataURL("image/png")
          : undefined;
      const signatureImage =
        settingsMode === "visual" && signatureDataUrl ? extractBase64(signatureDataUrl) : undefined;

      const apiPayload: SignPayload = {
        ...payload,
        signer_name: signerName.trim(),
        use_digital_signature: settingsMode === "digital",
        typed_signature: settingsMode === "visual" ? typedSignature.trim() || undefined : undefined,
        reason: reason.trim() || undefined,
        location: location.trim() || undefined,
        cert_pfx_password:
          settingsMode === "digital" && certificateMode === "upload" ? pfxPass.trim() || undefined : undefined,
        certificate_id:
          settingsMode === "digital" && certificateMode === "id" ? certificateId.trim() || undefined : undefined,
        signature_image_base64: signatureImage,
        show_signature_message: settingsMode === "digital" ? showSignatureMessage : false
      };

      formData.append("payload_json", JSON.stringify(apiPayload));
      formData.append("async", "false");
      setPayloadPreview(
        JSON.stringify(
          {
            ...apiPayload,
            pdf_password: pdfPassword.trim() ? "[provided]" : undefined,
            cert_pfx_password: certificateMode === "upload" ? "[provided]" : undefined,
            signature_image_base64: signatureImage ? "[base64-image]" : undefined
          },
          null,
          2
        )
      );

      const response = await fetch(
        `${API_BASE_URL}/pdf/sign`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${sessionToken}`
          },
          body: formData
        }
      );

      if (!response.ok) {
        throw new Error(await parseApiError(response));
      }

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("application/pdf")) {
        if (contentType.includes("application/json")) {
          const payload = await response.json();
          if (response.status === 202 && payload?.task_id) {
            throw new Error(
              `Signing was queued as an async job (${payload.task_id}). Use the jobs endpoint result URL to download when complete.`
            );
          }
          throw new Error(payload?.detail || payload?.message || "Signing did not return a PDF file.");
        }

        const bodyText = await response.text();
        throw new Error(bodyText || "Signing did not return a PDF file.");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "signed.pdf";
      link.click();
      URL.revokeObjectURL(url);
      setStatus("Signed PDF downloaded successfully.");
    } catch (err) {
      setStatus(getSafeErrorMessage(err, "Unable to sign the PDF. Please try again."));
    }
  }

  return (
    <section className="space-y-6">
      <div className="rounded-3xl border border-white/40 bg-white/75 p-5 shadow-soft backdrop-blur">
        <h3 className="font-display text-xl text-brand-900">Signing Mode</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setSettingsMode("visual")}
            className={`rounded-xl border px-3 py-2 text-sm ${
              settingsMode === "visual"
                ? "border-accent-500 bg-accent-50 text-accent-700"
                : "border-brand-200 bg-white text-brand-700"
            }`}
          >
            Type/Draw Signature
          </button>
          <button
            type="button"
            onClick={() => setSettingsMode("digital")}
            className={`rounded-xl border px-3 py-2 text-sm ${
              settingsMode === "digital"
                ? "border-accent-500 bg-accent-50 text-accent-700"
                : "border-brand-200 bg-white text-brand-700"
            }`}
          >
            Digital Signature
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div className="rounded-3xl border border-white/40 bg-white/75 p-5 shadow-soft backdrop-blur">
          <h3 className="font-display text-xl text-brand-900">Common</h3>
          <div className="mt-4 space-y-3">
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
            />
            <input
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              placeholder="Signer name"
              className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
            />
            <input
              value={pdfPassword}
              onChange={(e) => setPdfPassword(e.target.value)}
              type="password"
              placeholder="PDF password (optional, for protected input PDFs)"
              className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <aside className="rounded-3xl border border-white/40 bg-white/75 p-5 shadow-soft backdrop-blur">
          {settingsMode === "visual" ? (
            <>
              <h3 className="font-display text-xl text-brand-900">Type/Draw Signature</h3>
              <div className="mt-4 space-y-3">
                <input
                  value={typedSignature}
                  onChange={(e) => onTypedSignatureChange(e.target.value)}
                  placeholder="Typed signature"
                  className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm font-serif text-xl"
                />

                <div className="rounded-xl border border-brand-200 bg-white p-2">
                  <div ref={signaturePadSurfaceRef} className="w-full">
                    <SignatureCanvas
                      ref={(instance) => {
                        signatureRef.current = instance;
                      }}
                      onBegin={onDrawSignatureStart}
                      minWidth={0.8}
                      maxWidth={2.2}
                      throttle={8}
                      velocityFilterWeight={0.7}
                      canvasProps={{
                        height: SIGNATURE_PAD_HEIGHT,
                        className: "block h-[180px] rounded-lg border bg-white touch-none select-none",
                        style: { touchAction: "none" }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="mt-2 rounded-lg border border-brand-300 px-3 py-1 text-xs"
                    onClick={() => signatureRef.current?.clear()}
                  >
                    Clear drawing
                  </button>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason"
                    className="rounded-xl border border-brand-200 px-3 py-2 text-sm"
                  />
                  <input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Location"
                    className="rounded-xl border border-brand-200 px-3 py-2 text-sm"
                  />
                </div>

                {positionFields}
              </div>
            </>
          ) : (
            <>
              <h3 className="font-display text-xl text-brand-900">Digital Signature</h3>
              <div className="mt-4 space-y-3">
                {positionFields}

                <div className="grid gap-2 md:grid-cols-3">
                  <button
                    type="button"
                    className={`rounded-lg border px-2 py-1 text-xs ${
                      certificateMode === "platform"
                        ? "border-accent-500 bg-accent-50 text-accent-700"
                        : "border-brand-200 text-brand-700"
                    }`}
                    onClick={() => setCertificateMode("platform")}
                  >
                    Platform
                  </button>
                  <button
                    type="button"
                    className={`rounded-lg border px-2 py-1 text-xs ${
                      certificateMode === "upload"
                        ? "border-accent-500 bg-accent-50 text-accent-700"
                        : "border-brand-200 text-brand-700"
                    }`}
                    onClick={() => setCertificateMode("upload")}
                  >
                    Upload
                  </button>
                  <button
                    type="button"
                    className={`rounded-lg border px-2 py-1 text-xs ${
                      certificateMode === "id"
                        ? "border-accent-500 bg-accent-50 text-accent-700"
                        : "border-brand-200 text-brand-700"
                    }`}
                    onClick={() => setCertificateMode("id")}
                  >
                    Certificate ID
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-brand-800">
                  <input
                    type="checkbox"
                    checked={showSignatureMessage}
                    onChange={(event) => setShowSignatureMessage(event.target.checked)}
                    className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
                  />
                  Show default cryptographic signature message in PDF
                </label>

                {certificateMode === "upload" ? (
                  <>
                    <input
                      type="file"
                      accept=".pfx,.p12,application/x-pkcs12"
                      onChange={(e) => setPfxFile(e.target.files?.[0] ?? null)}
                      className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      value={pfxPass}
                      onChange={(e) => setPfxPass(e.target.value)}
                      type="password"
                      placeholder="PFX password"
                      className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
                    />
                    <p className="text-[11px] text-brand-700">Upload a .pfx/.p12 file and provide its password.</p>
                  </>
                ) : null}

                {certificateMode === "id" ? (
                  <input
                    value={certificateId}
                    onChange={(e) => setCertificateId(e.target.value)}
                    placeholder="Stored certificate ID"
                    className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm"
                  />
                ) : null}

                {certificateMode === "platform" ? (
                  <p className="text-[11px] text-brand-700">
                    No certificate input required. Platform certificate for this user is used automatically.
                  </p>
                ) : null}
              </div>
            </>
          )}

          <button
            type="button"
            onClick={signPdf}
            className="mt-4 w-full rounded-xl bg-accent-500 px-4 py-2 text-sm text-white hover:bg-accent-600"
          >
            Preview & Sign
          </button>
          <p className="mt-2 text-xs text-brand-700">{status}</p>
          <pre className="mt-2 max-h-72 overflow-auto rounded-xl border border-brand-100 bg-brand-50 p-3 text-xs">
            {payloadPreview || "Payload preview appears after signing request."}
          </pre>
        </aside>
      </div>
    </section>
  );
}
