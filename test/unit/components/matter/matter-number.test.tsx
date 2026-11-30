/**
 * Ärendenumret med ansvarig jurists initialer (#1727).
 */
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest-compat";
import { MatterNumber } from "@/components/matter/matter-number";
import { never, TrpcTestProvider, fakeTrpcLink } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery } from "../../../helpers/trpc-seeded";

const USERS = [{ id: "u-ab", matterNumberPrefix: "AB" }, { id: "u-none", matterNumberPrefix: null }];

/** Renderar med användarlistan redan i cachen, som efter första hämtningen. */
function renderNumber(ui: React.ReactElement) {
  return renderWithSeededTrpc(ui, {}, (t, qc) => seedQuery(qc, t.user.list.queryKey(), { users: USERS }));
}

describe("MatterNumber", () => {
  it("visar initialerna i fetstil, ett mellanslag och numret", () => {
    const { container } = renderNumber(<MatterNumber matterNumber="2026-0001" responsibleLawyerId="u-ab" />);
    expect(container).toHaveTextContent(/^AB 2026-0001$/);
    expect(container.querySelector("strong")).toHaveTextContent(/^AB$/);
  });

  it("utan initialer visas bara numret", () => {
    const { container } = renderNumber(<MatterNumber matterNumber="AB2026-0001" responsibleLawyerId="u-ab" />);
    expect(container).toHaveTextContent(/^AB2026-0001$/);
    expect(container.querySelector("strong")).toBeNull();
  });

  it("juristen saknar prefix, eller ärendet saknar ansvarig → bara numret", () => {
    const a = renderNumber(<MatterNumber matterNumber="2026-0001" responsibleLawyerId="u-none" />);
    expect(a.container.querySelector("strong")).toBeNull();
    a.unmount();
    const b = renderNumber(<MatterNumber matterNumber="2026-0002" />);
    expect(b.container).toHaveTextContent(/^2026-0002$/);
  });

  it("innan användarlistan laddats visas bara numret", () => {
    const fake = fakeTrpcLink({ "user.list": never });
    const { container } = render(
      <TrpcTestProvider link={fake.link}><MatterNumber matterNumber="2026-0001" responsibleLawyerId="u-ab" /></TrpcTestProvider>,
    );
    expect(container).toHaveTextContent(/^2026-0001$/);
  });
});
