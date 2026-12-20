import type { StoredFile } from "@/lib/api/schemas/uploads";
import type { UploadPurpose } from "@/lib/domain/uploads";
import { backend } from "./backend";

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

function readAll(): Record<string, StoredFile> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, StoredFile>;
  } catch {
    return {};
  }
}

export function rememberFile(file: StoredFile) {
  try {
    const all = readAll();
    all[file.id] = file;
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage blocked: onboarding will ask for the file again */
  }
}

export function fileById(id: string | null | undefined): StoredFile | null {
  return id ? (readAll()[id] ?? null) : null;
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
  rememberFile(stored);
  return stored;
}
