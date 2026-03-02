"use client";

import { CSSProperties, MouseEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { PDFDocument, PDFHexString, PDFName, StandardFonts, degrees, rgb } from "pdf-lib";

import { API_BASE_URL, parseApiError } from "@/lib/api";
import { getAccessToken, getSessionFullName } from "@/lib/auth";
import type { FormField, FormFieldOption, FormFieldType } from "@/lib/types";

const BOARD_WIDTH = 900;
const BOARD_HEIGHT = 1200;

const FIELD_PRESETS: Record<FormFieldType, { label: string; width: number; height: number }> = {
  text: { label: "Text", width: 220, height: 34 },
  password: { label: "Password", width: 220, height: 34 },
  textarea: { label: "Textarea", width: 260, height: 90 },
  number: { label: "Number", width: 180, height: 34 },
  email: { label: "Email", width: 260, height: 34 },
  tel: { label: "Phone", width: 220, height: 34 },
  url: { label: "URL", width: 280, height: 34 },
  date: { label: "Date", width: 180, height: 34 },
  time: { label: "Time", width: 150, height: 34 },
  checkbox: { label: "Checkbox", width: 24, height: 24 },
  radio: { label: "Radio Group", width: 250, height: 72 },
  select: { label: "Dropdown", width: 220, height: 34 },
  signature: { label: "Signature", width: 280, height: 56 },
  image: { label: "Image", width: 240, height: 140 },
  submit: { label: "Submit Button", width: 180, height: 34 },
  reset: { label: "Reset Button", width: 160, height: 34 }
};

const PANEL_INPUT_CLASS =
  "mt-1 w-full rounded-lg border border-brand-200 bg-white px-2 py-1 text-sm text-brand-900 focus:border-accent-400 focus:outline-none focus:ring-2 focus:ring-accent-100";
const PANEL_LABEL_CLASS = "block text-xs font-medium text-brand-700";
const PREVIEW_LABEL_CLASS = "text-[11px] font-semibold tracking-wide text-brand-800";

const SEMANTIC_FIELD_TYPES: FormFieldType[] = ["password", "email", "url", "number", "tel", "date", "time"];
const SEMANTIC_FIELD_NOTES: Partial<Record<FormFieldType, string>> = {
  password:
    "Configured with PDF password-field flag. Masking support depends on the PDF viewer (best in Adobe Acrobat/Reader; many browser viewers show plain text).",
  email:
    "Configured with JavaScript validation for email pattern. Validation runs only in PDF viewers that execute AcroForm JavaScript.",
  url:
    "Configured with JavaScript validation for URL format. Validation runs only in PDF viewers that execute AcroForm JavaScript.",
  number:
    "Configured with Acrobat number keystroke/format scripts. Numeric enforcement depends on JavaScript-capable PDF viewers.",
  tel:
    "Configured with JavaScript validation for phone-like characters (+, digits, spaces, -, parentheses). Viewer JavaScript support required.",
  date:
    "Configured with Acrobat date scripts (yyyy-mm-dd). Native picker and strict validation vary by PDF viewer.",
  time:
    "Configured with JavaScript validation for 24-hour HH:MM. Validation runs only in JavaScript-capable PDF viewers.",
};

type Interaction =
  | {
      mode: "drag";
  target: "field" | "text";
      id: string;
      startX: number;
      startY: number;
      initialX: number;
      initialY: number;
    }
  | {
      mode: "resize";
      target: "field";
      id: string;
      startX: number;
      startY: number;
      initialX: number;
      initialY: number;
      initialWidth: number;
      initialHeight: number;
    }
  | {
      mode: "line-drag";
      id: string;
      startX: number;
      startY: number;
      initialX1: number;
      initialY1: number;
      initialX2: number;
      initialY2: number;
    }
  | {
      mode: "line-rotate";
      id: string;
      startX: number;
      startY: number;
      centerX: number;
      centerY: number;
      initialAngle: number;
      initialLength: number;
    };

type CanvasLine = {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  style: "solid" | "dashed" | "dotted" | "double";
};

type DecorativeText = {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  rotation: number;
  fontFamily: "helvetica" | "times" | "courier";
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
};

function randomId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function slugify(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized || "field";
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeHexColor(raw: string, fallback: string): string {
  const value = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    return value;
  }
  return fallback;
}

function resolveCreatorName(fullName: string): string {
  const direct = fullName.trim();
  if (direct) {
    return direct;
  }
  return "Document Forge Cloud";
}

function hexToRgbColor(hex: string, fallback = "#9aa9c7") {
  const normalized = normalizeHexColor(hex, fallback);
  const value = normalized.slice(1);
  const r = Number.parseInt(value.slice(0, 2), 16) / 255;
  const g = Number.parseInt(value.slice(2, 4), 16) / 255;
  const b = Number.parseInt(value.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

function lineMidpoint(line: CanvasLine): { x: number; y: number } {
  return {
    x: (line.x1 + line.x2) / 2,
    y: (line.y1 + line.y2) / 2,
  };
}

function lineLength(line: CanvasLine): number {
  return Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
}

function lineAngleDegrees(line: CanvasLine): number {
  return (Math.atan2(line.y2 - line.y1, line.x2 - line.x1) * 180) / Math.PI;
}

function createDecorativeText(index: number): DecorativeText {
  return {
    id: randomId("text"),
    x: 120 + index * 14,
    y: 110 + index * 14,
    text: "Decorative Text",
    color: "#1F2F4D",
    fontSize: 28,
    rotation: 0,
    fontFamily: "helvetica",
    fontWeight: "bold",
    fontStyle: "normal",
  };
}

function withUniqueName(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  let index = 2;
  while (existing.has(`${base}_${index}`)) {
    index += 1;
  }
  return `${base}_${index}`;
}

function defaultOptions(type: FormFieldType): FormFieldOption[] {
  if (type === "radio") {
    return [
      { id: randomId("opt"), label: "Option A", value: "option_a" },
      { id: randomId("opt"), label: "Option B", value: "option_b" }
    ];
  }
  if (type === "select") {
    return [
      { id: randomId("opt"), label: "Select one", value: "select_one" },
      { id: randomId("opt"), label: "Second option", value: "second_option" }
    ];
  }
  return [];
}

function formatOptionsAsText(options: FormFieldOption[]): string {
  return options.map((option) => `${option.label}|${option.value}`).join("\n");
}

function parseOptionsText(raw: string): FormFieldOption[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [label, value] = line.includes("|")
        ? line.split("|").map((part) => part.trim())
        : [line, slugify(line)];
      return {
        id: randomId("opt"),
        label: label || "Option",
        value: value || slugify(label || "option")
      };
    });
}

function getPreviewLabelStyle(
  field: FormField,
  left: number,
  top: number,
  width: number,
  height: number,
  scale: number
): CSSProperties | null {
  if (!field.showLabel || field.labelPosition === "none") {
    return null;
  }

  const gap = Math.max(0, field.labelGap) * scale;
  const offsetX = field.labelOffsetX * scale;
  const offsetY = field.labelOffsetY * scale;

  if (field.labelPosition === "top") {
    return {
      position: "absolute",
      left: left + offsetX,
      top: top - (16 + gap) + offsetY
    };
  }
  if (field.labelPosition === "bottom") {
    return {
      position: "absolute",
      left: left + offsetX,
      top: top + height + gap + offsetY
    };
  }
  if (field.labelPosition === "left") {
    return {
      position: "absolute",
      left: left - gap + offsetX,
      top: top + height / 2 + offsetY,
      transform: "translate(-100%, -50%)",
      whiteSpace: "nowrap"
    };
  }

  return {
    position: "absolute",
    left: left + width + gap + offsetX,
    top: top + height / 2 + offsetY,
    transform: "translateY(-50%)",
    whiteSpace: "nowrap"
  };
}

function createField(type: FormFieldType, index: number, existingNames: Set<string>): FormField {
  const preset = FIELD_PRESETS[type];
  const seedLabel = `${preset.label} ${index + 1}`;
  const name = withUniqueName(slugify(seedLabel), existingNames);
  const textLikeTypes: FormFieldType[] = [
    "text",
    "password",
    "textarea",
    "number",
    "email",
    "tel",
    "url",
    "date",
    "time"
  ];
  const isButtonType = type === "submit" || type === "reset";
  return {
    id: randomId(type),
    label: seedLabel,
    name,
    type,
    x: 44 + index * 12,
    y: 52 + index * 12,
    width: preset.width,
    height: preset.height,
    required: false,
    readOnly: false,
    showLabel: !isButtonType,
    labelPosition: type === "checkbox" ? "right" : isButtonType ? "none" : "top",
    labelGap: type === "checkbox" ? 8 : 6,
    labelOffsetX: 0,
    labelOffsetY: 0,
    placeholder: textLikeTypes.includes(type) ? "Type here" : "",
    defaultValue: type === "submit" ? "Submit" : type === "reset" ? "Reset" : "",
    webhookUrl: undefined,
    maxLength: type === "textarea" ? 400 : type === "text" || type === "password" ? 120 : undefined,
    labelFontSize: 11,
    inputFontSize: 11,
    borderWidth: 1,
    borderColor: "#9AA9C7",
    backgroundColor: "#FFFFFF",
    textColor: "#1F2F4D",
    options: defaultOptions(type)
  };
}

function callFieldFlag(
  field: unknown,
  methodName: "enableReadOnly" | "disableReadOnly" | "enableRequired" | "disableRequired"
) {
  const typed = field as { [key: string]: (() => void) | undefined };
  const fn = typed[methodName];
  if (typeof fn === "function") {
    fn.call(typed);
  }
}

function callFieldFontSize(field: unknown, fontSize: number) {
  const typed = field as { setFontSize?: (value: number) => void };
  if (typeof typed.setFontSize === "function") {
    typed.setFontSize(fontSize);
  }
}

function attachPdfButtonAction(pdfDoc: PDFDocument, field: unknown, actionDict: Record<string, unknown>) {
  const acroField = (field as {
    acroField?: { getWidgets?: () => Array<{ dict?: { set: (key: unknown, value: unknown) => void } }> };
  })?.acroField;
  const widget = acroField?.getWidgets?.()?.[0];
  if (!widget?.dict) {
    return;
  }

  const action = pdfDoc.context.obj(actionDict as never);
  widget.dict.set(PDFName.of("A"), action);
}

function setDropdownExportDisplayOptions(
  pdfDoc: PDFDocument,
  field: unknown,
  options: FormFieldOption[]
) {
  const acroField = (field as {
    acroField?: { dict?: { set: (key: unknown, value: unknown) => void } };
  })?.acroField;

  if (!acroField?.dict) {
    return;
  }

  const optPairs = options.map((option) => [
    PDFHexString.fromText(option.value),
    PDFHexString.fromText(option.label)
  ]);
  acroField.dict.set(PDFName.of("Opt"), pdfDoc.context.obj(optPairs as never));
}

function enableDateFieldFormatting(pdfDoc: PDFDocument, field: unknown) {
  const acroField = (field as {
    acroField?: { dict?: { set: (key: unknown, value: unknown) => void } };
  })?.acroField;

  if (!acroField?.dict) {
    return;
  }

  const formatAction = pdfDoc.context.obj({
    Type: PDFName.of("Action"),
    S: PDFName.of("JavaScript"),
    JS: PDFHexString.fromText('AFDate_FormatEx("yyyy-mm-dd");')
  } as never);
  const keyStrokeAction = pdfDoc.context.obj({
    Type: PDFName.of("Action"),
    S: PDFName.of("JavaScript"),
    JS: PDFHexString.fromText('AFDate_KeystrokeEx("yyyy-mm-dd");')
  } as never);

  acroField.dict.set(
    PDFName.of("AA"),
    pdfDoc.context.obj({ F: formatAction, K: keyStrokeAction } as never)
  );
}

function setTextFieldFlag(pdfDoc: PDFDocument, field: unknown, bitMask: number) {
  const acroField = (field as {
    acroField?: {
      dict?: {
        get?: (key: unknown) => unknown;
        set: (key: unknown, value: unknown) => void;
      };
    };
  })?.acroField;
  const dict = acroField?.dict;
  if (!dict) {
    return;
  }

  const currentRaw = dict.get?.(PDFName.of("Ff"));
  const current =
    typeof currentRaw === "number"
      ? currentRaw
      : typeof (currentRaw as { asNumber?: () => number } | undefined)?.asNumber === "function"
        ? (currentRaw as { asNumber: () => number }).asNumber()
        : 0;

  dict.set(PDFName.of("Ff"), pdfDoc.context.obj(current | bitMask));
}

function setTextFieldAdditionalActions(
  pdfDoc: PDFDocument,
  field: unknown,
  actions: { K?: string; F?: string; V?: string }
) {
  const acroField = (field as {
    acroField?: { dict?: { set: (key: unknown, value: unknown) => void } };
  })?.acroField;
  const dict = acroField?.dict;
  if (!dict) {
    return;
  }

  const actionPayload: Record<string, unknown> = {};
  if (actions.K) {
    actionPayload.K = pdfDoc.context.obj({
      Type: PDFName.of("Action"),
      S: PDFName.of("JavaScript"),
      JS: PDFHexString.fromText(actions.K),
    } as never);
  }
  if (actions.F) {
    actionPayload.F = pdfDoc.context.obj({
      Type: PDFName.of("Action"),
      S: PDFName.of("JavaScript"),
      JS: PDFHexString.fromText(actions.F),
    } as never);
  }
  if (actions.V) {
    actionPayload.V = pdfDoc.context.obj({
      Type: PDFName.of("Action"),
      S: PDFName.of("JavaScript"),
      JS: PDFHexString.fromText(actions.V),
    } as never);
  }

  if (Object.keys(actionPayload).length > 0) {
    dict.set(PDFName.of("AA"), pdfDoc.context.obj(actionPayload as never));
  }
}

function applySemanticTextFieldConfig(pdfDoc: PDFDocument, field: unknown, fieldType: FormFieldType) {
  if (fieldType === "date") {
    enableDateFieldFormatting(pdfDoc, field);
    return;
  }

  if (fieldType === "password") {
    setTextFieldFlag(pdfDoc, field, 1 << 13);
    return;
  }

  if (fieldType === "number") {
    setTextFieldAdditionalActions(pdfDoc, field, {
      K: 'AFNumber_Keystroke(2, 0, 0, 0, "", true);',
      F: 'AFNumber_Format(2, 0, 0, 0, "", true);',
    });
    return;
  }

  if (fieldType === "email") {
    setTextFieldAdditionalActions(pdfDoc, field, {
      V: 'if (event.value && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(event.value)) { app.alert("Please enter a valid email address."); event.rc = false; }',
    });
    return;
  }

  if (fieldType === "url") {
    setTextFieldAdditionalActions(pdfDoc, field, {
      V: 'if (event.value && !/^(https?:\\/\\/|mailto:).+/i.test(event.value)) { app.alert("Please enter a valid URL (https://...)."); event.rc = false; }',
    });
    return;
  }

  if (fieldType === "tel") {
    setTextFieldAdditionalActions(pdfDoc, field, {
      V: 'if (event.value && !/^[0-9+()\\-\\s]{5,25}$/.test(event.value)) { app.alert("Please enter a valid phone number."); event.rc = false; }',
    });
    return;
  }

  if (fieldType === "time") {
    setTextFieldAdditionalActions(pdfDoc, field, {
      V: 'if (event.value && !/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(event.value)) { app.alert("Please use HH:MM (24-hour)."); event.rc = false; }',
    });
  }
}

async function loadImageBytes(source: string): Promise<{ bytes: Uint8Array; isPng: boolean } | null> {
  const trimmed = source.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("data:image/")) {
    const match = trimmed.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
    if (!match) {
      return null;
    }
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return { bytes, isPng: match[1].toLowerCase() === "png" };
  }

  try {
    const response = await fetch(trimmed);
    if (!response.ok) {
      return null;
    }
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const buffer = await response.arrayBuffer();
    return { bytes: new Uint8Array(buffer), isPng: contentType.includes("png") };
  } catch {
    return null;
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });
}

