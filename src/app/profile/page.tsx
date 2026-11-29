"use client";

/**
 * `/profile` — egen profil: uppdatera dina uppgifter + anslut externa tjänster.
 *
 * (SSH-nyckel-hanteringen togs bort med git-vägen — server-first identifierar
 * användaren via OIDC/oauth2-proxy, ADR 0009; ingen klient-sidig commit-signering
 * längre.) Admin når andra användares profiler via `/users`.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { User } from "lucide-react";
import { useEffect, useState } from "react";
import { PanelPage } from "@/components/layout/panel-page";
import { IntegrationsSection, useIntegrationsAvailable } from "@/components/settings/integrations-section";
import { SECTION_FILL_CLASS } from "@/components/ui/section-tone";
import { useTRPC } from "@/lib/client/trpc";
import { mileageRateFromKrPerMil, mileageRateKrPerMil } from "@/lib/shared/mileage-rate";
import { Field } from "./_field";
import { MileageFields, type MileageFormValue } from "./_mileage-fields";
import { profileLayout } from "./_profile-layout";

export default function ProfilePage() {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const me = useQuery(t.user.current.queryOptions());
  const updateUser = useMutation(t.user.update.mutationOptions({
    onSuccess: () => queryClient.invalidateQueries(t.user.current.queryFilter()),
  }));
  const integrationsAvailable = useIntegrationsAvailable();

  const [form, setForm] = useState<ProfileForm>({ name: "", title: "", vehicleType: null, mileageKrPerMil: null });
  const [formReady, setFormReady] = useState(false);

  useEffect(() => {
    if (me.data && !formReady) {
      queueMicrotask(() => {
        if (!me.data) return;
        setForm({
          name: me.data.name ?? "",
          title: me.data.title ?? "",
          vehicleType: me.data.vehicleType,
          mileageKrPerMil: mileageRateKrPerMil(me.data.mileageRate),
        });
        setFormReady(true);
      });
    }
  }, [me.data, formReady]);

  if (me.isLoading) return <div className="p-6 text-sm text-gray-500">Laddar profil…</div>;
  if (!me.data) return <div className="p-6 text-sm text-red-600">Kunde inte ladda profil.</div>;

  const u = me.data;

  const saveProfile = () => {
    // E-posten skickas inte: den är inloggningens identitet och ändras bara av admin (#1371).
    // Biltyp och milersättning (#1528): beloppet lagras i öre/km; tomt fält rensar det.
    updateUser.mutate({
      id: u.id, name: form.name, title: form.title || null, vehicleType: form.vehicleType,
      mileageRate: form.mileageKrPerMil != null ? mileageRateFromKrPerMil(form.mileageKrPerMil) : null,
    });
  };

  const panels = [
    { id: "basics", title: "Uppgifter", render: () => (
      <ProfileBasicsSection form={form} setForm={setForm} email={u.email} role={u.role} onSave={saveProfile} saving={updateUser.isPending} saveError={updateUser.error?.message ?? null} />
    ) },
    // Anslutna tjänster (O365, Google, …) — bara när något går att ansluta (#1213).
    ...(integrationsAvailable ? [{ id: "integrations", title: "Anslutna tjänster", render: () => <IntegrationsSection /> }] : []),
  ];

  return (
    <PanelPage
      page="profile"
      panels={panels}
      defaultLayout={profileLayout}
      header={(
        <div className="mb-3">
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><User size={22} /> Min profil</h1>
          <p className="text-sm text-gray-500">Dina uppgifter syns för hela firman.</p>
        </div>
      )}
    />
  );
}

type ProfileForm = { name: string; title: string } & MileageFormValue;

function ProfileBasicsSection({ form, setForm, email, role, onSave, saving, saveError }: {
  form: ProfileForm;
  setForm: React.Dispatch<React.SetStateAction<ProfileForm>>;
  email: string;
  role: string;
  onSave: () => void;
  saving: boolean;
  saveError: string | null;
}) {
  return (
    <section className={`${SECTION_FILL_CLASS} p-2`}>
      <h2 className="font-semibold text-gray-900 mb-2">Dina uppgifter</h2>
      <div className="space-y-2 text-sm">
        <Field label="Namn">
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm"
          />
        </Field>
        <Field label="Titel">
          <input
            type="text"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="t.ex. Advokat / Biträdande jurist"
            className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm"
          />
        </Field>
        <MileageFields value={form} onChange={(mileage) => setForm({ ...form, ...mileage })} />
        <Field label="E-post">
          <div className="text-sm text-gray-700">{email}
            <span className="text-xs text-gray-400 ml-2">(används för inloggningen — ändras av admin)</span>
          </div>
        </Field>
        <Field label="Roll">
          <div className="text-sm text-gray-700">{role}
            <span className="text-xs text-gray-400 ml-2">(ändras av admin)</span>
          </div>
        </Field>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? "Sparar…" : "Spara"}
        </button>
        {saveError && <span className="text-xs text-red-600">{saveError}</span>}
      </div>
    </section>
  );
}
