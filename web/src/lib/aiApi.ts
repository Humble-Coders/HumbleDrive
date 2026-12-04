
import { supabase } from "./supabase";

// The AI service is not deployed anywhere yet. Locally it defaults to the
// uvicorn dev server; in a production build it stays off until
// VITE_AI_API_URL points at a real deployment.
const AI_API_URL: string =
  import.meta.env.VITE_AI_API_URL ||
  (import.meta.env.DEV ? "http://127.0.0.1:8000" : "");

/** False when no AI service is configured, so the shell hides the assistant. */
export const aiAssistantEnabled = AI_API_URL !== "";

export async function callAiApi<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  // Get the currently logged-in supervisor's Supabase session.
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    throw new Error("Unable to retrieve your login session.");
  }

  const accessToken = data.session?.access_token;

  if (!accessToken) {
    throw new Error("Please log in again to use the AI assistant.");
  }

  // Send the request to our Python AI backend.
  const response = await fetch(
    `${AI_API_URL}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`,
    {
      ...options,
      headers: {
        ...options.headers,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    },
  );

  // Convert backend errors into readable messages.
  if (!response.ok) {
    const errorData = await response.json().catch(() => null);

    throw new Error(
      errorData?.detail || `AI service error: ${response.status}`,
    );
  }

  return response.json() as Promise<T>;
}
