import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { api, post } from "./api";

export type Me = {
  id: number;
  email: string;
  display_name: string;
  role: "customer" | "support" | "admin" | "owner";
  account_type: "individual" | "enterprise";
  wechat_id: string | null;
  use_case: string | null;
  onboarded: boolean;
  is_staff: boolean;
  permissions: string[];
  organization: { id: number; name: string; billing_email: string | null; tax_id: string | null; billing_address: string | null } | null;
};

type AuthCtx = { user: Me | null; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void>; can: (p: string) => boolean };
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["me"], queryFn: () => api<{ user: Me | null }>("/api/auth/me"), staleTime: 60_000 });
  const user = q.data?.user ?? null;
  const value: AuthCtx = {
    user,
    loading: q.isLoading,
    refresh: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
    },
    logout: async () => {
      try {
        await post("/api/auth/logout");
      } catch {
        /* the server session may already be gone; sign out locally regardless */
      }
      signOutLocally(qc);
    },
    can: (p) => !!user?.permissions.includes(p),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Forget the signed-in user and every cached authenticated response. "me" is updated in place (not
 * removed) so mounted observers see `user: null` at once and RequireAuth redirects to the login page;
 * the other queries are cancelled and removed so protected pages can't refetch or show stale data.
 */
export function signOutLocally(qc: QueryClient) {
  void qc.cancelQueries({ predicate: (q) => q.queryKey[0] !== "me" && !String(q.queryKey[0]).startsWith("public-") });
  qc.setQueryData(["me"], { user: null });
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" && !String(q.queryKey[0]).startsWith("public-") });
}

export function useAuth(): AuthCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("AuthProvider missing");
  return v;
}

export function RequireAuth({ children, staff }: { children: ReactNode; staff?: boolean }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (staff && !user.is_staff) return <Navigate to="/app" replace />;
  return <>{children}</>;
}

export function FullPageSpinner() {
  return (
    <div style={{ minHeight: "60vh", display: "grid", placeItems: "center", color: "var(--ink-3)" }} aria-busy="true">
      <div className="spinner" />
    </div>
  );
}
