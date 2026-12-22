import { fetchBaseQuery as rtkFetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { withTrailingSlash } from "@/util/trailing-slash";

/** Keep RTK's fetch options and metadata while avoiding Next's 308 redirects. */
export function fetchBaseQuery(
  options: Parameters<typeof rtkFetchBaseQuery>[0],
): ReturnType<typeof rtkFetchBaseQuery> {
  const query = rtkFetchBaseQuery(options);
  return (args, api, extraOptions) =>
    query(
      typeof args === "string"
        ? withTrailingSlash(args)
        : { ...args, url: withTrailingSlash(args.url) },
      api,
      extraOptions,
    );
}
