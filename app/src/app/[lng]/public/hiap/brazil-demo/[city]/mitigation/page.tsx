"use client";
import React from "react";
import { MitigationHomeNext } from "../../_components/next/MitigationHomeNext";

/** BR-M1 — the mitigation home on the same kit as adaptation: shifts in order. */
export default function Page(props: {
  params: Promise<{ lng: string; city: string }>;
}) {
  const { lng, city } = React.use(props.params);
  return <MitigationHomeNext lng={lng} citySlug={city} />;
}
