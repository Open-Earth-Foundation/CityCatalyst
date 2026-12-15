import { redirect } from "next/navigation";
import { trackHref } from "../../../_lib/hrefs";

/** The mitigation wizard is gone: the list opens at once on the home. */
export default async function Page(props: {
  params: Promise<{ lng: string; city: string }>;
}) {
  const { lng, city } = await props.params;
  redirect(trackHref(lng, city, "mitigation"));
}
