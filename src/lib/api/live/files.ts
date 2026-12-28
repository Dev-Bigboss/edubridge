import type { StoredFile } from "@/lib/api/schemas/uploads";
import type { UploadPurpose } from "@/lib/domain/uploads";
import { BACKEND_URL, backend } from "./backend";

/**
 * Uploads to the live backend. It takes the file in one multipart request (no signed PUT) and
 * returns a storage key and URL. Our screens keep using file ids; we remember id -> file here so
 * onboarding can send the URLs the backend asks for.
 */

const KEY = "edubridge.live.files.v1";
const FOLDER: Record<UploadPurpose, string> = {
  AVATAR: "avatars",
  ID_DOCUMENT: "id-documents",
  CREDENTIAL: "credentials",
  THUMBNAIL: "thumbnails",
  RESOURCE: "resources",
  MESSAGE_ATTACHMENT: "messages",
  FEEDBACK_ATTACHMENT: "feedback",
};
const PUBLIC: ReadonlySet<UploadPurpose> = new Set(["AVATAR", "THUMBNAIL"]);

type BackendFile = { id: string; key: string; originalname: string; mimetype: string; size: number; url?: string | null };

type Remembered = StoredFile & { key?: string };

function readAll(): Record<string, Remembered> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, Remembered>;
  } catch {
    return {};
  }
}

export function rememberFile(file: StoredFile, key?: string) {
  try {
    const all = readAll();
    all[file.id] = key ? { ...file, key } : file;
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage blocked: onboarding will ask for the file again */
  }
}

export function fileById(id: string | null | undefined): StoredFile | null {
  if (!id) return null;
  const found = readAll()[id];
  if (!found) return null;
  const { key: _key, ...file } = found;
  void _key;
  return file;
}

/** Storage key for a file uploaded from this browser, for a fresh signed link. */
export const fileKey = (id: string) => readAll()[id]?.key ?? null;

/**
 * A lasting link for the backend to store. Private uploads come back without a URL, so point at
 * the download route by storage key (the backend checks access when it is opened).
 */
export function fileLink(id: string | null | undefined): string | null {
  if (!id) return null;
  const found = readAll()[id];
  if (!found) return null;
  if (found.url) return found.url;
  return found.key ? `${BACKEND_URL}/files/download?key=${encodeURIComponent(found.key)}` : null;
}

/** Private files need a short-lived link; public ones keep their URL. */
export async function freshFile(id: string, signal?: AbortSignal): Promise<StoredFile | null> {
  const file = fileById(id);
  const key = fileKey(id);
  if (!file || !key) return file;
  try {
    const { data } = await backend<{ url: string }>("/files/signed-url", { query: { key, expiresInSeconds: 900 }, signal });
    return { ...file, url: data.url };
  } catch {
    return file;
  }
}

export function toStoredFile(f: BackendFile, purpose: UploadPurpose): StoredFile {
  return {
    id: f.id,
    purpose,
    name: f.originalname,
    content_type: f.mimetype,
    size_bytes: f.size,
    // The backend doesn't virus-scan yet (docs/backend-start-reminders.md).
    scan_status: "CLEAN",
    url: f.url ?? null,
  };
}

export async function uploadToBackend(purpose: UploadPurpose, file: File): Promise<StoredFile> {
  const form = new FormData();
  form.append("folder", FOLDER[purpose]);
  form.append("visibility", PUBLIC.has(purpose) ? "public" : "private");
  form.append("files", file, file.name);
  const { data } = await backend<{ files: BackendFile[] }>("/files/upload", { method: "POST", body: form });
  const stored = toStoredFile(data.files[0], purpose);
  rememberFile(stored, data.files[0].key);
  return stored;
}
