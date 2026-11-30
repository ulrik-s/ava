/**
 * RattsskyddNekadBanner (#811) — visas bara när rättsskydd nekats; "Byt till
 * rättshjälp"-knappen byter ärendets betalningssätt.
 */
import { screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, it, expect } from "vitest-compat";
import { RattsskyddNekadBanner } from "@/components/matter/rattsskydd-nekad-banner";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo } from "../../../helpers/trpc-both-fake";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

const matterId = asId<"MatterId">("m1");

function render(ui: ReactElement): SeededTrpcRender {
  return renderWithSeededTrpc(ui, { "matter.update": () => ({}) }, () => {});
}

describe("RattsskyddNekadBanner", () => {
  it("visas inte för rättsskydd utan avslagsdatum", () => {
    const { container } = render(<RattsskyddNekadBanner matterId={matterId} paymentMethod="RATTSSKYDD" rattsskyddNekadAt={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("visas inte för annat betalningssätt även med datum", () => {
    const { container } = render(<RattsskyddNekadBanner matterId={matterId} paymentMethod="RATTSHJALP" rattsskyddNekadAt="2026-05-01" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("visar avslaget + 6 §-påminnelsen och byter till rättshjälp vid klick", async () => {
    const view = render(<RattsskyddNekadBanner matterId={matterId} paymentMethod="RATTSSKYDD" rattsskyddNekadAt="2026-05-01" />);
    expect(screen.getByText(/Rättsskydd nekades 2026-05-01/)).toBeInTheDocument();
    expect(screen.getByText(/6 § rättshjälpslagen/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Byt till rättshjälp" }));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual([`matter.getById {"id":"${matterId}"}`]));
    expect(callsTo(view.fake, "matter.update")).toEqual([{ id: matterId, paymentMethod: "RATTSHJALP" }]);
  });

  it("avslagsdatumet är den svenska dagen, även för en svensk midnatt (#1677)", () => {
    render(<RattsskyddNekadBanner matterId={matterId} paymentMethod="RATTSSKYDD" rattsskyddNekadAt={new Date("2026-04-30T22:00:00Z")} />);
    expect(screen.getByText(/Rättsskydd nekades 2026-05-01/)).toBeInTheDocument();
  });
});
