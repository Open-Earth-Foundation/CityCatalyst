import { expect, it, jest } from "@jest/globals";
import { renderToStaticMarkup } from "react-dom/server";

const query = jest.fn(() => ({}));
jest.unstable_mockModule("@/services/api", () => ({
  useGetUserPermissionsQuery: query,
}));

const { useUserPermissions } = await import("@/hooks/useUserPermissions");

function Permissions(props: Parameters<typeof useUserPermissions>[0]) {
  useUserPermissions(props);
  return null;
}

it("waits for a resource ID and respects an explicit skip", () => {
  renderToStaticMarkup(<Permissions organizationId={undefined} />);
  expect(query).toHaveBeenLastCalledWith(expect.anything(), { skip: true });

  renderToStaticMarkup(<Permissions organizationId="org" />);
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({ organizationId: "org" }),
    { skip: false },
  );

  renderToStaticMarkup(<Permissions cityId="city" skip />);
  expect(query).toHaveBeenLastCalledWith(expect.anything(), { skip: true });
});
