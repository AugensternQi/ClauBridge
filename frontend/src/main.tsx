import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { useConfig } from "./components/brand";
import ErrorBoundary from "./components/ErrorBoundary";
import { ToastProvider } from "./components/ui";
import { ApiError, SESSION_EXPIRED } from "./lib/api";
import { AuthProvider, signOutLocally } from "./lib/auth";
import "./styles.css";

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
      refetchOnWindowFocus: true,
      staleTime: 15_000,
    },
  },
});

// An expired or revoked session: sign out locally so RequireAuth sends the user to the login page
// (with a return link) instead of the page showing "加载失败".
window.addEventListener(SESSION_EXPIRED, () => {
  if (qc.getQueryData<{ user: unknown }>(["me"])?.user) signOutLocally(qc);
});

/** Keeps the document title in step with the operator-configured site name. */
function TitleSync() {
  const { data } = useConfig();
  useEffect(() => { if (data?.site_name) document.title = `${data.site_name} · ${data.site_tagline}`; }, [data]);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <AuthProvider>
          <ToastProvider>
            <TitleSync />
            <App />
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
