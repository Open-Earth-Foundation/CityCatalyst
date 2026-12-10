import { GLOBAL_API_URL } from "@/services/api";
import { logger } from "@/services/logger";

/**
 * Server-side reader for the Global API endpoints the MEED+ module consumes.
 *
 * This supports the remaining Global API proxies and population lookup.
 * Canonical MEED reference routes use MeedApiService instead; their payloads
 * differ from these legacy responses. See docs/MeedEndpoints.md.
 *
 * All methods return `null` on upstream errors or missing data — screens
 * render precondition/empty states rather than failing.
 */
export class MeedGlobalApiService {
  private static async fetchJson(
    path: string,
    params?: Record<string, string>,
  ): Promise<unknown | null> {
    try {
      const search = params ? `?${new URLSearchParams(params)}` : "";
      const url = `${GLOBAL_API_URL}${path}${search}`;
      const response = await fetch(url);
      logger.info(`MeedGlobalApiService: ${url} → ${response.status}`);
      if (!response.ok) {
        return null;
      }
      return await response.json();
    } catch (error) {
      logger.error(`MeedGlobalApiService fetch failed: ${error}`);
      return null;
    }
  }

  /** Live mitigation action catalog (names, descriptions, sectors, i18n fields). */
  public static async fetchActionPathways(): Promise<unknown | null> {
    return this.fetchJson(`/api/v1/action-pathways`);
  }

  /** Socioeconomic indicators for a city. Sparse coverage — often null. */
  public static async fetchCityAttributes(
    locode: string,
  ): Promise<unknown | null> {
    return this.fetchJson(
      `/api/v0/city_attributes/${encodeURIComponent(locode)}`,
    );
  }

  /** Census / estimate series keyed by actor id (UN/LOCODE or INE). */
  public static async fetchPopulationHistory(
    actorId: string,
  ): Promise<unknown | null> {
    return this.fetchJson(
      `/api/v1/population/${encodeURIComponent(actorId)}`,
    );
  }

  /** Policy-alignment scores per action, with top evidence rows. */
  public static async fetchPolicyScores(
    locode: string,
    topEvidenceLimit = 5,
  ): Promise<unknown | null> {
    return this.fetchJson(
      `/api/v1/cities/${encodeURIComponent(locode)}/action-policy-scores`,
      { top_evidence_limit: String(topEvidenceLimit) },
    );
  }
}
