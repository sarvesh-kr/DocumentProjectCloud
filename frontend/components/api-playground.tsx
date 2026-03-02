"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

import { API_BASE_URL, getSafeErrorMessage, parseApiError } from "@/lib/api";

type HttpMethod = "get" | "post" | "put" | "patch" | "delete" | "options" | "head";

type OpenApiSchema = {
  type?: string;
  format?: string;
  enum?: unknown[];
  default?: unknown;
  example?: unknown;
  minimum?: number;
  maximum?: number;
  items?: OpenApiSchema | OpenApiSchema[];
  properties?: Record<string, OpenApiSchema>;
  oneOf?: OpenApiSchema[];
  anyOf?: OpenApiSchema[];
  allOf?: OpenApiSchema[];
  $ref?: string;
};

type OpenApiParameter = {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required?: boolean;
  schema?: OpenApiSchema;
  example?: unknown;
  $ref?: string;
};

type OpenApiOperation = {
  summary?: string;
  operationId?: string;
  parameters?: OpenApiParameter[];
  requestBody?: {
    content?: Record<string, { schema?: OpenApiSchema }>;
  };
  security?: Array<Record<string, string[]>>;
};

type OpenApiSpec = {
  paths?: Record<string, Partial<Record<HttpMethod, OpenApiOperation>>>;
  components?: {
    schemas?: Record<string, OpenApiSchema>;
    parameters?: Record<string, OpenApiParameter>;
  };
  security?: Array<Record<string, string[]>>;
};

type ApiOperationOption = {
  id: string;
  label: string;
  method: HttpMethod;
  path: string;
  summary: string;
  parameters: OpenApiParameter[];
  requestBody?: OpenApiOperation["requestBody"];
  security?: OpenApiOperation["security"];
};

const HTTP_METHODS: HttpMethod[] = ["get", "post", "put", "patch", "delete", "options", "head"];

function getApiOrigin() {
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    return "http://localhost:8000";
  }
}

function openApiUrl() {
  return `${getApiOrigin()}/openapi.json`;
}

function hasPayload(method: HttpMethod): boolean {
  return method !== "get" && method !== "head";
}

function toDownloadUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}

