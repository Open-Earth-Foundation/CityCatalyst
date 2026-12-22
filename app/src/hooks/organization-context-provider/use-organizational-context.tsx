import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { useAppDispatch } from "@/lib/hooks";
import {
  set as setOrganizationAction,
  clear as clearOrganizationAction,
} from "@/features/organization/organizationSlice";

const loadAccountFrozenWarningModal = () =>
  import("@/components/Modals/account-frozen-warning-modal");

// Only frozen organizations ever see this dialog, so its code (and the
// dashboard translations it loads) stays out of every page's shared bundle.
const AccountFrozenWarningModal = dynamic(loadAccountFrozenWarningModal, {
  ssr: false,
});

type OrganizationState = {
  logoUrl: string | null;
  active: boolean;
  organizationId?: string;
};

/**
 * Normalizes organization data from API response to OrganizationState
 */
export const normalizeOrganizationState = (
  orgData: {
    logoUrl?: string | null;
    active?: boolean;
    organizationId?: string;
  } | null,
): OrganizationState => {
  return {
    logoUrl: orgData?.logoUrl ?? null,
    active: orgData?.active ?? true,
    organizationId: orgData?.organizationId,
  };
};

/**
 * Checks if organization state has changed by comparing all properties
 */
export const hasOrganizationChanged = (
  prev: OrganizationState | null,
  next: Partial<OrganizationState>,
): boolean => {
  if (!prev) return true;
  const allKeys = new Set([
    ...Object.keys(prev || {}),
    ...Object.keys(next || {}),
  ] as Array<keyof OrganizationState>);
  return Array.from(allKeys).some((key) => prev[key] !== next[key]);
};

type OrganizationContextType = {
  organization: OrganizationState | null;
  setOrganization: (org: Partial<OrganizationState>) => void;
  isFrozenCheck: () => boolean;
  clearOrganization: () => void;
};

const OrganizationContext = createContext<OrganizationContextType | undefined>(
  undefined,
);

export const OrganizationContextProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [organization, setOrganizationState] =
    useState<OrganizationState | null>({
      logoUrl: null,
      active: true,
      organizationId: undefined,
    });

  const [showFrozenModal, setShowFrozenModal] = useState(false);
  // Stays true after the first open so the dialog can play its close animation.
  const [isFrozenModalMounted, setIsFrozenModalMounted] = useState(false);
  const [hasHydrated, setHasHydrated] = useState(false);
  const isFrozen = !!organization && !organization.active;

  // A frozen organization will likely hit the dialog, so fetch its code ahead
  // of time to open it without delay.
  useEffect(() => {
    if (isFrozen) void loadAccountFrozenWarningModal();
  }, [isFrozen]);

  const dispatch = useAppDispatch();

  useEffect(() => {
    const stored = localStorage.getItem("organization");
    if (stored) {
      const parsed = JSON.parse(stored) as OrganizationState;
      setOrganizationState(parsed);
      dispatch(setOrganizationAction(parsed));
    }
    setHasHydrated(true);
  }, [dispatch]);

  // Keep Redux + localStorage in sync after React state commits.
  // Side effects must not run inside the setState updater (that updates
  // NavigationBar while OrganizationContextProvider is still rendering).
  useEffect(() => {
    if (!hasHydrated) return;

    if (!organization) {
      localStorage.removeItem("organization");
      dispatch(clearOrganizationAction());
      return;
    }
    localStorage.setItem("organization", JSON.stringify(organization));
    dispatch(setOrganizationAction(organization));
  }, [organization, dispatch, hasHydrated]);

  const setOrganization = (updates: Partial<OrganizationState>) => {
    setOrganizationState((prev) => {
      const baseState = prev || {
        logoUrl: null,
        active: true,
        organizationId: undefined,
      };
      return { ...baseState, ...updates };
    });
  };

  const clearOrganization = () => {
    setOrganizationState(null);
  };

  const isFrozenCheck = (): boolean => {
    if (isFrozen) {
      setIsFrozenModalMounted(true);
      setShowFrozenModal(true);
      return true;
    } else {
      setShowFrozenModal(false);
      return false;
    }
  };

  return (
    <OrganizationContext.Provider
      value={{
        organization,
        setOrganization,
        isFrozenCheck,
        clearOrganization,
      }}
    >
      {children}
      {isFrozenModalMounted && (
        <AccountFrozenWarningModal
          isOpen={showFrozenModal}
          onOpenChange={setShowFrozenModal}
          closeFunction={() => setShowFrozenModal(false)}
        />
      )}
    </OrganizationContext.Provider>
  );
};

export const useOrganizationContext = () => {
  const context = useContext(OrganizationContext);
  if (!context) {
    throw new Error(
      "useOrganization must be used within an OrganizationProvider",
    );
  }
  return context;
};
