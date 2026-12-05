import { db } from "@/models";
import { getEmissionResults } from "@/backend/ResultsService";
import { logger } from "@/services/logger";
import {
  ACTION_TYPES,
  HighImpactActionRankingStatus,
  LANGUAGES,
} from "@/util/types";
import { ModuleService } from "@/backend/ModuleService";
import { Modules } from "@/util/constants";
import createHttpError from "http-errors";
import type { City } from "@/models/City";
import { Inventory } from "@/models/Inventory";
import { CcraService, TopRisksResult } from "./ccra/CcraService";
import { fetchCCRATopRisksDataFromAdaptaBrazil } from "./ccra/CcraApiService";
import ActionService from "./hiap/ActionService";

type DashboardCity = Pick<City, "cityId" | "locode" | "projectId">;

export class ModuleDashboardService {
  private static async resolveCity(
    city: string | DashboardCity,
  ): Promise<DashboardCity> {
    if (typeof city !== "string") {
      return city;
    }

    const record = await db.models.City.findOne({ where: { cityId: city } });
    if (!record) {
      throw new createHttpError.NotFound("city-not-found");
    }

    return record;
  }

  /**
   * Get GHGI module dashboard data
   */
  public static async getGHGIDashboardData(
    cityInput: string | DashboardCity,
    inventory: Inventory,
  ): Promise<Record<string, unknown>> {
    const cityId = typeof cityInput === "string" ? cityInput : cityInput.cityId;

    try {
      const city = await this.resolveCity(cityInput);

      // Check if the project has access to the GHGI module
      const hasModuleAccess = await ModuleService.hasModuleAccess(
        city.projectId as string,
        Modules.GHGI.id,
      );

      if (!hasModuleAccess) {
        throw new createHttpError.Forbidden("module-access-denied-ghgi");
      }

      logger.info(
        `Found inventory ${inventory.inventoryId} for city ${cityId}, year ${inventory.year}`,
      );

      // Get emissions results
      const emissionResults = await getEmissionResults(inventory?.inventoryId);

      const {
        totalEmissionsBySector = [],
        topEmissionsBySubSector = [],
        totalEmissions = 0,
      } = emissionResults || {};

      return {
        totalEmissions: {
          bySector: totalEmissionsBySector,
          total: totalEmissions,
        },
        topEmissions: { bySubSector: topEmissionsBySubSector },
        inventory,
        year: inventory.year,
      };
    } catch (error) {
      logger.error({ error, cityId }, "Error fetching GHGI dashboard data");
      if (error instanceof createHttpError.HttpError) {
        throw error;
      }
      return {
        error: `Failed to fetch GHGI data: ${(error as Error).message}`,
      };
    }
  }

  /**
   * Get HIAP module dashboard data
   */
  public static async getHIAPDashboardData(
    cityInput: string | DashboardCity,
    inventory: Inventory,
    lng: string = "en",
  ): Promise<Record<string, unknown>> {
    const cityId = typeof cityInput === "string" ? cityInput : cityInput.cityId;

    try {
      const city = await this.resolveCity(cityInput);

      // Check if the project has access to the HIAP module
      const hasModuleAccess = await ModuleService.hasModuleAccess(
        city.projectId as string,
        Modules.HIAP.id,
      );

      if (!hasModuleAccess) {
        throw new createHttpError.Forbidden("module-access-denied-hiap");
      }

      // Get existing ranking data for both action types (like status API)
      const mitigationData = await this.getHIAPStatusData(
        inventory.inventoryId,
        ACTION_TYPES.Mitigation,
        lng as LANGUAGES,
      );

      const adaptationData = await this.getHIAPStatusData(
        inventory.inventoryId,
        ACTION_TYPES.Adaptation,
        lng as LANGUAGES,
      );

      return {
        mitigation: mitigationData,
        adaptation: adaptationData,
        inventoryId: inventory.inventoryId,
      };
    } catch (error) {
      logger.error({ error, cityId }, "Error fetching HIAP dashboard data");
      return {
        error: `Failed to fetch HIAP data: ${(error as Error).message}`,
      };
    }
  }

  public static async getCCRADashboardData(
    cityInput: string | DashboardCity,
    inventory: Inventory,
    resilienceScore?: number | null,
  ): Promise<TopRisksResult & { inventoryId: string; error?: string }> {
    const cityId = typeof cityInput === "string" ? cityInput : cityInput.cityId;

    try {
      const city = await this.resolveCity(cityInput);

      // Check module access
      const hasModuleAccess = await ModuleService.hasModuleAccess(
        city.projectId as string,
        Modules.CCRA.id,
      );

      if (!hasModuleAccess) {
        throw new createHttpError.Forbidden("module-access-denied-ccra");
      }

      logger.info(`Fetching CCRA top risks for inventory ${city.locode}`);

      // Fetch CCRA data
      const ccraData = await fetchCCRATopRisksDataFromAdaptaBrazil(
        city.locode as string,
      );

      // Process top risks (default to top 3)
      const topRisksResult = CcraService.processTopRisksFromAdaptaBrazil(
        ccraData,
        3,
        resilienceScore,
      );

      logger.info(
        `Successfully processed CCRA top risks for inventory ${inventory.inventoryId}`,
      );

      return {
        ...topRisksResult,
        inventoryId: inventory.inventoryId,
      };
    } catch (error) {
      logger.error({ error, cityId }, "Error fetching CCRA dashboard data");
      if (error instanceof createHttpError.HttpError) {
        throw error;
      }
      return {
        topRisks: [],
        inventoryId: inventory.inventoryId,
        error: `Failed to fetch CCRA data: ${(error as Error).message}`,
      };
    }
  }

  /**
   * Get HIAP status data for a specific action type (mimics status API logic)
   */
  private static async getHIAPStatusData(
    inventoryId: string,
    type: ACTION_TYPES,
    lng: LANGUAGES,
  ): Promise<Record<string, unknown>> {
    try {
      const { ranking, rankedActions, unrankedActions } =
        await ActionService.getActions(inventoryId, type, lng);

      if (!ranking) {
        return {
          status: "not_found",
          rankedActions: [],
          rankingId: null,
        };
      }

      // Get ranked and unranked actions for this language and type
      return {
        ...ranking.toJSON(),
        status: ranking.status || HighImpactActionRankingStatus.PENDING,
        rankedActions,
        unrankedActions,
      };
    } catch (error) {
      logger.error(
        {
          err: error,
          inventoryId,
          type,
          lng,
        },
        "Error getting HIAP status data",
      );

      return {
        status: "failure",
        rankedActions: [],
        rankingId: null,
        error: `Failed to get HIAP status data: ${(error as Error).message}`,
      };
    }
  }
}