function inferDownloadFileName(response: Response): string {
  const disposition = response.headers.get("content-disposition") || "";
  const fileNameMatch = disposition.match(/filename\*?=(?:UTF-8''|\")?([^;\"]+)/i);
  if (fileNameMatch?.[1]) {
    return decodeURIComponent(fileNameMatch[1].replace(/\"/g, "").trim());
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("application/pdf")) return "playground-output.pdf";
  if (contentType.includes("application/json")) return "playground-output.json";
  if (contentType.includes("text/plain")) return "playground-output.txt";
  return "playground-output.bin";
}

function resolveSchemaRef(spec: OpenApiSpec, schema?: OpenApiSchema): OpenApiSchema | undefined {
  if (!schema) return undefined;
  if (!schema.$ref) return schema;
  const parts = schema.$ref.split("/");
  const key = parts[parts.length - 1];
  return spec.components?.schemas?.[key] || schema;
}

function resolveParameterRef(spec: OpenApiSpec, parameter: OpenApiParameter): OpenApiParameter {
  if (!parameter.$ref) return parameter;
  const parts = parameter.$ref.split("/");
  const key = parts[parts.length - 1];
  return spec.components?.parameters?.[key] || parameter;
}

function sampleFromSchema(spec: OpenApiSpec, schema?: OpenApiSchema): unknown {
  const resolved = resolveSchemaRef(spec, schema);
  if (!resolved) return "";

  if (resolved.example !== undefined) return resolved.example;
  if (resolved.default !== undefined) return resolved.default;
  if (resolved.enum?.length) return resolved.enum[0];

  if (resolved.oneOf?.length) return sampleFromSchema(spec, resolved.oneOf[0]);
  if (resolved.anyOf?.length) return sampleFromSchema(spec, resolved.anyOf[0]);

  if (resolved.allOf?.length) {
    const merged = resolved.allOf.reduce<Record<string, unknown>>((acc, part) => {
      const value = sampleFromSchema(spec, part);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return { ...acc, ...(value as Record<string, unknown>) };
      }
      return acc;
    }, {});
    return merged;
  }

  if (resolved.type === "object" || resolved.properties) {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(resolved.properties || {})) {
      output[key] = sampleFromSchema(spec, child);
    }
    return output;
  }

  if (resolved.type === "array") {
    if (Array.isArray(resolved.items)) {
      return [sampleFromSchema(spec, resolved.items[0])];
    }
    return [sampleFromSchema(spec, resolved.items)];
  }

  if (resolved.type === "integer" || resolved.type === "number") {
    if (typeof resolved.minimum === "number") return resolved.minimum;
    return 1;
  }
  if (resolved.type === "boolean") return true;

  if (resolved.format === "email") return "user@example.com";
  if (resolved.format === "uri" || resolved.format === "url") return "https://example.com";
  if (resolved.format === "date") return "2026-01-01";
  if (resolved.format === "date-time") return "2026-01-01T00:00:00Z";
  if (resolved.format === "binary") return "<attach-file>";

  return "sample-value";
}

function prettify(value: unknown) {
  return JSON.stringify(value, null, 2);
}

function parseJsonObject(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Expected a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function buildAbsoluteUrl(path: string): string {
  const origin = getApiOrigin();
  if (path.startsWith("/api/v1")) {
    return `${origin}${path}`;
  }
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

function shellEscape(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function authSchemeLabel(schemeName: string): string {
  if (schemeName === "HTTPBearer") return "Bearer token";
  if (schemeName === "APIKeyHeader") return "X-API-Key";
  return schemeName;
}

function formatSecuritySummary(security: Array<Record<string, string[]>> | undefined): string {
  if (!security?.length) return "No authentication required.";

  const alternatives = security.map((requirement) => {
    const parts = Object.entries(requirement).map(([scheme, scopes]) => {
      const label = authSchemeLabel(scheme);
      if (scopes?.length) {
        return `${label} (scopes: ${scopes.join(", ")})`;
      }
      return `${label} (no scopes)`;
    });
    return parts.join(" + ");
  });

  return `Auth options: ${alternatives.join(" OR ")}.`;
}

function resolveAsyncPlacement(operation: ApiOperationOption, loadedSpec: OpenApiSpec): "query" | "multipart-body" | null {
  const hasAsyncQuery = operation.parameters.some((rawParam) => {
    const parameter = resolveParameterRef(loadedSpec, rawParam);
    return parameter.in === "query" && parameter.name === "async";
  });

  if (hasAsyncQuery) return "query";

  const bodySchema = operation.requestBody?.content?.["multipart/form-data"]?.schema;
  const properties = resolveSchemaRef(loadedSpec, bodySchema)?.properties || {};
  if (Object.prototype.hasOwnProperty.call(properties, "async")) {
    return "multipart-body";
  }

  return null;
}

function validateSupportedRequestKeys(
  operation: ApiOperationOption,
  loadedSpec: OpenApiSpec,
  queryObject: Record<string, unknown>,
  bodyObject: Record<string, unknown> | null,
  selectedContentType: string
): string | null {
  const allowedQueryKeys = new Set(
    operation.parameters
      .map((rawParam) => resolveParameterRef(loadedSpec, rawParam))
      .filter((param) => param.in === "query")
      .map((param) => param.name)
  );

  const unsupportedQueryKeys = Object.keys(queryObject).filter((key) => !allowedQueryKeys.has(key));
  if (unsupportedQueryKeys.length) {
    return `Unsupported query parameter(s): ${unsupportedQueryKeys.join(", ")}.`;
  }

  if (!bodyObject) return null;

  const bodySchema = operation.requestBody?.content?.[selectedContentType]?.schema;
  const bodyProperties = resolveSchemaRef(loadedSpec, bodySchema)?.properties || {};
  const allowedBodyKeys = new Set(Object.keys(bodyProperties));

  if (!allowedBodyKeys.size && Object.keys(bodyObject).length) {
    return "This endpoint does not accept request body fields for the selected content type.";
  }

  const unsupportedBodyKeys = Object.keys(bodyObject).filter((key) => !allowedBodyKeys.has(key));
  if (unsupportedBodyKeys.length) {
    return `Unsupported request body field(s): ${unsupportedBodyKeys.join(", ")}.`;
  }

  return null;
}

function validateAsyncKeys(
  queryObject: Record<string, unknown>,
  bodyObject: Record<string, unknown> | null,
  asyncPlacement: "query" | "multipart-body" | null
): string | null {
  const hasAsyncInQuery = Object.prototype.hasOwnProperty.call(queryObject, "async");
  const hasAsyncInBody = bodyObject ? Object.prototype.hasOwnProperty.call(bodyObject, "async") : false;

  if (asyncPlacement === "query" && hasAsyncInBody && !hasAsyncInQuery) {
    return "For this endpoint, `async` must be in Query Parameters JSON, not Request Body JSON.";
  }

  if (asyncPlacement === "multipart-body" && hasAsyncInQuery && !hasAsyncInBody) {
    return "For this endpoint, `async` must be in Request Body JSON (multipart form field), not Query Parameters JSON.";
  }

  return null;
}

export function ApiPlayground() {
  const [spec, setSpec] = useState<OpenApiSpec | null>(null);
  const [operations, setOperations] = useState<ApiOperationOption[]>([]);
  const [operationsLoading, setOperationsLoading] = useState(false);
  const [selectedOperationId, setSelectedOperationId] = useState("");

  const [baseUrl, setBaseUrl] = useState(API_BASE_URL);
  const [method, setMethod] = useState<HttpMethod>("post");
  const [token, setToken] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [headersJson, setHeadersJson] = useState("{}");
  const [queryJson, setQueryJson] = useState("{}");
  const [bodyJson, setBodyJson] = useState("{}");
  const [contentType, setContentType] = useState("application/json");
  const [binaryField, setBinaryField] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [downloadFileName, setDownloadFileName] = useState("playground-output.bin");
  const [responsePreview, setResponsePreview] = useState("");

  const selectedOperation = useMemo(
    () => operations.find((item) => item.id === selectedOperationId) || null,
    [operations, selectedOperationId]
  );

  const securitySummary = useMemo(() => {
    if (!selectedOperation) return "";
    return formatSecuritySummary(selectedOperation.security);
  }, [selectedOperation]);

  const asyncPlacement = useMemo(() => {
    if (!selectedOperation || !spec) return null;
    return resolveAsyncPlacement(selectedOperation, spec);
  }, [selectedOperation, spec]);

  const authHeaders = useMemo(() => {
    const headers: Record<string, string> = {};
    const trimmedToken = token.trim();
    const trimmedApiKey = apiKey.trim();
    if (trimmedToken) {
      headers.Authorization = /^bearer\s+/i.test(trimmedToken) ? trimmedToken : `Bearer ${trimmedToken}`;
    }
    if (trimmedApiKey) {
      headers["X-API-Key"] = trimmedApiKey;
    }
    return headers;
  }, [token, apiKey]);

  function applyOperationTemplate(operation: ApiOperationOption, loadedSpec: OpenApiSpec) {
    setMethod(operation.method);
    setBaseUrl(buildAbsoluteUrl(operation.path));

    const querySample: Record<string, unknown> = {};
    const headerSample: Record<string, unknown> = {};

    for (const rawParam of operation.parameters) {
      const parameter = resolveParameterRef(loadedSpec, rawParam);
      const value = parameter.example ?? sampleFromSchema(loadedSpec, parameter.schema) ?? "sample-value";

      if (parameter.in === "query") {
        querySample[parameter.name] = value;
      }

      if (parameter.in === "header") {
        const key = parameter.name.toLowerCase();
        if (key !== "authorization" && key !== "x-api-key") {
          headerSample[parameter.name] = value;
        }
      }

      if (parameter.in === "path") {
        setBaseUrl((current) => current.replace(`{${parameter.name}}`, String(value || "1")));
      }
    }

    setHeadersJson(prettify(headerSample));
    setQueryJson(prettify(querySample));

    const contentTypes = Object.keys(operation.requestBody?.content || {});
    const pickedContentType = contentTypes[0] || "application/json";
    setContentType(pickedContentType);

    const bodySchema = operation.requestBody?.content?.[pickedContentType]?.schema;
    setBodyJson(prettify(sampleFromSchema(loadedSpec, bodySchema)));

    const properties = resolveSchemaRef(loadedSpec, bodySchema)?.properties || {};
    const binaryEntry = Object.entries(properties).find(([, value]) => {
      const resolved = resolveSchemaRef(loadedSpec, value);
      return resolved?.format === "binary";
    });

    setBinaryField(binaryEntry?.[0] || null);
    setUploadFile(null);
    setError("");
    setDownloadUrl("");
    setDownloadFileName("playground-output.bin");
    setResponsePreview("");
  }

  async function copyCurlCommand() {
    try {
      const dynamicHeaders = parseJsonObject(headersJson);
      const queryObject = parseJsonObject(queryJson);
      const parsedBody = hasPayload(method) ? parseJsonObject(bodyJson) : null;

      if (selectedOperation && spec) {
        const requestKeyValidationMessage = validateSupportedRequestKeys(
          selectedOperation,
          spec,
          queryObject,
          parsedBody,
          contentType
        );
        if (requestKeyValidationMessage) {
          throw new Error(requestKeyValidationMessage);
        }
      }

      const asyncValidationMessage = validateAsyncKeys(queryObject, parsedBody, asyncPlacement);
      if (asyncValidationMessage) {
        throw new Error(asyncValidationMessage);
      }
      const targetUrl = new URL(baseUrl);

      Object.entries(queryObject).forEach(([key, value]) => {
        if (value === undefined || value === null || value === "") return;
        targetUrl.searchParams.set(key, String(value));
      });

      const mergedHeaders: Record<string, string> = {
        ...Object.fromEntries(
          Object.entries(dynamicHeaders)
            .filter(([, value]) => value !== undefined && value !== null)
            .map(([key, value]) => [key, String(value)])
        ),
        ...authHeaders
      };

      const lines: string[] = [
        `curl -X ${method.toUpperCase()} ${shellEscape(targetUrl.toString())}`
      ];

      if (hasPayload(method) && contentType !== "multipart/form-data") {
        mergedHeaders["Content-Type"] = contentType || "application/json";
      }

      Object.entries(mergedHeaders).forEach(([key, value]) => {
        lines.push(`  -H ${shellEscape(`${key}: ${value}`)}`);
      });

      if (hasPayload(method)) {
        if (contentType === "multipart/form-data") {
          const data = parsedBody || {};
          Object.entries(data).forEach(([key, value]) => {
            if (key === binaryField) return;
            lines.push(`  -F ${shellEscape(`${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)}`);
          });

          if (binaryField) {
            const fileName = uploadFile?.name || "path-to-file";
            lines.push(`  -F ${shellEscape(`${binaryField}=@${fileName}`)}`);
          }
        } else {
          const payload = parsedBody || {};
          lines.push(`  --data-raw ${shellEscape(JSON.stringify(payload))}`);
        }
      }

      const command = lines.join(" \\\n");
      await navigator.clipboard.writeText(command);
      setError("");
      setResponsePreview(`cURL command copied to clipboard.\n\n${command}`);
    } catch (err) {
      setError(getSafeErrorMessage(err, "Unable to copy cURL command. Please validate request fields."));
    }
  }

  function resetToSample() {
    if (!selectedOperation || !spec) {
      setError("API definition is still loading.");
      return;
    }
    applyOperationTemplate(selectedOperation, spec);
  }

  useEffect(() => {
    let mounted = true;

    async function loadOperations() {
      setOperationsLoading(true);
      try {
        const response = await fetch(openApiUrl(), { cache: "no-store" });
        if (!response.ok) {
          throw new Error(await parseApiError(response));
        }

        const loadedSpec = (await response.json()) as OpenApiSpec;
        const nextOps: ApiOperationOption[] = [];

        for (const [path, pathItem] of Object.entries(loadedSpec.paths || {})) {
          for (const methodName of HTTP_METHODS) {
            const operation = pathItem?.[methodName];
            if (!operation) continue;
            const label = `${methodName.toUpperCase()} ${path}`;
            nextOps.push({
              id: operation.operationId || `${methodName}:${path}`,
              label,
              method: methodName,
              path,
              summary: operation.summary || label,
              parameters: operation.parameters || [],
              requestBody: operation.requestBody,
              security: operation.security || loadedSpec.security || []
            });
          }
        }

        nextOps.sort((a, b) => a.label.localeCompare(b.label));

        if (!mounted) return;
        setSpec(loadedSpec);
        setOperations(nextOps);

        if (nextOps.length) {
          const defaultOp =
            nextOps.find((op) => op.path === "/api/v1/pdf/html-to-pdf" && op.method === "post") || nextOps[0];
          setSelectedOperationId(defaultOp.id);
        }
      } catch (err) {
        if (!mounted) return;
        setError(getSafeErrorMessage(err, "Unable to load API definitions. Please refresh and try again."));
      } finally {
        if (mounted) setOperationsLoading(false);
      }
    }

    loadOperations();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedOperation || !spec) return;
    applyOperationTemplate(selectedOperation, spec);
  }, [selectedOperation, spec]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setDownloadUrl("");
    setDownloadFileName("playground-output.bin");
    setResponsePreview("");

    try {
      const dynamicHeaders = parseJsonObject(headersJson);
      const queryObject = parseJsonObject(queryJson);
      const parsedBody = hasPayload(method) ? parseJsonObject(bodyJson) : null;

      if (selectedOperation && spec) {
        const requestKeyValidationMessage = validateSupportedRequestKeys(
          selectedOperation,
          spec,
          queryObject,
          parsedBody,
          contentType
        );
        if (requestKeyValidationMessage) {
          throw new Error(requestKeyValidationMessage);
        }
      }

      const asyncValidationMessage = validateAsyncKeys(queryObject, parsedBody, asyncPlacement);
      if (asyncValidationMessage) {
        throw new Error(asyncValidationMessage);
      }

      const targetUrl = new URL(baseUrl);
      Object.entries(queryObject).forEach(([key, value]) => {
        if (value === undefined || value === null || value === "") return;
        targetUrl.searchParams.set(key, String(value));
      });

      const mergedHeaders: Record<string, string> = {
        ...Object.fromEntries(
          Object.entries(dynamicHeaders)
            .filter(([, value]) => value !== undefined && value !== null)
            .map(([key, value]) => [key, String(value)])
        ),
        ...authHeaders
      };

      let body: BodyInit | undefined;
      if (hasPayload(method)) {
        if (contentType === "multipart/form-data") {
          const data = parsedBody || {};
          const formData = new FormData();
          for (const [key, value] of Object.entries(data)) {
            if (key === binaryField) continue;
            formData.append(key, typeof value === "string" ? value : JSON.stringify(value));
          }
          if (binaryField && uploadFile) {
            formData.append(binaryField, uploadFile);
          }
          body = formData;
        } else {
          body = JSON.stringify(parsedBody || {});
          mergedHeaders["Content-Type"] = contentType || "application/json";
        }
      }

      const response = await fetch(targetUrl.toString(), {
        method: method.toUpperCase(),
        headers: mergedHeaders,
        body
      });

      if (!response.ok) {
        throw new Error(await parseApiError(response));
      }

      const responseType = response.headers.get("content-type") || "";
      if (responseType.includes("application/json")) {
        const payload = await response.json();
        setResponsePreview(prettify(payload));
      } else {
        const blob = await response.blob();
        setDownloadFileName(inferDownloadFileName(response));
        setDownloadUrl(toDownloadUrl(blob));
        setResponsePreview(`Binary response received (${blob.type || "application/octet-stream"}, ${blob.size} bytes).`);
      }
    } catch (err) {
      setError(getSafeErrorMessage(err, "Unable to complete API request. Please validate input and try again."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-3xl border border-white/50 bg-white/70 p-6 shadow-soft backdrop-blur">
      <h2 className="font-display text-2xl text-brand-900">Render API Console</h2>
      <p className="mt-1 text-sm text-brand-900">Select an API operation and send test requests with auto-populated templates.</p>
      {selectedOperation ? <p className="mt-2 text-xs text-brand-800">{securitySummary}</p> : null}
      {asyncPlacement === "query" ? (
        <p className="mt-1 text-xs text-brand-800">Async hint: use query parameter `async` for this endpoint.</p>
      ) : null}
      {asyncPlacement === "multipart-body" ? (
        <p className="mt-1 text-xs text-brand-800">Async hint: use request body field `async` (multipart form) for this endpoint.</p>
      ) : null}

      <form onSubmit={onSubmit} className="mt-5 space-y-3">
        <label className="block text-xs font-medium text-brand-700">
          API Endpoint
          <select
            className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
            value={selectedOperationId}
            onChange={(e) => setSelectedOperationId(e.target.value)}
            disabled={operationsLoading || !operations.length}
          >
            {operationsLoading ? <option>Loading API operations...</option> : null}
            {!operationsLoading && !operations.length ? <option>No operations available</option> : null}
            {operations.map((operation) => (
              <option key={operation.id} value={operation.id}>
                {operation.label}
              </option>
            ))}
          </select>
        </label>

        <div className="grid gap-3 md:grid-cols-3">
          <label className="block text-xs font-medium text-brand-700">
            HTTP Method
            <input
              className="mt-1 w-full rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-sm"
              value={method.toUpperCase()}
              readOnly
            />
          </label>
          <label className="block text-xs font-medium text-brand-700 md:col-span-2">
            Request URL
            <input
              className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="Request URL"
            />
          </label>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-xs font-medium text-brand-700">
            Authorization (Bearer Token)
            <input
              className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Bearer token"
            />
          </label>
          <label className="block text-xs font-medium text-brand-700">
            API Key (X-API-Key)
            <input
              className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="API key"
            />
          </label>
        </div>

        <label className="block text-xs font-medium text-brand-700">
          Additional Headers (JSON)
          <textarea
            className="mt-1 h-24 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-xs"
            value={headersJson}
            onChange={(e) => setHeadersJson(e.target.value)}
            spellCheck={false}
          />
        </label>

        <label className="block text-xs font-medium text-brand-700">
          Query Parameters (JSON)
          <textarea
            className="mt-1 h-24 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-xs"
            value={queryJson}
            onChange={(e) => setQueryJson(e.target.value)}
            spellCheck={false}
          />
        </label>

        {hasPayload(method) ? (
          <>
            <label className="block text-xs font-medium text-brand-700">
              Content Type
              <input
                className="mt-1 w-full rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-sm"
                value={contentType || "application/json"}
                onChange={(e) => setContentType(e.target.value)}
              />
            </label>

            <label className="block text-xs font-medium text-brand-700">
              {contentType === "multipart/form-data" ? "Request Body Fields (JSON, non-file fields)" : "Request Body (JSON)"}
              <textarea
                className="mt-1 h-40 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-xs"
                value={bodyJson}
                onChange={(e) => setBodyJson(e.target.value)}
                spellCheck={false}
              />
            </label>

            {contentType === "multipart/form-data" && binaryField ? (
              <label className="block text-xs font-medium text-brand-700">
                Upload File for Field: {binaryField}
                <input
                  type="file"
                  className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm"
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                />
              </label>
            ) : null}
          </>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button
            className="rounded-xl bg-brand-700 px-4 py-2 text-sm text-white hover:bg-brand-800 disabled:opacity-60"
            disabled={loading}
            type="submit"
          >
            {loading ? "Sending Request..." : "Send Request"}
          </button>
          <button
            type="button"
            onClick={resetToSample}
            className="rounded-xl border border-brand-200 bg-white px-4 py-2 text-sm text-brand-800 hover:bg-brand-100"
          >
            Reset to Sample
          </button>
          <button
            type="button"
            onClick={copyCurlCommand}
            className="rounded-xl border border-brand-200 bg-white px-4 py-2 text-sm text-brand-800 hover:bg-brand-100"
          >
            Copy cURL
          </button>
        </div>
      </form>

      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

      {responsePreview ? (
        <pre className="mt-3 max-h-72 overflow-auto rounded-xl border border-brand-100 bg-brand-50 p-3 text-xs text-brand-800">
          {responsePreview}
        </pre>
      ) : null}

      {downloadUrl ? (
        <a
          className="mt-4 inline-block rounded-xl bg-accent-500 px-4 py-2 text-sm font-medium text-white hover:bg-accent-600"
          href={downloadUrl}
          download={downloadFileName}
        >
          Download Response File
        </a>
      ) : !loading && !error ? (
        <p className="mt-3 text-sm text-brand-700">No response yet. Select an API operation and send a request.</p>
      ) : null}
    </section>
  );
}
