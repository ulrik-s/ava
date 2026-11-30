/**
 * `TrpcProviders` ger en klient och en cache (#1926, ADR 0041): en mutation
 * som invaliderar med `queryFilter()` gör att en fråga i en annan komponent
 * hämtar om.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect } from "vitest-compat";
import { TrpcProviders } from "@/components/shell/trpc-providers";
import { useTRPC, useTRPCClient } from "@/lib/client/trpc";
import { fakeTrpcClient, fakeTrpcLink, testQueryClient } from "../../helpers/trpc-fake";
import { mutationDefaultsProbe } from "../../helpers/trpc-mutation-defaults";

function Reader() {
  const q = useQuery(useTRPC().prefs.get.queryOptions({ key: "k" }));
  const n = q.data?.user?.["n"];
  return <p>värde: {typeof n === "number" ? n : "–"}</p>;
}

function NewClearer() {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const clear = useMutation(t.prefs.clear.mutationOptions({
    onSuccess: () => queryClient.invalidateQueries(t.prefs.get.queryFilter()),
  }));
  return <button onClick={() => clear.mutate({ key: "k" })}>rensa</button>;
}

function RawClientUser() {
  const client = useTRPCClient();
  return <button onClick={() => void client.prefs.clear.mutate({ key: "rå" })}>rått</button>;
}

function setup() {
  let n = 0;
  const fake = fakeTrpcLink({
    "prefs.get": () => ({ user: { n: ++n }, org: null }),
    "prefs.clear": () => ({ ok: true }),
  });
  render(
    <TrpcProviders trpcClient={fakeTrpcClient(fake.link)} queryClient={testQueryClient()}>
      <Reader />
      <NewClearer />
      <RawClientUser />
    </TrpcProviders>,
  );
  return fake;
}

describe("TrpcProviders – en klient och en cache", () => {
  it("en mutation som invaliderar får frågan att hämta om", async () => {
    const fake = setup();
    await screen.findByText("värde: 1");
    fireEvent.click(screen.getByText("rensa"));
    await screen.findByText("värde: 2");
    expect(fake.calls.map((c) => c.path)).toEqual(["prefs.get", "prefs.clear", "prefs.get"]);
  });

  it("useTRPCClient ger samma klient", async () => {
    const fake = setup();
    await screen.findByText("värde: 1");
    fireEvent.click(screen.getByText("rått"));
    await waitFor(() => expect(fake.calls.at(-1)).toEqual({ path: "prefs.clear", type: "mutation", input: { key: "rå" } }));
  });

  it("bindningen får samma QueryClient (mutationsstandarder når fram)", async () => {
    const qc = testQueryClient();
    const { onSuccess, Probe } = mutationDefaultsProbe(qc);
    const fake = fakeTrpcLink({ "prefs.clear": () => ({ ok: true }) });
    render(
      <TrpcProviders trpcClient={fakeTrpcClient(fake.link)} queryClient={qc}>
        <Probe />
      </TrpcProviders>,
    );
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });
});
