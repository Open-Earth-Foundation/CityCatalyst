import { redirect } from "next/navigation";
import { Auth } from "@/lib/auth";
import { db } from "@/models";
import { ProjectService } from "@/backend/ProjectsService";
import { logger } from "@/services/logger";
import PrivateHomeClient from "./PrivateHomeClient";
import { getServerLandingPath } from "./root-landing";

// @next-codemod-ignore Cache Components adoption: this segment temporarily allows blocking.
// Remove this opt-out after verifying the segment passes validation without it.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

// Every login and every link to "/" lands here. Deciding on the server lets
// most users get a redirect before any HTML, instead of loading, hydrating
// and fetching on this page only to navigate again.
async function findServerLandingPath(lng: string): Promise<string | null> {
  try {
    const session = await Auth.getServerSession();
    if (!session?.user?.id) return null;

    if (!db.initialized) {
      await db.initialize();
    }
    const user = await db.models.User.findByPk(session.user.id, {
      attributes: ["userId", "role"],
    });
    if (!user) return null;

    // Only the count matters here, so skip the cities and inventories that
    // fetchUserProjects loads. Multi-project users still render the client
    // page, which fetches the full list.
    const projectIds = await ProjectService.fetchUserProjectIds(user.userId);
    return getServerLandingPath(lng, {
      userRole: user.role,
      projectCount: projectIds.length,
    });
  } catch (err) {
    // The client page makes the same decision, so fall back to it.
    logger.warn({ err }, "Server-side landing decision failed");
    return null;
  }
}

export default async function PrivateHome(props: {
  params: Promise<{ lng: string }>;
}) {
  const { lng } = await props.params;

  const landingPath = await findServerLandingPath(lng);
  if (landingPath) {
    redirect(landingPath);
  }

  return <PrivateHomeClient lng={lng} />;
}