function getLineBorderStyle(line: CanvasLine, scale: number): CSSProperties {
  const stroke = Math.max(1, line.width * scale);
  if (line.style === "dashed") {
    return { borderTop: `${stroke}px dashed ${line.color}` };
  }
  if (line.style === "dotted") {
    return { borderTop: `${stroke}px dotted ${line.color}` };
  }
  return { borderTop: `${stroke}px solid ${line.color}` };
}

function getPdfFontName(text: DecorativeText): StandardFonts {
  if (text.fontFamily === "times") {
    if (text.fontWeight === "bold" && text.fontStyle === "italic") return StandardFonts.TimesRomanBoldItalic;
    if (text.fontWeight === "bold") return StandardFonts.TimesRomanBold;
    if (text.fontStyle === "italic") return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (text.fontFamily === "courier") {
    if (text.fontWeight === "bold" && text.fontStyle === "italic") return StandardFonts.CourierBoldOblique;
    if (text.fontWeight === "bold") return StandardFonts.CourierBold;
    if (text.fontStyle === "italic") return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (text.fontWeight === "bold" && text.fontStyle === "italic") return StandardFonts.HelveticaBoldOblique;
  if (text.fontWeight === "bold") return StandardFonts.HelveticaBold;
  if (text.fontStyle === "italic") return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

export function FormBuilder() {
  const [fields, setFields] = useState<FormField[]>([]);
  const [lines, setLines] = useState<CanvasLine[]>([]);
  const [decorativeTexts, setDecorativeTexts] = useState<DecorativeText[]>([]);
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const [activeTextId, setActiveTextId] = useState<string | null>(null);
  const [status, setStatus] = useState("Ready");
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [gridSize, setGridSize] = useState(8);
  const [zoom, setZoom] = useState(100);
  const [drawLineMode, setDrawLineMode] = useState(false);
  const [lineLockMode, setLineLockMode] = useState<"free" | "horizontal" | "vertical">("free");
  const [lineDraft, setLineDraft] = useState<CanvasLine | null>(null);
  const [showRulers, setShowRulers] = useState(true);
  const [showAlignmentGuides, setShowAlignmentGuides] = useState(true);
  const [guideX, setGuideX] = useState<number | null>(null);
  const [guideY, setGuideY] = useState<number | null>(null);
  const [protectWithPassword, setProtectWithPassword] = useState(false);
  const [exportPassword, setExportPassword] = useState("");
  const [optionsDraft, setOptionsDraft] = useState("");
  const [optionsDirty, setOptionsDirty] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [watermarkText, setWatermarkText] = useState("CONFIDENTIAL");
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.18);
  const [watermarkSize, setWatermarkSize] = useState(72);
  const [watermarkRotation, setWatermarkRotation] = useState(-35);
  const [watermarkMode, setWatermarkMode] = useState<"single" | "tiled">("single");
  const [watermarkGapX, setWatermarkGapX] = useState(300);
  const [watermarkGapY, setWatermarkGapY] = useState(220);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const interactionRef = useRef<Interaction | null>(null);

  const activeField = useMemo(
    () => fields.find((field) => field.id === activeFieldId) ?? null,
    [activeFieldId, fields]
  );
  const activeLine = useMemo(
    () => lines.find((line) => line.id === activeLineId) ?? null,
    [activeLineId, lines]
  );
  const activeText = useMemo(
    () => decorativeTexts.find((item) => item.id === activeTextId) ?? null,
    [activeTextId, decorativeTexts]
  );
  const scale = zoom / 100;
  const rulerSize = showRulers ? 24 : 0;

  function updateField(id: string, updater: (field: FormField) => FormField) {
    setFields((prev) => prev.map((field) => (field.id === id ? updater(field) : field)));
  }

  function updateActive(patch: Partial<FormField>) {
    if (!activeFieldId) return;
    updateField(activeFieldId, (field) => ({ ...field, ...patch }));
  }

  function updateLine(id: string, updater: (line: CanvasLine) => CanvasLine) {
    setLines((prev) => prev.map((line) => (line.id === id ? updater(line) : line)));
  }

  function removeLine(id: string) {
    setLines((prev) => prev.filter((line) => line.id !== id));
    setActiveLineId((prev) => (prev === id ? null : prev));
  }

  function updateDecorativeText(id: string, updater: (item: DecorativeText) => DecorativeText) {
    setDecorativeTexts((prev) => prev.map((item) => (item.id === id ? updater(item) : item)));
  }

  function removeDecorativeText(id: string) {
    setDecorativeTexts((prev) => prev.filter((item) => item.id !== id));
    setActiveTextId((prev) => (prev === id ? null : prev));
  }

  function addDecorativeText() {
    const next = createDecorativeText(decorativeTexts.length);
    setDecorativeTexts((prev) => [...prev, next]);
    setActiveFieldId(null);
    setActiveLineId(null);
    setActiveTextId(next.id);
    setStatus("Decorative text added.");
  }

  function distributeFieldsHorizontally() {
    if (fields.length < 3) {
      setStatus("Add at least 3 fields to distribute horizontally.");
      return;
    }

    const sorted = [...fields].sort((left, right) => left.x - right.x);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const span = (last.x + last.width) - first.x;
    const middle = sorted.slice(1, -1);
    const occupied = first.width + last.width + middle.reduce((sum, field) => sum + field.width, 0);
    const gap = (span - occupied) / (sorted.length - 1);
    if (!Number.isFinite(gap) || gap < 0) {
      setStatus("Unable to distribute horizontally with current layout.");
      return;
    }

    let cursor = first.x + first.width + gap;
    const updates = new Map<string, number>();
    for (const field of middle) {
      updates.set(field.id, cursor);
      cursor += field.width + gap;
    }

    setFields((prev) =>
      prev.map((field) =>
        updates.has(field.id)
          ? {
              ...field,
              x: clamp(updates.get(field.id) ?? field.x, 0, BOARD_WIDTH - field.width),
            }
          : field
      )
    );
    setStatus("Fields distributed horizontally.");
  }

  function distributeFieldsVertically() {
    if (fields.length < 3) {
      setStatus("Add at least 3 fields to distribute vertically.");
      return;
    }

    const sorted = [...fields].sort((left, right) => left.y - right.y);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const span = (last.y + last.height) - first.y;
    const middle = sorted.slice(1, -1);
    const occupied = first.height + last.height + middle.reduce((sum, field) => sum + field.height, 0);
    const gap = (span - occupied) / (sorted.length - 1);
    if (!Number.isFinite(gap) || gap < 0) {
      setStatus("Unable to distribute vertically with current layout.");
      return;
    }

    let cursor = first.y + first.height + gap;
    const updates = new Map<string, number>();
    for (const field of middle) {
      updates.set(field.id, cursor);
      cursor += field.height + gap;
    }

    setFields((prev) =>
      prev.map((field) =>
        updates.has(field.id)
          ? {
              ...field,
              y: clamp(updates.get(field.id) ?? field.y, 0, BOARD_HEIGHT - field.height),
            }
          : field
      )
    );
    setStatus("Fields distributed vertically.");
  }

  function getBoardPoint(event: MouseEvent<HTMLDivElement>) {
    const board = boardRef.current;
    if (!board) {
      return null;
    }
    const rect = board.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / scale, 0, BOARD_WIDTH);
    const y = clamp((event.clientY - rect.top) / scale, 0, BOARD_HEIGHT);
    return { x, y };
  }

  function getBoardPointFromClient(clientX: number, clientY: number) {
    const board = boardRef.current;
    if (!board) {
      return null;
    }
    const rect = board.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left) / scale, 0, BOARD_WIDTH),
      y: clamp((clientY - rect.top) / scale, 0, BOARD_HEIGHT),
    };
  }

  function applyActiveStyleToSameType() {
    if (!activeField) return;
    const stylePatch = {
      borderWidth: activeField.borderWidth,
      borderColor: activeField.borderColor,
      backgroundColor: activeField.backgroundColor,
      textColor: activeField.textColor
    };
    setFields((prev) =>
      prev.map((field) =>
        field.type === activeField.type
          ? {
              ...field,
              ...stylePatch
            }
          : field
      )
    );
    setStatus(`Applied style to all ${FIELD_PRESETS[activeField.type].label.toLowerCase()} fields.`);
  }

  function applyActiveTextSizesToSameType() {
    if (!activeField) return;
    const textSizePatch = {
      labelFontSize: activeField.labelFontSize,
      inputFontSize: activeField.inputFontSize
    };
    setFields((prev) =>
      prev.map((field) =>
        field.type === activeField.type
          ? {
              ...field,
              ...textSizePatch
            }
          : field
      )
    );
    setStatus(`Applied text sizes to all ${FIELD_PRESETS[activeField.type].label.toLowerCase()} fields.`);
  }

  function applyActiveLabelStyleToSupportedFields() {
    if (!activeField) return;
    const labelStylePatch = {
      showLabel: activeField.showLabel,
      labelPosition: activeField.labelPosition,
      labelGap: activeField.labelGap,
      labelOffsetX: activeField.labelOffsetX,
      labelOffsetY: activeField.labelOffsetY,
      labelFontSize: activeField.labelFontSize
    };

    setFields((prev) =>
      prev.map((field) =>
        field.type === "submit" || field.type === "reset"
          ? field
          : {
              ...field,
              ...labelStylePatch
            }
      )
    );

    setStatus("Applied label styling to all supported fields.");
  }

  function addField(type: FormFieldType) {
    const existingNames = new Set(fields.map((field) => field.name));
    setFields((prev) => [...prev, createField(type, prev.length, existingNames)]);
  }

  function removeField(id: string) {
    setFields((prev) => prev.filter((field) => field.id !== id));
    setActiveFieldId((prev) => (prev === id ? null : prev));
  }

  function duplicateField(id: string) {
    const existingNames = new Set(fields.map((field) => field.name));
    const source = fields.find((field) => field.id === id);
    if (!source) return;
    const clone: FormField = {
      ...source,
      id: randomId(source.type),
      name: withUniqueName(source.name, existingNames),
      x: clamp(source.x + 18, 0, BOARD_WIDTH - source.width),
      y: clamp(source.y + 18, 0, BOARD_HEIGHT - source.height),
      options: source.options.map((option) => ({ ...option, id: randomId("opt") }))
    };
    setFields((prev) => [...prev, clone]);
    setActiveFieldId(clone.id);
  }

  function applySnap(value: number): number {
    if (!snapToGrid) return value;
    const unit = Math.max(1, gridSize);
    return Math.round(value / unit) * unit;
  }

  function getAlignmentSnap(
    movingId: string,
    nextX: number,
    nextY: number,
    width: number,
    height: number
  ): { x: number; y: number; xGuide: number | null; yGuide: number | null } {
    if (!showAlignmentGuides) {
      return { x: nextX, y: nextY, xGuide: null, yGuide: null };
    }

    const threshold = Math.max(3, 6 / scale);
    const others = fields.filter((field) => field.id !== movingId);
    const movingXAnchors = [nextX, nextX + width / 2, nextX + width];
    const movingYAnchors = [nextY, nextY + height / 2, nextY + height];

    let snappedX = nextX;
    let snappedY = nextY;
    let xGuide: number | null = null;
    let yGuide: number | null = null;
    let bestXDistance = Number.POSITIVE_INFINITY;
    let bestYDistance = Number.POSITIVE_INFINITY;

    for (const other of others) {
      const xAnchors = [other.x, other.x + other.width / 2, other.x + other.width];
      const yAnchors = [other.y, other.y + other.height / 2, other.y + other.height];

      for (let movingIndex = 0; movingIndex < movingXAnchors.length; movingIndex += 1) {
        for (const anchor of xAnchors) {
          const distance = Math.abs(movingXAnchors[movingIndex] - anchor);
          if (distance <= threshold && distance < bestXDistance) {
            bestXDistance = distance;
            snappedX = nextX + (anchor - movingXAnchors[movingIndex]);
            xGuide = anchor;
          }
        }
      }

      for (let movingIndex = 0; movingIndex < movingYAnchors.length; movingIndex += 1) {
        for (const anchor of yAnchors) {
          const distance = Math.abs(movingYAnchors[movingIndex] - anchor);
          if (distance <= threshold && distance < bestYDistance) {
            bestYDistance = distance;
            snappedY = nextY + (anchor - movingYAnchors[movingIndex]);
            yGuide = anchor;
          }
        }
      }
    }

    return { x: snappedX, y: snappedY, xGuide, yGuide };
  }

  function endInteraction() {
    interactionRef.current = null;
    setGuideX(null);
    setGuideY(null);
    window.removeEventListener("mousemove", onInteractionMove);
    window.removeEventListener("mouseup", endInteraction);
  }

  function onInteractionMove(event: globalThis.MouseEvent) {
    const state = interactionRef.current;
    if (!state) return;
    const dx = (event.clientX - state.startX) / scale;
    const dy = (event.clientY - state.startY) / scale;

    if (state.mode === "line-drag") {
      updateLine(state.id, (line) => {
        const x1 = clamp(applySnap(state.initialX1 + dx), 0, BOARD_WIDTH);
        const y1 = clamp(applySnap(state.initialY1 + dy), 0, BOARD_HEIGHT);
        const x2 = clamp(applySnap(state.initialX2 + dx), 0, BOARD_WIDTH);
        const y2 = clamp(applySnap(state.initialY2 + dy), 0, BOARD_HEIGHT);
        return { ...line, x1, y1, x2, y2 };
      });
      return;
    }

    if (state.mode === "line-rotate") {
      const point = getBoardPointFromClient(event.clientX, event.clientY);
      if (!point) {
        return;
      }
      const currentAngle = Math.atan2(point.y - state.centerY, point.x - state.centerX);
      const delta = currentAngle - state.initialAngle;
      updateLine(state.id, (line) => {
        const nextAngle = (Math.atan2(line.y2 - line.y1, line.x2 - line.x1) + delta);
        const half = state.initialLength / 2;
        return {
          ...line,
          x1: clamp(state.centerX - Math.cos(nextAngle) * half, 0, BOARD_WIDTH),
          y1: clamp(state.centerY - Math.sin(nextAngle) * half, 0, BOARD_HEIGHT),
          x2: clamp(state.centerX + Math.cos(nextAngle) * half, 0, BOARD_WIDTH),
          y2: clamp(state.centerY + Math.sin(nextAngle) * half, 0, BOARD_HEIGHT),
        };
      });
      interactionRef.current = {
        ...state,
        startX: event.clientX,
        startY: event.clientY,
        initialAngle: currentAngle,
      };
      return;
    }

    if (state.mode === "drag" && state.target === "text") {
      updateDecorativeText(state.id, (item) => ({
        ...item,
        x: clamp(applySnap(state.initialX + dx), 0, BOARD_WIDTH),
        y: clamp(applySnap(state.initialY + dy), 0, BOARD_HEIGHT),
      }));
      return;
    }

    if (state.mode !== "drag" && state.mode !== "resize") {
      return;
    }

    updateField(state.id, (field) => {
      if (state.mode === "drag") {
        const x = applySnap(state.initialX + dx);
        const y = applySnap(state.initialY + dy);
        const aligned = getAlignmentSnap(state.id, x, y, field.width, field.height);
        setGuideX(aligned.xGuide);
        setGuideY(aligned.yGuide);
        return {
          ...field,
          x: clamp(aligned.x, 0, BOARD_WIDTH - field.width),
          y: clamp(aligned.y, 0, BOARD_HEIGHT - field.height)
        };
      }

      const width = applySnap(state.initialWidth + dx);
      const height = applySnap(state.initialHeight + dy);
      const minWidth = field.type === "checkbox" ? 20 : field.type === "image" ? 80 : 40;
      const minHeight = field.type === "checkbox" ? 20 : field.type === "image" ? 60 : 24;
      return {
        ...field,
        width: clamp(width, minWidth, BOARD_WIDTH - field.x),
        height: clamp(height, minHeight, BOARD_HEIGHT - field.y)
      };
    });
  }

  function beginDrag(event: MouseEvent<HTMLDivElement>, id: string) {
    const initial = fields.find((field) => field.id === id);
    if (!initial) return;
    event.preventDefault();
    setActiveFieldId(id);
    setActiveLineId(null);
    setActiveTextId(null);
    interactionRef.current = {
      mode: "drag",
      target: "field",
      id,
      startX: event.clientX,
      startY: event.clientY,
      initialX: initial.x,
      initialY: initial.y
    };
    window.addEventListener("mousemove", onInteractionMove);
    window.addEventListener("mouseup", endInteraction);
  }

  function beginResize(event: MouseEvent<HTMLButtonElement>, id: string) {
    const initial = fields.find((field) => field.id === id);
    if (!initial) return;
    event.preventDefault();
    event.stopPropagation();
    setActiveFieldId(id);
    interactionRef.current = {
      mode: "resize",
      target: "field",
      id,
      startX: event.clientX,
      startY: event.clientY,
      initialX: initial.x,
      initialY: initial.y,
      initialWidth: initial.width,
      initialHeight: initial.height
    };
    window.addEventListener("mousemove", onInteractionMove);
    window.addEventListener("mouseup", endInteraction);
  }

  function beginTextDrag(event: MouseEvent<HTMLDivElement>, id: string) {
    const initial = decorativeTexts.find((item) => item.id === id);
    if (!initial) return;
    event.preventDefault();
    event.stopPropagation();
    setActiveFieldId(null);
    setActiveLineId(null);
    setActiveTextId(id);
    interactionRef.current = {
      mode: "drag",
      target: "text",
      id,
      startX: event.clientX,
      startY: event.clientY,
      initialX: initial.x,
      initialY: initial.y,
    };
    window.addEventListener("mousemove", onInteractionMove);
    window.addEventListener("mouseup", endInteraction);
  }

  function beginLineDrag(event: MouseEvent<HTMLDivElement>, id: string) {
    const initial = lines.find((line) => line.id === id);
    if (!initial) return;
    event.preventDefault();
    event.stopPropagation();
    setActiveFieldId(null);
    setActiveTextId(null);
    setActiveLineId(id);
    interactionRef.current = {
      mode: "line-drag",
      id,
      startX: event.clientX,
      startY: event.clientY,
      initialX1: initial.x1,
      initialY1: initial.y1,
      initialX2: initial.x2,
      initialY2: initial.y2,
    };
    window.addEventListener("mousemove", onInteractionMove);
    window.addEventListener("mouseup", endInteraction);
  }

  function beginLineRotate(event: MouseEvent<HTMLButtonElement>, id: string) {
    const initial = lines.find((line) => line.id === id);
    if (!initial) return;
    event.preventDefault();
    event.stopPropagation();
    const midpoint = lineMidpoint(initial);
    const point = getBoardPointFromClient(event.clientX, event.clientY);
    if (!point) return;
    const pointerAngle = Math.atan2(point.y - midpoint.y, point.x - midpoint.x);
    interactionRef.current = {
      mode: "line-rotate",
      id,
      startX: event.clientX,
      startY: event.clientY,
      centerX: midpoint.x,
      centerY: midpoint.y,
      initialAngle: pointerAngle,
      initialLength: lineLength(initial),
    };
    window.addEventListener("mousemove", onInteractionMove);
    window.addEventListener("mouseup", endInteraction);
  }

  function beginLineDraft(event: MouseEvent<HTMLDivElement>) {
    if (!drawLineMode) {
      return;
    }
    const point = getBoardPoint(event);
    if (!point) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const nextLine: CanvasLine = {
      id: randomId("line"),
      x1: point.x,
      y1: point.y,
      x2: point.x,
      y2: point.y,
      color: "#1F2F4D",
      width: 2,
      style: "solid",
    };
    setLineDraft(nextLine);
    setActiveFieldId(null);
    setActiveLineId(nextLine.id);
    setActiveTextId(null);
  }

  function moveLineDraft(event: MouseEvent<HTMLDivElement>) {
    if (!lineDraft) {
      return;
    }
    const point = getBoardPoint(event);
    if (!point) {
      return;
    }
    const nextX = applySnap(point.x);
    const nextY = applySnap(point.y);

    setLineDraft((prev) => {
      if (!prev) {
        return prev;
      }

      let x2 = nextX;
      let y2 = nextY;

      if (lineLockMode === "horizontal") {
        y2 = prev.y1;
      } else if (lineLockMode === "vertical") {
        x2 = prev.x1;
      } else if (event.shiftKey) {
        const dx = nextX - prev.x1;
        const dy = nextY - prev.y1;
        const distance = Math.hypot(dx, dy);
        if (distance > 0) {
          const angle = Math.atan2(dy, dx);
          const step = Math.PI / 12;
          const snappedAngle = Math.round(angle / step) * step;
          x2 = prev.x1 + Math.cos(snappedAngle) * distance;
          y2 = prev.y1 + Math.sin(snappedAngle) * distance;
        }
      }

      return {
        ...prev,
        x2: clamp(applySnap(x2), 0, BOARD_WIDTH),
        y2: clamp(applySnap(y2), 0, BOARD_HEIGHT),
      };
    });
  }

  function finishLineDraft() {
    if (!lineDraft) {
      return;
    }
    const length = Math.hypot(lineDraft.x2 - lineDraft.x1, lineDraft.y2 - lineDraft.y1);
    if (length >= 4) {
      setLines((prev) => [...prev, lineDraft]);
      setStatus("Line added.");
    }
    setLineDraft(null);
  }

  useEffect(() => {
    return () => {
      endInteraction();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const editable = target?.isContentEditable || tag === "input" || tag === "textarea" || tag === "select";
      if (editable) {
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        if (activeFieldId) {
          event.preventDefault();
          removeField(activeFieldId);
          return;
        }
        if (activeLineId) {
          event.preventDefault();
          removeLine(activeLineId);
          return;
        }
        if (activeTextId) {
          event.preventDefault();
          removeDecorativeText(activeTextId);
          return;
        }
      }

      if (activeFieldId && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateField(activeFieldId);
        return;
      }

      const nudge = event.shiftKey ? 10 : 1;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        if (activeFieldId) {
          updateField(activeFieldId, (field) => {
            let x = field.x;
            let y = field.y;
            if (event.key === "ArrowUp") y -= nudge;
            if (event.key === "ArrowDown") y += nudge;
            if (event.key === "ArrowLeft") x -= nudge;
            if (event.key === "ArrowRight") x += nudge;
            return {
              ...field,
              x: clamp(applySnap(x), 0, BOARD_WIDTH - field.width),
              y: clamp(applySnap(y), 0, BOARD_HEIGHT - field.height),
            };
          });
          return;
        }

        if (activeLineId) {
          updateLine(activeLineId, (line) => {
            let deltaX = 0;
            let deltaY = 0;
            if (event.key === "ArrowUp") deltaY -= nudge;
            if (event.key === "ArrowDown") deltaY += nudge;
            if (event.key === "ArrowLeft") deltaX -= nudge;
            if (event.key === "ArrowRight") deltaX += nudge;
            return {
              ...line,
              x1: clamp(applySnap(line.x1 + deltaX), 0, BOARD_WIDTH),
              y1: clamp(applySnap(line.y1 + deltaY), 0, BOARD_HEIGHT),
              x2: clamp(applySnap(line.x2 + deltaX), 0, BOARD_WIDTH),
              y2: clamp(applySnap(line.y2 + deltaY), 0, BOARD_HEIGHT),
            };
          });
          return;
        }

        if (activeTextId) {
          updateDecorativeText(activeTextId, (item) => {
            let x = item.x;
            let y = item.y;
            if (event.key === "ArrowUp") y -= nudge;
            if (event.key === "ArrowDown") y += nudge;
            if (event.key === "ArrowLeft") x -= nudge;
            if (event.key === "ArrowRight") x += nudge;
            return {
              ...item,
              x: clamp(applySnap(x), 0, BOARD_WIDTH),
              y: clamp(applySnap(y), 0, BOARD_HEIGHT),
            };
          });
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFieldId, activeLineId, activeTextId, snapToGrid, gridSize, scale]);

  function updateNameFromLabel(nextLabel: string) {
    if (!activeField) return;
    const existing = new Set(fields.filter((field) => field.id !== activeField.id).map((field) => field.name));
    const nextName = withUniqueName(slugify(nextLabel), existing);
    updateActive({
      label: nextLabel,
      name: nextName,
    });
  }

  useEffect(() => {
    if (!activeField || (activeField.type !== "radio" && activeField.type !== "select")) {
      setOptionsDraft("");
      setOptionsDirty(false);
      return;
    }
    setOptionsDraft(formatOptionsAsText(activeField.options));
    setOptionsDirty(false);
  }, [activeFieldId]);

  useEffect(() => {
    if (!activeField || (activeField.type !== "radio" && activeField.type !== "select")) {
      return;
    }
    if (optionsDirty) {
      return;
    }
    setOptionsDraft(formatOptionsAsText(activeField.options));
  }, [activeField?.options, activeField?.type, optionsDirty]);

  function commitOptionsDraft(raw: string) {
    if (!activeField || (activeField.type !== "radio" && activeField.type !== "select")) {
      return;
    }
    updateActive({ options: parseOptionsText(raw) });
    setOptionsDirty(false);
  }

  async function exportPdf() {
    if (!fields.length && !lines.length && !decorativeTexts.length) {
      setStatus("Add at least one field, line, or decorative text before exporting.");
      return;
    }

    if (protectWithPassword && exportPassword.trim().length < 4) {
      setStatus("PDF password must be at least 4 characters.");
      return;
    }

    setStatus("Generating advanced fillable PDF...");
    try {
      const pdfDoc = await PDFDocument.create();
      const creator = resolveCreatorName(getSessionFullName());
      pdfDoc.setProducer("Document Forge Cloud");
      pdfDoc.setCreator(creator);
      const page = pdfDoc.addPage([BOARD_WIDTH, BOARD_HEIGHT]);
      const form = pdfDoc.getForm();
      const labelFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const createdFieldsByName = new Map<string, unknown>();

      const watermarkValue = watermarkText.trim();
      if (watermarkEnabled && watermarkValue) {
        const watermarkFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        const safeSize = clamp(watermarkSize, 20, 220);
        const safeOpacity = clamp(watermarkOpacity, 0.05, 0.9);
        const safeRotation = degrees(clamp(watermarkRotation, -89, 89));

        if (watermarkMode === "single") {
          const textWidth = watermarkFont.widthOfTextAtSize(watermarkValue, safeSize);
          const textHeight = safeSize;
          const centerX = (BOARD_WIDTH - textWidth) / 2;
          const centerY = (BOARD_HEIGHT - textHeight) / 2;
          page.drawText(watermarkValue, {
            x: centerX,
            y: centerY,
            size: safeSize,
            font: watermarkFont,
            color: rgb(0.55, 0.58, 0.66),
            opacity: safeOpacity,
            rotate: safeRotation
          });
        } else {
          const gapX = clamp(watermarkGapX, 120, 800);
          const gapY = clamp(watermarkGapY, 100, 700);
          for (let y = -BOARD_HEIGHT; y <= BOARD_HEIGHT * 2; y += gapY) {
            for (let x = -BOARD_WIDTH; x <= BOARD_WIDTH * 2; x += gapX) {
              page.drawText(watermarkValue, {
                x,
                y,
                size: safeSize,
                font: watermarkFont,
                color: rgb(0.55, 0.58, 0.66),
                opacity: safeOpacity,
                rotate: safeRotation
              });
            }
          }
        }
      }

      for (const line of lines) {
        const thickness = clamp(Number(line.width) || 1, 1, 20);
        const start = { x: line.x1, y: BOARD_HEIGHT - line.y1 };
        const end = { x: line.x2, y: BOARD_HEIGHT - line.y2 };
        const color = hexToRgbColor(line.color, "#1F2F4D");

        if (line.style === "double") {
          const dx = end.x - start.x;
          const dy = end.y - start.y;
          const length = Math.hypot(dx, dy) || 1;
          const offset = Math.max(1, thickness * 0.9);
          const normalX = (-dy / length) * offset;
          const normalY = (dx / length) * offset;
          page.drawLine({
            start: { x: start.x + normalX, y: start.y + normalY },
            end: { x: end.x + normalX, y: end.y + normalY },
            color,
            thickness: Math.max(1, thickness * 0.65),
          });
          page.drawLine({
            start: { x: start.x - normalX, y: start.y - normalY },
            end: { x: end.x - normalX, y: end.y - normalY },
            color,
            thickness: Math.max(1, thickness * 0.65),
          });
        } else {
          page.drawLine({
            start,
            end,
            color,
            thickness,
            dashArray: line.style === "dashed" ? [10, 6] : line.style === "dotted" ? [1, 5] : undefined,
            dashPhase: 0,
            opacity: 1,
          });
        }
      }

      for (const decorativeText of decorativeTexts) {
        const font = await pdfDoc.embedFont(getPdfFontName(decorativeText));
        page.drawText(decorativeText.text || "Decorative Text", {
          x: clamp(decorativeText.x, 0, BOARD_WIDTH - 20),
          y: clamp(BOARD_HEIGHT - decorativeText.y, 0, BOARD_HEIGHT),
          size: clamp(decorativeText.fontSize, 8, 180),
          font,
          color: hexToRgbColor(decorativeText.color, "#1F2F4D"),
          rotate: degrees(clamp(decorativeText.rotation, -180, 180)),
        });
      }

      for (const field of fields) {
        const fieldName = field.name || slugify(field.label) || randomId("field");
        const x = field.x;
        const y = BOARD_HEIGHT - field.y - field.height;
        const borderColor = hexToRgbColor(field.borderColor, "#9AA9C7");
        const backgroundColor = hexToRgbColor(field.backgroundColor, "#FFFFFF");
        const textColor = hexToRgbColor(field.textColor, "#1F2F4D");
        const borderWidth = clamp(Number(field.borderWidth) || 1, 0, 8);

        const shouldDrawStaticLabel =
          field.showLabel &&
          field.labelPosition !== "none";

        if (shouldDrawStaticLabel) {
          const labelSize = clamp(field.labelFontSize, 8, 32);
          const labelText = field.required ? `${field.label} *` : field.label;
          const labelWidth = labelFont.widthOfTextAtSize(labelText, labelSize);
          const gap = Math.max(0, field.labelGap);
          const offsetX = field.labelOffsetX;
          const offsetY = field.labelOffsetY;
          let labelX = x + offsetX;
          let labelY = y + field.height + gap + offsetY;

          if (field.labelPosition === "left") {
            labelX = Math.max(8, x - gap - labelWidth + offsetX);
            labelY = y + field.height * 0.5 - labelSize * 0.35 + offsetY;
          } else if (field.labelPosition === "right") {
            labelX = x + field.width + gap + offsetX;
            labelY = y + field.height * 0.5 - labelSize * 0.35 + offsetY;
          } else if (field.labelPosition === "bottom") {
            labelX = x + offsetX;
            labelY = Math.max(8, y - labelSize - gap + offsetY);
          }

          page.drawText(labelText, {
            x: labelX,
            y: labelY,
            size: labelSize,
            font: labelFont,
            color: rgb(0.14, 0.2, 0.34)
          });
        }

        if (field.type === "checkbox") {
          const checkbox = form.createCheckBox(fieldName);
          checkbox.addToPage(page, {
            x,
            y,
            width: field.width,
            height: field.height,
            borderColor,
            backgroundColor,
            borderWidth
          });
          if ((field.defaultValue || "").toLowerCase() === "true") {
            checkbox.check();
          }
          callFieldFlag(checkbox, field.readOnly ? "enableReadOnly" : "disableReadOnly");
          callFieldFlag(checkbox, field.required ? "enableRequired" : "disableRequired");
          createdFieldsByName.set(fieldName, checkbox);
          continue;
        }

        if (field.type === "radio") {
          const radio = form.createRadioGroup(fieldName);
          const options = field.options.length ? field.options : defaultOptions("radio");
          const step = Math.max(16, Math.floor(field.height / Math.max(1, options.length)));
          options.forEach((option, index) => {
            const optionY = y + field.height - 14 - index * step;
            radio.addOptionToPage(option.value, page, {
              x,
              y: optionY,
              width: 12,
              height: 12,
              borderColor,
              backgroundColor,
              borderWidth
            });
            page.drawText(option.label, {
              x: x + 16,
              y: optionY + 1,
              size: clamp(field.inputFontSize, 8, 32),
              font: labelFont,
              color: textColor
            });
          });
          if (field.defaultValue) {
            radio.select(field.defaultValue);
          }
          callFieldFlag(radio, field.readOnly ? "enableReadOnly" : "disableReadOnly");
          callFieldFlag(radio, field.required ? "enableRequired" : "disableRequired");
          createdFieldsByName.set(fieldName, radio);
          continue;
        }

        if (field.type === "select") {
          const dropdown = form.createDropdown(fieldName);
          const options = field.options.length ? field.options : defaultOptions("select");
          const displayLabels = options.map((option) => option.label);
          dropdown.addOptions(displayLabels);
          setDropdownExportDisplayOptions(pdfDoc, dropdown, options);

          if (field.defaultValue) {
            const selectedOption =
              options.find((option) => option.value === field.defaultValue) ||
              options.find((option) => option.label === field.defaultValue);
            if (selectedOption) {
              dropdown.select(selectedOption.label);
            }
          }
          dropdown.addToPage(page, {
            x,
            y,
            width: field.width,
            height: field.height,
            borderColor,
            backgroundColor,
            textColor,
            borderWidth
          });
          callFieldFontSize(dropdown, clamp(Number(field.inputFontSize) || 11, 8, 32));
          callFieldFlag(dropdown, field.readOnly ? "enableReadOnly" : "disableReadOnly");
          callFieldFlag(dropdown, field.required ? "enableRequired" : "disableRequired");
          createdFieldsByName.set(fieldName, dropdown);
          continue;
        }

        if (field.type === "image") {
          const loaded = await loadImageBytes(field.defaultValue || field.placeholder || "");
          if (loaded) {
            const embedded = loaded.isPng
              ? await pdfDoc.embedPng(loaded.bytes)
              : await pdfDoc.embedJpg(loaded.bytes);
            page.drawImage(embedded, {
              x,
              y,
              width: field.width,
              height: field.height
            });
          } else {
            page.drawRectangle({
              x,
              y,
              width: field.width,
              height: field.height,
              borderColor,
              borderWidth,
              color: backgroundColor
            });
            page.drawText("Image", {
              x: x + 8,
              y: y + Math.max(8, field.height / 2 - 5),
              size: clamp(field.inputFontSize, 8, 32),
              font: labelFont,
              color: textColor
            });
          }
          continue;
        }

        if (field.type === "submit" || field.type === "reset") {
          const button = form.createButton(fieldName);
          const buttonText =
            (field.defaultValue || field.label || (field.type === "submit" ? "Submit" : "Reset")).trim() ||
            (field.type === "submit" ? "Submit" : "Reset");

          button.addToPage(buttonText, page, {
            x,
            y,
            width: field.width,
            height: field.height,
            borderColor,
            backgroundColor,
            textColor,
            borderWidth
          });

          if (field.type === "submit") {
            const webhookUrl = (field.webhookUrl || "").trim();
            if (webhookUrl) {
              attachPdfButtonAction(pdfDoc, button, {
                Type: PDFName.of("Action"),
                S: PDFName.of("SubmitForm"),
                F: PDFHexString.fromText(webhookUrl),
                Flags: 4
              });
            }
          } else {
            attachPdfButtonAction(pdfDoc, button, {
              Type: PDFName.of("Action"),
              S: PDFName.of("ResetForm")
            });
          }

          createdFieldsByName.set(fieldName, button);
          continue;
        }

        const textField = form.createTextField(fieldName);
        if (field.type === "textarea" || field.type === "signature") {
          textField.enableMultiline();
        }
        if (field.maxLength && field.maxLength > 0) {
          textField.setMaxLength(field.maxLength);
        }
        if (field.defaultValue) {
          textField.setText(field.defaultValue);
        } else if (field.type === "signature") {
          textField.setText("Sign here");
        } else if (field.type === "date") {
          textField.setText("YYYY-MM-DD");
        }
        textField.addToPage(page, {
          x,
          y,
          width: field.width,
          height: field.height,
          borderColor,
          backgroundColor,
          textColor,
          borderWidth
        });
        callFieldFontSize(textField, clamp(Number(field.inputFontSize) || 11, 8, 32));
        if (SEMANTIC_FIELD_TYPES.includes(field.type)) {
          applySemanticTextFieldConfig(pdfDoc, textField, field.type);
        }
        callFieldFlag(textField, field.readOnly ? "enableReadOnly" : "disableReadOnly");
        callFieldFlag(textField, field.required ? "enableRequired" : "disableRequired");
        createdFieldsByName.set(fieldName, textField);
      }

      const bytes = await pdfDoc.save({
        useObjectStreams: false,
        updateFieldAppearances: true,
      });
      let blob = new Blob([bytes], { type: "application/pdf" });

      if (protectWithPassword) {
        const sessionToken = getAccessToken().trim();
        if (!sessionToken) {
          throw new Error("Session is unavailable. Please sign in again.");
        }

        const protectPayload = new FormData();
        protectPayload.append("file", new File([blob], "advanced-fillable-form.pdf", { type: "application/pdf" }));
        protectPayload.append("password", exportPassword.trim());

        const protectResponse = await fetch(`${API_BASE_URL}/pdf/protect`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${sessionToken}`,
          },
          body: protectPayload,
        });

        if (!protectResponse.ok) {
          throw new Error(await parseApiError(protectResponse));
        }

        blob = await protectResponse.blob();
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "advanced-fillable-form.pdf";
      link.click();
      URL.revokeObjectURL(url);
      setStatus(
        `Exported ${fields.length} fields, ${lines.length} lines, and ${decorativeTexts.length} decorative text items${protectWithPassword ? " with password protection" : ""}.`
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Failed to export PDF");
    }
  }

  const activeSupportsOptions = activeField?.type === "radio" || activeField?.type === "select";
  const activeSupportsInputTextSize =
    activeField?.type === "text" ||
    activeField?.type === "password" ||
    activeField?.type === "textarea" ||
    activeField?.type === "number" ||
    activeField?.type === "email" ||
    activeField?.type === "tel" ||
    activeField?.type === "url" ||
    activeField?.type === "date" ||
    activeField?.type === "time" ||
    activeField?.type === "select" ||
    activeField?.type === "submit" ||
    activeField?.type === "reset";
  const hasMultipleSameTypeFields =
    !!activeField && fields.filter((field) => field.type === activeField.type).length > 1;
  const activeSemanticNote = activeField ? SEMANTIC_FIELD_NOTES[activeField.type] : undefined;

  return (
    <section className="grid gap-6 xl:grid-cols-[300px_1fr_320px]">
      <aside className="rounded-3xl border border-white/40 bg-white/75 p-5 shadow-soft backdrop-blur">
        <h3 className="font-display text-xl text-brand-900">Field Palette</h3>
        <p className="mt-1 text-xs text-brand-700">Click to add, drag to position, resize from corner, or draw ruler-aligned lines.</p>
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(Object.keys(FIELD_PRESETS) as FormFieldType[]).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => addField(type)}
              className="rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-left text-xs text-brand-800 hover:bg-brand-100"
            >
              <div className="font-semibold">+ {FIELD_PRESETS[type].label}</div>
              <div className="text-[11px] text-brand-600">
                {FIELD_PRESETS[type].width}x{FIELD_PRESETS[type].height}
              </div>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-brand-700">
          Note: `Email`, `URL`, `Number`, `Phone`, `Time`, `Date`, and `Password` are semantic AcroForm presets.
          Strict validation/masking depends on the PDF viewer (best support in Adobe Acrobat/Reader).
        </p>

        <div className="mt-3 rounded-2xl border border-brand-100 bg-brand-50 p-3">
          <button
            type="button"
            onClick={addDecorativeText}
            className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm text-brand-800 hover:bg-brand-50"
          >
            Add Decorative Text
          </button>
          <p className="mt-2 text-[11px] text-brand-700">Place stylized text, then drag and rotate it like a design element.</p>
        </div>

        <div className="mt-3 rounded-2xl border border-brand-100 bg-brand-50 p-3">
          <button
            type="button"
            onClick={() => {
              const next = !drawLineMode;
              setDrawLineMode(next);
              setActiveFieldId(null);
              setActiveLineId(null);
              setActiveTextId(null);
              setStatus(next ? "Line drawing enabled. Drag on canvas to draw." : "Line drawing disabled.");
            }}
            className={`w-full rounded-xl border px-3 py-2 text-sm ${
              drawLineMode
                ? "border-accent-500 bg-accent-50 text-accent-700"
                : "border-brand-200 bg-white text-brand-800 hover:bg-brand-50"
            }`}
          >
            {drawLineMode ? "Exit Draw Line Mode" : "Draw Line"}
          </button>
          <p className="mt-2 text-[11px] text-brand-700">When enabled, click-drag on the page to place straight divider lines.</p>
          {drawLineMode ? (
            <div className="mt-2 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setLineLockMode("free")}
                className={`rounded-lg border px-2 py-1 text-xs ${
                  lineLockMode === "free"
                    ? "border-accent-500 bg-accent-50 text-accent-700"
                    : "border-brand-200 bg-white text-brand-700"
                }`}
              >
                Free
              </button>
              <button
                type="button"
                onClick={() => setLineLockMode("horizontal")}
                className={`rounded-lg border px-2 py-1 text-xs ${
                  lineLockMode === "horizontal"
                    ? "border-accent-500 bg-accent-50 text-accent-700"
                    : "border-brand-200 bg-white text-brand-700"
                }`}
              >
                Horizontal
              </button>
              <button
                type="button"
                onClick={() => setLineLockMode("vertical")}
                className={`rounded-lg border px-2 py-1 text-xs ${
                  lineLockMode === "vertical"
                    ? "border-accent-500 bg-accent-50 text-accent-700"
                    : "border-brand-200 bg-white text-brand-700"
                }`}
              >
                Vertical
              </button>
            </div>
          ) : null}
          <p className="mt-2 text-[11px] text-brand-700">Hold Shift while drawing to angle-lock in 15° increments.</p>
        </div>

        <div className="mt-3 rounded-2xl border border-brand-100 bg-brand-50 p-3">
          <p className="text-sm font-medium text-brand-900">Distribution Tools</p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={distributeFieldsHorizontally}
              className="rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs text-brand-800 hover:bg-brand-50"
            >
              Equal horizontal spacing
            </button>
            <button
              type="button"
              onClick={distributeFieldsVertically}
              className="rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs text-brand-800 hover:bg-brand-50"
            >
              Equal vertical spacing
            </button>
          </div>
        </div>

        <div className="mt-5 space-y-3 rounded-2xl border border-brand-100 bg-brand-50 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-brand-900">Snap to grid</span>
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(event) => setSnapToGrid(event.target.checked)}
              className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
            />
          </div>
          <label className={PANEL_LABEL_CLASS}>
            Grid size
            <input
              type="number"
              min={2}
              max={64}
              value={gridSize}
              onChange={(event) => setGridSize(clamp(Number(event.target.value) || 8, 2, 64))}
              className={PANEL_INPUT_CLASS}
            />
          </label>
          <label className={PANEL_LABEL_CLASS}>
            Zoom: {zoom}%
            <input
              type="range"
              min={60}
              max={140}
              step={5}
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
              className="mt-1 w-full"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-brand-800">
            <input
              type="checkbox"
              checked={showRulers}
              onChange={(event) => setShowRulers(event.target.checked)}
              className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
            />
            Show rulers
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-brand-800">
            <input
              type="checkbox"
              checked={showAlignmentGuides}
              onChange={(event) => setShowAlignmentGuides(event.target.checked)}
              className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
            />
            Smart alignment guides
          </label>
        </div>

        <div className="mt-3 space-y-3 rounded-2xl border border-brand-100 bg-brand-50 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-brand-900">Watermark</span>
            <input
              type="checkbox"
              checked={watermarkEnabled}
              onChange={(event) => setWatermarkEnabled(event.target.checked)}
              className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
            />
          </div>
          {watermarkEnabled ? (
            <>
              <label className={PANEL_LABEL_CLASS}>
                Watermark text
                <input
                  value={watermarkText}
                  onChange={(event) => setWatermarkText(event.target.value)}
                  className={PANEL_INPUT_CLASS}
                  placeholder="CONFIDENTIAL"
                />
              </label>
              <label className={PANEL_LABEL_CLASS}>
                Opacity: {watermarkOpacity.toFixed(2)}
                <input
                  type="range"
                  min={0.05}
                  max={0.9}
                  step={0.01}
                  value={watermarkOpacity}
                  onChange={(event) => setWatermarkOpacity(Number(event.target.value))}
                  className="mt-1 w-full"
                />
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className={PANEL_LABEL_CLASS}>
                  Mode
                  <select
                    value={watermarkMode}
                    onChange={(event) => setWatermarkMode(event.target.value as "single" | "tiled")}
                    className={PANEL_INPUT_CLASS}
                  >
                    <option value="single">Single</option>
                    <option value="tiled">Tiled</option>
                  </select>
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Size
                  <input
                    type="number"
                    min={20}
                    max={220}
                    value={watermarkSize}
                    onChange={(event) => setWatermarkSize(clamp(Number(event.target.value) || 72, 20, 220))}
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Rotation
                  <input
                    type="number"
                    min={-89}
                    max={89}
                    value={watermarkRotation}
                    onChange={(event) =>
                      setWatermarkRotation(clamp(Number(event.target.value) || -35, -89, 89))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                {watermarkMode === "tiled" ? (
                  <>
                    <label className={PANEL_LABEL_CLASS}>
                      Tile gap X
                      <input
                        type="number"
                        min={120}
                        max={800}
                        value={watermarkGapX}
                        onChange={(event) =>
                          setWatermarkGapX(clamp(Number(event.target.value) || 300, 120, 800))
                        }
                        className={PANEL_INPUT_CLASS}
                      />
                    </label>
                    <label className={PANEL_LABEL_CLASS}>
                      Tile gap Y
                      <input
                        type="number"
                        min={100}
                        max={700}
                        value={watermarkGapY}
                        onChange={(event) =>
                          setWatermarkGapY(clamp(Number(event.target.value) || 220, 100, 700))
                        }
                        className={PANEL_INPUT_CLASS}
                      />
                    </label>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
        </div>

        <div className="mt-5 flex gap-2">
          <button
            onClick={exportPdf}
            type="button"
            className="flex-1 rounded-xl bg-accent-500 px-4 py-2 text-sm text-white hover:bg-accent-600"
          >
            Export PDF
          </button>
          <button
            type="button"
            onClick={() => {
              setFields([]);
              setLines([]);
              setDecorativeTexts([]);
              setLineDraft(null);
              setActiveFieldId(null);
              setActiveLineId(null);
              setActiveTextId(null);
            }}
            className="rounded-xl border border-brand-200 px-3 py-2 text-sm text-brand-800 hover:bg-brand-50"
          >
            Clear
          </button>
        </div>

        <div className="mt-3 space-y-2 rounded-2xl border border-brand-100 bg-brand-50 p-3">
          <label className="inline-flex items-center gap-2 text-xs text-brand-800">
            <input
              type="checkbox"
              checked={protectWithPassword}
              onChange={(event) => setProtectWithPassword(event.target.checked)}
              className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
            />
            Password protect exported PDF
          </label>
          {protectWithPassword ? (
            <label className={PANEL_LABEL_CLASS}>
              Export password
              <input
                type="password"
                value={exportPassword}
                onChange={(event) => setExportPassword(event.target.value)}
                placeholder="Minimum 4 characters"
                className={PANEL_INPUT_CLASS}
              />
            </label>
          ) : null}
        </div>

        <p className="mt-3 text-xs text-brand-700">{status}</p>
      </aside>

      <div className="rounded-3xl border border-white/40 bg-white/75 p-4 shadow-soft backdrop-blur">
        <div className="overflow-auto rounded-2xl border border-brand-100 bg-brand-50 p-4">
          <div
            className="relative"
            style={{
              width: BOARD_WIDTH * scale + rulerSize,
              height: BOARD_HEIGHT * scale + rulerSize
            }}
          >
            {showRulers ? (
              <>
                <div
                  className="absolute left-0 top-0 z-20 border border-brand-200 bg-white/95"
                  style={{ width: rulerSize, height: rulerSize }}
                />
                <div
                  className="absolute top-0 z-10 overflow-hidden border border-brand-200 bg-white/95"
                  style={{ left: rulerSize, width: BOARD_WIDTH * scale, height: rulerSize }}
                >
                  {Array.from({ length: Math.floor(BOARD_WIDTH / 50) + 1 }).map((_, index) => {
                    const x = index * 50 * scale;
                    return (
                      <div key={`ruler-x-${index}`} className="absolute top-0" style={{ left: x }}>
                        <div className="h-3 border-l border-brand-300" />
                        <span className="ml-1 text-[9px] text-brand-700">{index * 50}</span>
                      </div>
                    );
                  })}
                </div>
                <div
                  className="absolute left-0 z-10 overflow-hidden border border-brand-200 bg-white/95"
                  style={{ top: rulerSize, width: rulerSize, height: BOARD_HEIGHT * scale }}
                >
                  {Array.from({ length: Math.floor(BOARD_HEIGHT / 50) + 1 }).map((_, index) => {
                    const y = index * 50 * scale;
                    return (
                      <div key={`ruler-y-${index}`} className="absolute left-0" style={{ top: y }}>
                        <div className="w-3 border-t border-brand-300" />
                        <span className="ml-0.5 text-[9px] text-brand-700">{index * 50}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : null}

          <div
            ref={boardRef}
            className="relative origin-top-left rounded-2xl border border-brand-200 bg-white shadow-sm"
            style={{
              position: "absolute",
              left: rulerSize,
              top: rulerSize,
              width: BOARD_WIDTH * scale,
              height: BOARD_HEIGHT * scale,
              backgroundImage:
                "linear-gradient(to right, rgba(56,127,245,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,127,245,0.08) 1px, transparent 1px)",
              backgroundSize: `${Math.max(4, gridSize * scale)}px ${Math.max(4, gridSize * scale)}px`,
              cursor: drawLineMode ? "crosshair" : "default"
            }}
            onMouseDown={(event) => {
              if (drawLineMode) {
                beginLineDraft(event);
                return;
              }
              setActiveFieldId(null);
              setActiveLineId(null);
              setActiveTextId(null);
            }}
            onMouseMove={moveLineDraft}
            onMouseUp={finishLineDraft}
            onMouseLeave={finishLineDraft}
          >
            {lines.map((line) => {
              const dx = (line.x2 - line.x1) * scale;
              const dy = (line.y2 - line.y1) * scale;
              const length = Math.hypot(dx, dy);
              const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
              const active = activeLineId === line.id;
              const midpointX = ((line.x1 + line.x2) / 2) * scale;
              const midpointY = ((line.y1 + line.y2) / 2) * scale;
              const rotateHandleOffset = Math.max(22, line.width * scale + 18);

              return (
                <div key={line.id}>
                  <div
                    className="absolute"
                    style={{
                      left: line.x1 * scale,
                      top: line.y1 * scale,
                      width: length,
                      height: Math.max(10, line.width * scale + 8),
                      transform: `translateY(-50%) rotate(${angle}deg)`,
                      transformOrigin: "left center",
                      cursor: "move",
                      zIndex: 6,
                    }}
                    onMouseDown={(event) => beginLineDrag(event, line.id)}
                    title="Line"
                  >
                    {line.style === "double" ? (
                      <>
                        <div
                          className={`absolute left-0 top-1/2 w-full -translate-y-[calc(50%+2px)] ${active ? "ring-1 ring-accent-300" : ""}`}
                          style={{ borderTop: `${Math.max(1, line.width * scale * 0.65)}px solid ${line.color}` }}
                        />
                        <div
                          className={`absolute left-0 top-1/2 w-full -translate-y-[calc(50%-2px)] ${active ? "ring-1 ring-accent-300" : ""}`}
                          style={{ borderTop: `${Math.max(1, line.width * scale * 0.65)}px solid ${line.color}` }}
                        />
                      </>
                    ) : (
                      <div
                        className={`absolute left-0 top-1/2 w-full -translate-y-1/2 ${active ? "ring-1 ring-accent-300" : ""}`}
                        style={getLineBorderStyle(line, scale)}
                      />
                    )}
                  </div>

                  {active ? (
                    <>
                      <button
                        type="button"
                        onMouseDown={(event) => beginLineRotate(event, line.id)}
                        className="absolute z-20 h-3 w-3 rounded-full border border-accent-500 bg-white"
                        style={{
                          left: midpointX - 6,
                          top: midpointY - rotateHandleOffset,
                          cursor: "grab",
                        }}
                        title="Rotate line around axis"
                      />
                      <div
                        className="pointer-events-none absolute z-10 border-t border-dashed border-accent-300"
                        style={{
                          left: midpointX,
                          top: midpointY,
                          width: 1,
                          height: rotateHandleOffset,
                          transform: "translateY(-100%)",
                        }}
                      />
                    </>
                  ) : null}
                </div>
              );
            })}

            {decorativeTexts.map((item) => {
              const isActive = activeTextId === item.id;
              const fontFamilyClass =
                item.fontFamily === "times"
                  ? "font-serif"
                  : item.fontFamily === "courier"
                    ? "font-mono"
                    : "font-sans";
              return (
                <div
                  key={item.id}
                  className={`absolute select-none whitespace-nowrap rounded px-1 ${fontFamilyClass} ${isActive ? "ring-2 ring-accent-200" : ""}`}
                  style={{
                    left: item.x * scale,
                    top: item.y * scale,
                    color: item.color,
                    fontSize: `${clamp(item.fontSize * scale, 8, 220)}px`,
                    fontStyle: item.fontStyle,
                    fontWeight: item.fontWeight,
                    transform: `translateY(-100%) rotate(${item.rotation}deg)`,
                    transformOrigin: "left bottom",
                    cursor: "move",
                    zIndex: 8,
                    backgroundColor: isActive ? "rgba(56,127,245,0.08)" : "transparent",
                  }}
                  onMouseDown={(event) => beginTextDrag(event, item.id)}
                  title="Decorative text"
                >
                  {item.text || "Decorative Text"}
                </div>
              );
            })}

            {lineDraft ? (
              <div
                className="absolute"
                style={{
                  left: lineDraft.x1 * scale,
                  top: lineDraft.y1 * scale,
                  width: Math.hypot((lineDraft.x2 - lineDraft.x1) * scale, (lineDraft.y2 - lineDraft.y1) * scale),
                  height: Math.max(10, lineDraft.width * scale + 8),
                  transform: `translateY(-50%) rotate(${(Math.atan2((lineDraft.y2 - lineDraft.y1) * scale, (lineDraft.x2 - lineDraft.x1) * scale) * 180) / Math.PI}deg)`,
                  transformOrigin: "left center",
                  pointerEvents: "none",
                  zIndex: 7,
                }}
              >
                <div
                  className="absolute left-0 top-1/2 w-full -translate-y-1/2"
                  style={{ borderTop: `${Math.max(1, lineDraft.width * scale)}px dashed ${lineDraft.color}` }}
                />
              </div>
            ) : null}

            {guideX !== null ? (
              <div
                className="pointer-events-none absolute top-0 z-30 h-full border-l border-accent-500/80"
                style={{ left: guideX * scale }}
              />
            ) : null}
            {guideY !== null ? (
              <div
                className="pointer-events-none absolute left-0 z-30 w-full border-t border-accent-500/80"
                style={{ top: guideY * scale }}
              />
            ) : null}

            {fields.map((field) => {
              const isActive = activeFieldId === field.id;
              const left = field.x * scale;
              const top = field.y * scale;
              const width = field.width * scale;
              const height = field.height * scale;
              const labelStyle = getPreviewLabelStyle(field, left, top, width, height, scale);
              const labelText = `${field.label}${field.required ? " *" : ""}`;
              const previewLabelStyle = labelStyle
                ? {
                    ...labelStyle,
                    fontSize: `${clamp(field.labelFontSize * scale, 8, 40)}px`
                  }
                : null;
              const inputLikeClass =
                "h-full w-full px-2 text-[11px]";
              const previewFieldStyle: CSSProperties = {
                borderStyle: "solid",
                borderWidth: Math.max(0, field.borderWidth * scale),
                borderColor: field.borderColor,
                backgroundColor: field.backgroundColor,
                color: field.textColor,
                fontSize: `${clamp(field.inputFontSize * scale, 8, 40)}px`
              };
              let previewBody: ReactNode;

              if (field.type === "checkbox") {
                previewBody = (
                  <div className="flex h-full items-center justify-center">
                    <span
                      className="inline-block h-4 w-4"
                      style={{
                        borderStyle: "solid",
                        borderWidth: Math.max(0.5, field.borderWidth * scale),
                        borderColor: field.borderColor,
                        backgroundColor: field.backgroundColor
                      }}
                    />
                  </div>
                );
              } else if (field.type === "radio") {
                const options = field.options.length ? field.options.slice(0, 3) : defaultOptions("radio");
                previewBody = (
                  <div className="flex h-full flex-col justify-center gap-1 px-2 py-1 text-brand-700" style={previewFieldStyle}>
                    {options.map((option) => (
                      <div key={option.id} className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-3 w-3 rounded-full"
                          style={{
                            borderStyle: "solid",
                            borderWidth: Math.max(0.5, field.borderWidth * scale),
                            borderColor: field.borderColor,
                            backgroundColor: field.backgroundColor
                          }}
                        />
                        <span className="truncate">{option.label}</span>
                      </div>
                    ))}
                  </div>
                );
              } else if (field.type === "select") {
                previewBody = (
                  <div className={`${inputLikeClass} flex items-center justify-between`} style={previewFieldStyle}>
                    <span className="truncate opacity-80">{field.placeholder || "Select..."}</span>
                    <span>▾</span>
                  </div>
                );
              } else if (field.type === "textarea") {
                previewBody = (
                  <div className={`${inputLikeClass} py-1`} style={previewFieldStyle}>
                    <span className="opacity-80">{field.placeholder || "Type here"}</span>
                  </div>
                );
              } else if (field.type === "signature") {
                previewBody = (
                  <div
                    className="flex h-full items-center justify-center border-dashed px-2 text-[11px]"
                    style={{
                      ...previewFieldStyle,
                      borderStyle: "dashed"
                    }}
                  >
                    Sign here
                  </div>
                );
              } else if (field.type === "image") {
                previewBody = field.defaultValue ? (
                  <img
                    src={field.defaultValue}
                    alt={field.label}
                    className="h-full w-full object-cover"
                    style={previewFieldStyle}
                  />
                ) : (
                  <div
                    className="flex h-full items-center justify-center border-dashed px-2 text-[11px]"
                    style={{
                      ...previewFieldStyle,
                      borderStyle: "dashed"
                    }}
                  >
                    Image
                  </div>
                );
              } else if (field.type === "submit" || field.type === "reset") {
                previewBody = (
                  <div className="flex h-full items-center justify-center px-2 text-[11px] font-medium" style={previewFieldStyle}>
                    {(field.defaultValue || field.label || (field.type === "submit" ? "Submit" : "Reset")).trim() ||
                      (field.type === "submit" ? "Submit" : "Reset")}
                  </div>
                );
              } else if (field.type === "password") {
                previewBody = (
                  <div className={`${inputLikeClass} flex items-center`} style={previewFieldStyle}>
                    <span className="tracking-[2px] opacity-80">••••••••</span>
                  </div>
                );
              } else {
                previewBody = (
                  <div className={`${inputLikeClass} flex items-center`} style={previewFieldStyle}>
                    <span className="truncate opacity-80">{field.placeholder || "Type here"}</span>
                  </div>
                );
              }
              return (
                <div key={field.id}>
                  {labelStyle ? (
                    <div className={PREVIEW_LABEL_CLASS} style={previewLabelStyle || undefined}>
                      {labelText}
                    </div>
                  ) : null}
                  <div
                    onMouseDown={(event) => {
                      if (drawLineMode) {
                        return;
                      }
                      event.stopPropagation();
                      beginDrag(event, field.id);
                    }}
                    className={`absolute cursor-move rounded-md border bg-white/95 p-1 text-xs shadow-sm ${
                      isActive ? "border-accent-500 ring-2 ring-accent-200" : "border-brand-300"
                    }`}
                    style={{ left, top, width, height }}
                    title={`${field.label} (${field.type})`}
                  >
                    <div className="relative h-full w-full">
                      <div className="h-full w-full">{previewBody}</div>
                      <button
                        type="button"
                        onMouseDown={(event) => beginResize(event, field.id)}
                        className="absolute bottom-0 right-0 h-3 w-3 shrink-0 cursor-se-resize rounded-sm border border-brand-300 bg-brand-100"
                        title="Resize"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
            {!fields.length && !lines.length && !decorativeTexts.length ? (
              <p className="absolute left-6 top-6 rounded-xl bg-white/95 px-3 py-2 text-sm text-brand-800">
                Add fields from the palette. Drag, resize, then configure in the right panel.
              </p>
            ) : null}
          </div>
          </div>
        </div>
      </div>

      <aside className="rounded-3xl border border-white/40 bg-white/75 p-5 shadow-soft backdrop-blur">
        <h3 className="font-display text-xl text-brand-900">Element Settings</h3>
        {activeField ? (
          <div className="mt-3 space-y-3 text-sm">
            <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3">
              <p className="text-xs uppercase tracking-wide text-brand-700">Core</p>
              <label className={`mt-2 ${PANEL_LABEL_CLASS}`}>
                Label
                <input
                  value={activeField.label}
                  onChange={(event) => updateNameFromLabel(event.target.value)}
                  className={PANEL_INPUT_CLASS}
                />
              </label>
              <label className={`mt-2 ${PANEL_LABEL_CLASS}`}>
                Field name
                <input
                  value={activeField.name}
                  onChange={(event) => {
                    const nextName = slugify(event.target.value);
                    updateActive({ name: nextName });
                  }}
                  className={PANEL_INPUT_CLASS}
                />
              </label>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className={PANEL_LABEL_CLASS}>
                  X
                  <input
                    type="number"
                    value={Math.round(activeField.x)}
                    onChange={(event) =>
                      updateActive({
                        x: clamp(Number(event.target.value) || 0, 0, BOARD_WIDTH - activeField.width)
                      })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Y
                  <input
                    type="number"
                    value={Math.round(activeField.y)}
                    onChange={(event) =>
                      updateActive({
                        y: clamp(Number(event.target.value) || 0, 0, BOARD_HEIGHT - activeField.height)
                      })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Width
                  <input
                    type="number"
                    value={Math.round(activeField.width)}
                    onChange={(event) =>
                      updateActive({
                        width: clamp(Number(event.target.value) || 40, 20, BOARD_WIDTH - activeField.x)
                      })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Height
                  <input
                    type="number"
                    value={Math.round(activeField.height)}
                    onChange={(event) =>
                      updateActive({
                        height: clamp(Number(event.target.value) || 24, 20, BOARD_HEIGHT - activeField.y)
                      })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3">
              <p className="text-xs uppercase tracking-wide text-brand-700">Behavior</p>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="inline-flex items-center gap-2 text-xs text-brand-800">
                  <input
                    type="checkbox"
                    checked={activeField.required}
                    onChange={(event) => updateActive({ required: event.target.checked })}
                    className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
                  />
                  Required
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-brand-800">
                  <input
                    type="checkbox"
                    checked={activeField.readOnly}
                    onChange={(event) => updateActive({ readOnly: event.target.checked })}
                    className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
                  />
                  Read only
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-brand-800">
                  <input
                    type="checkbox"
                    checked={activeField.showLabel}
                    onChange={(event) => updateActive({ showLabel: event.target.checked })}
                    className="h-4 w-4 rounded border-brand-300 text-accent-500 focus:ring-accent-200"
                  />
                  Show label
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Label pos
                  <select
                    value={activeField.labelPosition}
                    onChange={(event) =>
                      updateActive({ labelPosition: event.target.value as FormField["labelPosition"] })
                    }
                    className={PANEL_INPUT_CLASS}
                  >
                    <option value="top">Top</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                    <option value="bottom">Bottom</option>
                    <option value="none">None</option>
                  </select>
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Label gap
                  <input
                    type="number"
                    value={activeField.labelGap}
                    onChange={(event) =>
                      updateActive({ labelGap: clamp(Number(event.target.value) || 0, 0, 200) })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Label offset X
                  <input
                    type="number"
                    value={activeField.labelOffsetX}
                    onChange={(event) =>
                      updateActive({ labelOffsetX: clamp(Number(event.target.value) || 0, -500, 500) })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Label offset Y
                  <input
                    type="number"
                    value={activeField.labelOffsetY}
                    onChange={(event) =>
                      updateActive({ labelOffsetY: clamp(Number(event.target.value) || 0, -500, 500) })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Label text size
                  <input
                    type="number"
                    value={activeField.labelFontSize}
                    onChange={(event) =>
                      updateActive({ labelFontSize: clamp(Number(event.target.value) || 11, 8, 32) })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                {activeSupportsInputTextSize ? (
                  <label className={PANEL_LABEL_CLASS}>
                    Input text size
                    <input
                      type="number"
                      value={activeField.inputFontSize}
                      onChange={(event) =>
                        updateActive({ inputFontSize: clamp(Number(event.target.value) || 11, 8, 32) })
                      }
                      className={PANEL_INPUT_CLASS}
                    />
                  </label>
                ) : null}
                {hasMultipleSameTypeFields ? (
                  <button
                    type="button"
                    onClick={applyActiveTextSizesToSameType}
                    className="rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs font-medium text-brand-800 hover:bg-brand-50"
                  >
                    Apply text sizes to all {FIELD_PRESETS[activeField.type].label} fields
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={applyActiveLabelStyleToSupportedFields}
                  className="rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs font-medium text-brand-800 hover:bg-brand-50"
                >
                  Apply label styling to all supported fields
                </button>
                <label className={PANEL_LABEL_CLASS}>
                  Max length
                  <input
                    type="number"
                    value={activeField.maxLength ?? ""}
                    disabled={activeField.type === "submit" || activeField.type === "reset"}
                    onChange={(event) =>
                      updateActive({
                        maxLength:
                          event.target.value.trim() === ""
                            ? undefined
                            : clamp(Number(event.target.value) || 1, 1, 2000)
                      })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
              </div>
              {activeField.type !== "submit" && activeField.type !== "reset" ? (
                <label className={`mt-2 ${PANEL_LABEL_CLASS}`}>
                  Placeholder
                  <input
                    value={activeField.placeholder ?? ""}
                    onChange={(event) => updateActive({ placeholder: event.target.value })}
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
              ) : null}
              <label className={`mt-2 ${PANEL_LABEL_CLASS}`}>
                {activeField.type === "submit" || activeField.type === "reset" ? "Button text" : "Default value"}
                <input
                  value={activeField.defaultValue ?? ""}
                  onChange={(event) => updateActive({ defaultValue: event.target.value })}
                  className={PANEL_INPUT_CLASS}
                />
              </label>
              {activeField.type === "date" ? (
                <p className="mt-1 text-[11px] text-brand-600">
                  Date fields are exported with AcroForm date-format scripts (yyyy-mm-dd). Native date picker UI depends on the PDF viewer.
                </p>
              ) : null}
              {activeSemanticNote ? (
                <p className="mt-1 text-[11px] text-brand-600">{activeSemanticNote}</p>
              ) : null}

              {activeField.type === "submit" ? (
                <div className="mt-2 space-y-1">
                  <label className={PANEL_LABEL_CLASS}>
                    Webhook URL
                    <input
                      type="url"
                      value={activeField.webhookUrl ?? ""}
                      onChange={(event) => updateActive({ webhookUrl: event.target.value })}
                      className={PANEL_INPUT_CLASS}
                      placeholder="https://example.com/webhook"
                    />
                  </label>
                  <p className="text-[11px] text-brand-600">
                    Submit button behavior depends on the PDF viewer. Browser-native viewers may ignore SubmitForm
                    actions.
                  </p>
                </div>
              ) : null}

              {activeField.type === "image" ? (
                <div className="mt-2 rounded-lg border border-brand-200 bg-white p-2">
                  <p className="text-[11px] text-brand-700">Upload image (PNG/JPG/WebP)</p>
                  <input
                    type="file"
                    accept="image/*"
                    className="mt-1 w-full text-xs text-brand-700 file:mr-2 file:rounded-md file:border-0 file:bg-brand-100 file:px-2 file:py-1 file:text-xs file:font-medium file:text-brand-800 hover:file:bg-brand-200"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      try {
                        const dataUrl = await readFileAsDataUrl(file);
                        updateActive({ defaultValue: dataUrl });
                        setStatus(`Loaded image: ${file.name}`);
                      } catch (error) {
                        setStatus(error instanceof Error ? error.message : "Failed to load image");
                      } finally {
                        event.currentTarget.value = "";
                      }
                    }}
                  />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="text-[11px] text-brand-600">You can also paste an image URL above.</p>
                    <button
                      type="button"
                      className="rounded-md border border-brand-200 px-2 py-1 text-xs text-brand-800 hover:bg-brand-50"
                      onClick={() => updateActive({ defaultValue: "" })}
                    >
                      Clear image
                    </button>
                  </div>
                </div>
              ) : null}

            </div>

            <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3">
              <p className="text-xs uppercase tracking-wide text-brand-700">Style</p>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className={PANEL_LABEL_CLASS}>
                  Border width
                  <input
                    type="number"
                    min={0}
                    max={8}
                    step={0.5}
                    value={activeField.borderWidth}
                    onChange={(event) =>
                      updateActive({ borderWidth: clamp(Number(event.target.value) || 0, 0, 8) })
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Border color
                  <input
                    type="color"
                    value={normalizeHexColor(activeField.borderColor, "#9AA9C7")}
                    onChange={(event) => updateActive({ borderColor: event.target.value })}
                    className={`${PANEL_INPUT_CLASS} h-9 p-1`}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Fill color
                  <input
                    type="color"
                    value={normalizeHexColor(activeField.backgroundColor, "#FFFFFF")}
                    onChange={(event) => updateActive({ backgroundColor: event.target.value })}
                    className={`${PANEL_INPUT_CLASS} h-9 p-1`}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Text color
                  <input
                    type="color"
                    value={normalizeHexColor(activeField.textColor, "#1F2F4D")}
                    onChange={(event) => updateActive({ textColor: event.target.value })}
                    className={`${PANEL_INPUT_CLASS} h-9 p-1`}
                  />
                </label>
              </div>
              <p className="mt-2 text-[11px] text-brand-600">
                Exported PDF fields apply border, fill, and text colors.
              </p>
              <button
                type="button"
                onClick={applyActiveStyleToSameType}
                className="mt-2 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs font-medium text-brand-800 hover:bg-brand-50"
              >
                Apply style to all {FIELD_PRESETS[activeField.type].label} fields
              </button>
            </div>

            {activeSupportsOptions ? (
              <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3">
                <p className="text-xs uppercase tracking-wide text-brand-700">Options</p>
                <p className="mt-1 text-[11px] text-brand-600">One per line. Format: label|value</p>
                <p className="mt-1 text-[11px] text-brand-600">Dropdown displays label while exported/submitted value stays mapped to value.</p>
                <textarea
                  rows={6}
                  value={optionsDraft}
                  onChange={(event) => {
                    setOptionsDraft(event.target.value);
                    setOptionsDirty(true);
                  }}
                  onBlur={() => {
                    if (optionsDirty) {
                      commitOptionsDraft(optionsDraft);
                    }
                  }}
                  className={`${PANEL_INPUT_CLASS} text-xs`}
                />
                <div className="mt-2 flex items-center justify-between gap-2">
                  <p className="text-[11px] text-brand-600">
                    Use Enter for new lines. Changes apply on blur or button click.
                  </p>
                  <button
                    type="button"
                    onClick={() => commitOptionsDraft(optionsDraft)}
                    disabled={!optionsDirty}
                    className="rounded-lg border border-brand-200 bg-white px-2 py-1 text-xs text-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>
              </div>
            ) : null}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => duplicateField(activeField.id)}
                className="flex-1 rounded-xl border border-brand-200 px-3 py-2 text-sm text-brand-800 hover:bg-brand-50"
              >
                Duplicate
              </button>
              <button
                type="button"
                onClick={() => removeField(activeField.id)}
                className="flex-1 rounded-xl bg-rose-500 px-3 py-2 text-sm text-white hover:bg-rose-600"
              >
                Delete
              </button>
            </div>
          </div>
        ) : activeLine ? (
          <div className="mt-3 space-y-3 text-sm">
            <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3">
              <p className="text-xs uppercase tracking-wide text-brand-700">Line</p>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className={PANEL_LABEL_CLASS}>
                  X1
                  <input
                    type="number"
                    value={Math.round(activeLine.x1)}
                    onChange={(event) =>
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        x1: clamp(Number(event.target.value) || 0, 0, BOARD_WIDTH),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Y1
                  <input
                    type="number"
                    value={Math.round(activeLine.y1)}
                    onChange={(event) =>
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        y1: clamp(Number(event.target.value) || 0, 0, BOARD_HEIGHT),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  X2
                  <input
                    type="number"
                    value={Math.round(activeLine.x2)}
                    onChange={(event) =>
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        x2: clamp(Number(event.target.value) || 0, 0, BOARD_WIDTH),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Y2
                  <input
                    type="number"
                    value={Math.round(activeLine.y2)}
                    onChange={(event) =>
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        y2: clamp(Number(event.target.value) || 0, 0, BOARD_HEIGHT),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Stroke width
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={activeLine.width}
                    onChange={(event) =>
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        width: clamp(Number(event.target.value) || 1, 1, 20),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Style
                  <select
                    value={activeLine.style}
                    onChange={(event) =>
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        style: event.target.value as CanvasLine["style"],
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  >
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="dotted">Dotted</option>
                    <option value="double">Double</option>
                  </select>
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Color
                  <input
                    type="color"
                    value={normalizeHexColor(activeLine.color, "#1F2F4D")}
                    onChange={(event) =>
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        color: event.target.value,
                      }))
                    }
                    className={`${PANEL_INPUT_CLASS} h-9 p-1`}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Move X
                  <input
                    type="number"
                    value={Math.round((activeLine.x1 + activeLine.x2) / 2)}
                    onChange={(event) => {
                      const nextCenterX = clamp(Number(event.target.value) || 0, 0, BOARD_WIDTH);
                      const center = lineMidpoint(activeLine);
                      const dx = nextCenterX - center.x;
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        x1: clamp(line.x1 + dx, 0, BOARD_WIDTH),
                        x2: clamp(line.x2 + dx, 0, BOARD_WIDTH),
                      }));
                    }}
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Move Y
                  <input
                    type="number"
                    value={Math.round((activeLine.y1 + activeLine.y2) / 2)}
                    onChange={(event) => {
                      const nextCenterY = clamp(Number(event.target.value) || 0, 0, BOARD_HEIGHT);
                      const center = lineMidpoint(activeLine);
                      const dy = nextCenterY - center.y;
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        y1: clamp(line.y1 + dy, 0, BOARD_HEIGHT),
                        y2: clamp(line.y2 + dy, 0, BOARD_HEIGHT),
                      }));
                    }}
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Rotate (°)
                  <input
                    type="number"
                    min={-180}
                    max={180}
                    value={Math.round(lineAngleDegrees(activeLine))}
                    onChange={(event) => {
                      const nextAngle = (clamp(Number(event.target.value) || 0, -180, 180) * Math.PI) / 180;
                      const center = lineMidpoint(activeLine);
                      const half = lineLength(activeLine) / 2;
                      updateLine(activeLine.id, (line) => ({
                        ...line,
                        x1: clamp(center.x - Math.cos(nextAngle) * half, 0, BOARD_WIDTH),
                        y1: clamp(center.y - Math.sin(nextAngle) * half, 0, BOARD_HEIGHT),
                        x2: clamp(center.x + Math.cos(nextAngle) * half, 0, BOARD_WIDTH),
                        y2: clamp(center.y + Math.sin(nextAngle) * half, 0, BOARD_HEIGHT),
                      }));
                    }}
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
              </div>
            </div>
            <button
              type="button"
              onClick={() => removeLine(activeLine.id)}
              className="w-full rounded-xl bg-rose-500 px-3 py-2 text-sm text-white hover:bg-rose-600"
            >
              Delete line
            </button>
          </div>
        ) : activeText ? (
          <div className="mt-3 space-y-3 text-sm">
            <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3">
              <p className="text-xs uppercase tracking-wide text-brand-700">Decorative Text</p>
              <label className={`mt-2 ${PANEL_LABEL_CLASS}`}>
                Text
                <input
                  value={activeText.text}
                  onChange={(event) =>
                    updateDecorativeText(activeText.id, (item) => ({
                      ...item,
                      text: event.target.value,
                    }))
                  }
                  className={PANEL_INPUT_CLASS}
                />
              </label>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className={PANEL_LABEL_CLASS}>
                  X
                  <input
                    type="number"
                    value={Math.round(activeText.x)}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        x: clamp(Number(event.target.value) || 0, 0, BOARD_WIDTH),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Y
                  <input
                    type="number"
                    value={Math.round(activeText.y)}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        y: clamp(Number(event.target.value) || 0, 0, BOARD_HEIGHT),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Size
                  <input
                    type="number"
                    min={8}
                    max={180}
                    value={activeText.fontSize}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        fontSize: clamp(Number(event.target.value) || 28, 8, 180),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Rotation
                  <input
                    type="number"
                    min={-180}
                    max={180}
                    value={activeText.rotation}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        rotation: clamp(Number(event.target.value) || 0, -180, 180),
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  />
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Font family
                  <select
                    value={activeText.fontFamily}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        fontFamily: event.target.value as DecorativeText["fontFamily"],
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  >
                    <option value="helvetica">Helvetica</option>
                    <option value="times">Times</option>
                    <option value="courier">Courier</option>
                  </select>
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Weight
                  <select
                    value={activeText.fontWeight}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        fontWeight: event.target.value as DecorativeText["fontWeight"],
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  >
                    <option value="normal">Normal</option>
                    <option value="bold">Bold</option>
                  </select>
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Style
                  <select
                    value={activeText.fontStyle}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        fontStyle: event.target.value as DecorativeText["fontStyle"],
                      }))
                    }
                    className={PANEL_INPUT_CLASS}
                  >
                    <option value="normal">Normal</option>
                    <option value="italic">Italic</option>
                  </select>
                </label>
                <label className={PANEL_LABEL_CLASS}>
                  Color
                  <input
                    type="color"
                    value={normalizeHexColor(activeText.color, "#1F2F4D")}
                    onChange={(event) =>
                      updateDecorativeText(activeText.id, (item) => ({
                        ...item,
                        color: event.target.value,
                      }))
                    }
                    className={`${PANEL_INPUT_CLASS} h-9 p-1`}
                  />
                </label>
              </div>
            </div>
            <button
              type="button"
              onClick={() => removeDecorativeText(activeText.id)}
              className="w-full rounded-xl bg-rose-500 px-3 py-2 text-sm text-white hover:bg-rose-600"
            >
              Delete decorative text
            </button>
          </div>
        ) : (
          <p className="mt-3 text-sm text-brand-700">Select a field, line, or decorative text element to edit properties and alignment.</p>
        )}
      </aside>
    </section>
  );
}
