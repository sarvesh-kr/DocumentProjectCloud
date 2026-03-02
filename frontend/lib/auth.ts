const TOKEN_KEY = "pdf_forge_access_token";
const USER_EMAIL_KEY = "pdf_forge_user_email";
const USER_FULL_NAME_KEY = "pdf_forge_user_full_name";

export function setSession(accessToken: string, email: string, fullName?: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TOKEN_KEY, accessToken);
  window.localStorage.setItem(USER_EMAIL_KEY, email);
  const normalizedName = (fullName || "").trim();
  if (normalizedName) {
    window.localStorage.setItem(USER_FULL_NAME_KEY, normalizedName);
  } else {
    window.localStorage.removeItem(USER_FULL_NAME_KEY);
  }
}

export function clearSession() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(USER_EMAIL_KEY);
  window.localStorage.removeItem(USER_FULL_NAME_KEY);
}

export function getAccessToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(TOKEN_KEY) || "";
}

export function getSessionEmail(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(USER_EMAIL_KEY) || "";
}

export function getSessionFullName(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(USER_FULL_NAME_KEY) || "";
}

export function hasSession(): boolean {
  return getAccessToken().trim().length > 0;
}
