/**
 * Google Drive backup. The app signs in with Google, then saves and reads one
 * file (macromuscle-backup.json) in the user's Drive. The drive.file scope only
 * lets the app see files it created itself, never the rest of the Drive.
 *
 * Setup: create an OAuth "Web application" client ID in Google Cloud Console,
 * add this site's address under Authorized JavaScript origins, and paste the ID
 * below. Google only allows https addresses and http://localhost.
 */
export const GOOGLE_CLIENT_ID = "653054945956-nkqb3q3l02v0i7bpl4a6gfnkcel5j5tf.apps.googleusercontent.com";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const FILE_NAME = "macromuscle-backup.json";
const API = "https://www.googleapis.com";

let tokenClient = null;
let token = null;
let tokenExpires = 0;
let scriptReady = null;

export function driveConfigured() {
  return Boolean(GOOGLE_CLIENT_ID);
}

function loadSignInScript() {
  if (!scriptReady) {
    scriptReady = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = resolve;
      script.onerror = () => {
        scriptReady = null;
        reject(new Error("Could not reach Google. Check your connection."));
      };
      document.head.append(script);
    });
  }
  return scriptReady;
}

async function accessToken() {
  if (token && Date.now() < tokenExpires) return token;
  await loadSignInScript();
  return new Promise((resolve, reject) => {
    tokenClient ??= window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: () => {},
    });
    tokenClient.callback = (response) => {
      if (response.error) {
        reject(new Error("Google sign-in did not complete."));
        return;
      }
      token = response.access_token;
      tokenExpires = Date.now() + (Number(response.expires_in) - 60) * 1000;
      resolve(token);
    };
    tokenClient.error_callback = (error) => {
      reject(new Error(error?.type === "popup_closed"
        ? "Google sign-in was cancelled."
        : "Could not sign in to Google. Drive needs https or localhost."));
    };
    tokenClient.requestAccessToken();
  });
}

async function drive(url, options = {}) {
  const authorization = `Bearer ${await accessToken()}`;
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: { ...options.headers, Authorization: authorization },
    });
  } catch {
    // The browser gives no detail when a request is blocked or Google's reply is hidden.
    const error = new Error("Could not complete the request to Google Drive. Check your connection and try again.");
    error.status = 0;
    throw error;
  }
  if (response.status === 401) token = null;
  if (!response.ok) {
    let reason = "";
    try {
      reason = (await response.json())?.error?.message ?? "";
    } catch {
      // The reply had no readable body; the status code still says what happened.
    }
    const error = new Error(`Google Drive: ${reason || "the request was refused"} (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return response;
}

// Drive's search can lag behind a file that was just created, so the id of the latest
// backup file is remembered here so it can be removed when the next backup replaces it.
const FILE_ID_KEY = "macromuscle-drive-file";

function rememberedId() {
  try {
    return localStorage.getItem(FILE_ID_KEY);
  } catch {
    return null;
  }
}

function remember(id) {
  try {
    if (id) localStorage.setItem(FILE_ID_KEY, id);
    else localStorage.removeItem(FILE_ID_KEY);
  } catch {
    // Without storage the app falls back to searching Drive each time.
  }
}

/** Ids of every backup file this app made in Drive, newest first. */
async function listBackups() {
  const query = new URLSearchParams({
    q: `name = '${FILE_NAME}' and trashed = false`,
    fields: "files(id)",
    orderBy: "modifiedTime desc",
    pageSize: "100",
  });
  const { files } = await (await drive(`${API}/drive/v3/files?${query}`)).json();
  return (files ?? []).map((file) => file.id);
}

async function findBackup() {
  return (await listBackups())[0] ?? null;
}

/** Create a new backup file holding this text. Returns the new file's id. */
async function createBackupFile(text) {
  const boundary = "macromuscle-backup-boundary";
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify({ name: FILE_NAME, mimeType: "application/json" }),
    `--${boundary}`,
    "Content-Type: application/json",
    "",
    text,
    `--${boundary}--`,
  ].join("\r\n");
  const response = await drive(`${API}/upload/drive/v3/files?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  return (await response.json()).id;
}

/**
 * Save the backup text to Drive so that one backup file remains. Browsers block updating
 * a file's contents in place, so this writes a new file, then removes the older ones.
 * The new file is written first, so a failure never leaves you without a backup.
 */
export async function uploadBackup(text) {
  const id = await createBackupFile(text);
  const older = new Set([rememberedId(), ...(await listBackups().catch(() => []))]);
  older.delete(id);
  older.delete(null);
  remember(id);
  await Promise.all([...older].map((oldId) => (
    drive(`${API}/drive/v3/files/${oldId}`, { method: "DELETE" }).catch(() => {})
  )));
}

/** Read the backup text from Drive. */
export async function downloadBackup() {
  const id = await findBackup() || rememberedId();
  if (!id) throw new Error("No MacroMuscle backup was found in your Google Drive.");
  const text = await (await drive(`${API}/drive/v3/files/${id}?alt=media`)).text();
  remember(id);
  return text;
}
