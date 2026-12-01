import { TFunction } from "i18next";
import { Badge, Box, Heading, Icon, Link, Text } from "@chakra-ui/react";
import { Trans } from "react-i18next/TransWithoutContext";
import {
  MdOutlineAccountTree,
  MdOutlineCalendarToday,
  MdOutlineEdit,
} from "react-icons/md";
import type { InventoryAttributes } from "@/models/Inventory";
import type { InventoryResponse } from "@/util/types";
import { InventoryTypeEnum } from "@/util/constants";
import { Selector } from "@/components/selector";
import React, { useMemo } from "react";
import { api, useGetCitiesAndYearsQuery } from "@/services/api";
import { useRouter, usePathname, useParams } from "next/navigation";
import { Button } from "../ui/button";
import { getParamValueRequired } from "@/util/helpers";
import { getGhgiInventoryPath } from "@/util/ghgi-routes";

export function TabHeader({
  t,
  title,
  isPublic = false,
  inventory,
  showActionButtons = true,
  inventories,
}: {
  t: TFunction<string, undefined>;
  title: string;
  isPublic?: boolean;
  inventory?: InventoryResponse;
  showActionButtons?: boolean;
  inventories?: Pick<InventoryAttributes, "year" | "inventoryId">[];
}) {
  const { data: citiesAndYears } = useGetCitiesAndYearsQuery(undefined, {
    skip: !isPublic || inventories !== undefined,
  });

  const [setUserInfo] = api.useSetUserInfoMutation();
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams();
  const lng = getParamValueRequired(params.lng);

  const targetYears = useMemo(() => {
    if (inventories !== undefined) {
      return inventories
        .filter(({ year }) => year !== undefined)
        .sort((a, b) => a.year! - b.year!);
    }
    if (citiesAndYears && inventory) {
      return citiesAndYears.find(({ city }) => city.cityId === inventory.cityId)
        ?.years;
    }
  }, [citiesAndYears, inventories, inventory]);

  const onClick = (inventoryYear: string) => {
    const targetYear = targetYears?.find(
      (year) => year.year?.toString() === inventoryYear,
    );

    if (!targetYear) return;

    if (!isPublic || inventories === undefined)
      setUserInfo({
        defaultInventoryId: targetYear.inventoryId,
        defaultCityId: inventory?.city.cityId as string,
      });

    router.push(
      isPublic
        ? `/public/${targetYear.inventoryId}`
        : getGhgiInventoryPath(
            lng,
            inventory!.city.cityId,
            targetYear.inventoryId,
          ),
    );
  };

  return (
    <>
      <Box display="flex" alignItems="center" justifyContent="space-between">
        <Box display="flex" flexDirection="column" w="full">
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            gap={3}
            w="full"
          >
            <Heading
              fontSize="headline.sm"
              fontWeight="semibold"
              lineHeight="32"
              pb={3}
            >
              {t(title)}
            </Heading>
            {!isPublic && showActionButtons && (
              <Button
                variant={"outline"}
                p={6}
                onClick={() => router.push(`${pathname}/manage-sectors`)}
                display="flex"
                gap={2}
              >
                <Icon as={MdOutlineEdit} boxSize={6} />
                <Text>{t("notation-keys")}</Text>
              </Button>
            )}
          </Box>
          <Box display="flex" flexWrap="wrap" alignItems="center" gap={3}>
            <Badge>
              <MdOutlineCalendarToday size="20px" style={{ marginRight: 1 }} />
              {t("year")}: {inventory?.year}
            </Badge>
            <Badge>
              <MdOutlineAccountTree size="20px" style={{ marginRight: 1 }} />
              {inventory?.inventoryType === InventoryTypeEnum.GPC_BASIC_PLUS
                ? t("inventory-format-basic+")
                : t("inventory-format-basic")}
            </Badge>
          </Box>
        </Box>
        {isPublic && (targetYears?.length as number) > 1 ? (
          <Box>
            <Selector
              options={
                targetYears?.flatMap(({ year }) =>
                  year === undefined ? [] : [String(year)],
                ) || []
              }
              value={inventory?.year?.toString() as string}
              onChange={(e) => onClick(e.target.value)}
              t={t}
            />
          </Box>
        ) : (
          <> </>
        )}
      </Box>
      <Text
        fontWeight="regular"
        fontSize="body.lg"
        color="interactive.control"
        letterSpacing="wide"
        mt={3}
      >
        {" "}
        {!isPublic ? (
          <Trans
            i18nKey="gpc-inventory-description"
            values={{ year: inventory?.year }}
            t={t}
          >
            Track and review your {{ year: inventory?.year }} GHG Emission
            inventory data, prepared according to the Greenhouse Gas Protocol
            for Cities (GPC) Framework. The data you have submitted is now
            officially incorporated{" "}
            <Link
              href="https://ghgprotocol.org/ghg-protocol-cities"
              target="_blank"
              fontWeight="bold"
              color="interactive.secondary"
            >
              Learn more
            </Link>{" "}
            about the GPC framework for the inventory calculation.
          </Trans>
        ) : (
          <Trans
            i18nKey="gpc-inventory-description-public"
            values={{ year: inventory?.year }}
            t={t}
          >
            Review the results of {{ year: inventory?.year }} GHG Emission
            Inventory, prepared according to the GPC Framework.{" "}
            <Link
              href="https://ghgprotocol.org/ghg-protocol-cities"
              target="_blank"
              fontWeight="bold"
              color="interactive.secondary"
            >
              Learn more
            </Link>{" "}
            about the GPC framework.
          </Trans>
        )}
      </Text>
    </>
  );
}
