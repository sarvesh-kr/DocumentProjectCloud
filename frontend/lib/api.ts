export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.trim() || "http://localhost:8000/api/v1";

function fallbackMessageForStatus(status: number): string {
  if (status === 400) return "Invalid request. Please review your input and try again.";
  if (status === 401) return "Authentication required. Please sign in and try again.";
  if (status === 403) return "You do not have permission to perform this action.";
  if (status === 404) return "Requested resource was not found.";
  if (status === 409) return "The request conflicts with existing data.";
  if (status === 422) return "Invalid input. Please review the provided values.";
  if (status === 429) return "Too many requests. Please wait and try again.";
  if (status >= 500) return "Service is temporarily unavailable. Please try again shortly.";
  return "Request failed. Please try again.";
}

function sanitizeApiMessage(raw: string): string {
  const flattened = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!flattened) return "";

  const containsSensitiveTrace =
    /traceback \(most recent call last\)/i.test(flattened) ||
    /\bFile ".+", line \d+/i.test(flattened) ||
    /\b(stack trace|exception chain|sqlalchemy|psycopg|uvicorn|gunicorn)\b/i.test(flattened);

  if (containsSensitiveTrace) {
    return "";
  }

  return flattened.length > 220 ? `${flattened.slice(0, 219).trimEnd()}…` : flattened;
}

export function getSafeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const safe = sanitizeApiMessage(error.message);
    if (safe) {
      return safe;
    }
  }
  return fallback;
}

export async function parseApiError(response: Response): Promise<string> {
  const fallback = fallbackMessageForStatus(response.status);
  const contentType = response.headers.get("content-type") || "";

  try {
    if (contentType.includes("application/json")) {
      const payload = (await response.json()) as {
        detail?: unknown;
        message?: unknown;
        error?: unknown;
      };

      const candidate =
        typeof payload.detail === "string"
          ? payload.detail
          : typeof payload.message === "string"
            ? payload.message
            : typeof payload.error === "string"
              ? payload.error
              : "";

      const safe = sanitizeApiMessage(candidate);
      return safe || fallback;
    }

    const text = await response.text();
    const safe = sanitizeApiMessage(text);
    return safe || fallback;
  } catch {
    return fallback;
  }
}

type RequestOptions = RequestInit & {
  token?: string;
  apiKey?: string;
};

export type ExpiryOption = "1h" | "3h" | "12h" | "1d" | "1mo" | "6mo" | "1y";

export type AuthTokenResponse = {
  access_token: string;
  token_type: string;
  expires_at?: string;
  expires_in?: string;
};

export type AuthProfile = {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  created_at: string;
};

export type APIKeyDetails = {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

export type APIKeyCreateResponse = {
  key: string;
  details: APIKeyDetails;
};

export type ImageMetadataEntry = {
  section: string;
  key: string;
  value: string;
};

export type ImageMetadataResponse = {
  filename: string | null;
  size_bytes: number;
  detected_format: string | null;
  detected_mime: string | null;
  hashes: Record<string, string>;
  entries: ImageMetadataEntry[];
  warnings: string[];
};

export type WebpageMediaItem = {
  media_type: string;
  delivery_type: string;
  source: string;
  original_reference: string;
  resolved_url: string | null;
  content_type: string | null;
  status_code: number | null;
  size_bytes: number | null;
  sha256: string | null;
  reference_truncated: boolean;
};

export type WebpageMediaExtractResponse = {
  page_url: string;
  total_items: number;
  items: WebpageMediaItem[];
  warnings: string[];
};

export type AsyncJobResponse = {
  task_id: string;
  status: string;
  status_endpoint: string;
  result_endpoint: string;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (options.token) {
    headers.set("Authorization", `Bearer ${options.token}`);
  }
  if (options.apiKey) {
    headers.set("X-API-Key", options.apiKey);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(await parseApiError(response));
  }

  if (response.headers.get("content-type")?.includes("application/json")) {
    return (await response.json()) as T;
  }

  return (await response.blob()) as T;
}

export const api = {
  register: (fullName: string, email: string, password: string, termsAccepted: boolean) =>
    request<AuthProfile>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ full_name: fullName, email, password, terms_accepted: termsAccepted })
    }),
  login: (email: string, password: string) =>
    request<AuthTokenResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    }),
  createAccessToken: (token: string, expiresIn: ExpiryOption) =>
    request<AuthTokenResponse>("/auth/tokens", {
      method: "POST",
      token,
      body: JSON.stringify({ expires_in: expiresIn })
    }),
  me: (token: string) =>
    request<AuthProfile>("/auth/me", {
      method: "GET",
      token
    }),
  createApiKey: (name: string, token: string) =>
    request<APIKeyCreateResponse>("/keys", {
      method: "POST",
      token,
      body: JSON.stringify({ name })
    }),
  listApiKeys: (token: string) =>
    request<APIKeyDetails[]>("/keys", {
      method: "GET",
      token
    }),
  revokeApiKey: (token: string, keyId: string) =>
    request<{ message: string }>(`/keys/${keyId}`, {
      method: "DELETE",
      token
    }),
  listTemplates: (token: string) =>
    request("/templates", {
      method: "GET",
      token
    }),
  createTemplate: (token: string, payload: unknown) =>
    request("/templates", {
      method: "POST",
      token,
      body: JSON.stringify(payload)
    }),
  extractImageMetadata: (token: string, file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    return request<ImageMetadataResponse>("/images/metadata", {
      method: "POST",
      token,
      body: formData
    });
  },
  extractWebpageMedia: (
    token: string,
    payload: {
      url: string;
      timeout_ms?: number;
      additional_wait_ms?: number;
      wait_for_network_idle?: boolean;
    },
    options?: {
      async?: boolean;
    }
  ) =>
    request<WebpageMediaExtractResponse | AsyncJobResponse>(
      `/webpage-media/extract${options?.async !== undefined ? `?async=${options.async}` : ""}`,
      {
      method: "POST",
      token,
      body: JSON.stringify(payload)
      }
    )
};

export async function downloadPdf(
  path: string,
  data: unknown,
  token?: string,
  apiKey?: string
): Promise<Blob> {
  return request(path, {
    method: "POST",
    token,
    apiKey,
    body: JSON.stringify(data)
  });
}

